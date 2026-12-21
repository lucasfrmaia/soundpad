pub mod audio;
pub mod commands;
pub mod database;
pub mod devices;
pub mod downloads;
pub mod editor;
pub mod errors;
pub mod hotkeys;
pub mod i18n;
pub mod library;
pub mod settings;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, WindowEvent};

use crate::audio::engine::AudioEngine;
use crate::commands::AppState;
use crate::database::Database;
use crate::downloads::DownloadManager;
use crate::library::{scan_and_reconcile_directory, LibraryWatcher};

fn restore_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn build_tray_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let show_item = MenuItem::with_id(
        app,
        "tray_show",
        i18n::tr("Abrir Vortex Soundpad", "Open Vortex Soundpad"),
        true,
        None::<&str>,
    )?;
    let stop_item = MenuItem::with_id(
        app,
        "tray_stop_all",
        i18n::tr("Parar todos os sons", "Stop all sounds"),
        true,
        None::<&str>,
    )?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(
        app,
        "tray_quit",
        i18n::tr("Sair do Vortex Soundpad", "Quit Vortex Soundpad"),
        true,
        None::<&str>,
    )?;
    Menu::with_items(app, &[&show_item, &stop_item, &sep, &quit_item])
}

pub fn rebuild_tray_menu(app: &tauri::AppHandle) {
    if let Some(tray) = app.tray_by_id("main-tray") {
        if let Ok(menu) = build_tray_menu(app) {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_data_root = dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("VortexSoundpad");

    let db_path = app_data_root.join("soundpad.db");
    let bin_dir = app_data_root.join("bin");

    let db = Arc::new(
        Database::open(&db_path).expect("Falha ao inicializar banco SQLite local do Soundpad"),
    );
    let initial_settings = db.load_settings().unwrap_or_default();
    i18n::set_language(&initial_settings.language);
    let engine = Arc::new(AudioEngine::new(&initial_settings));
    let watcher = Arc::new(LibraryWatcher::new());
    let downloads = Arc::new(DownloadManager::new(bin_dir));
    let minimize_to_tray = Arc::new(AtomicBool::new(initial_settings.minimize_to_tray));
    let hotkeys_suspended = Arc::new(AtomicBool::new(false));
    let is_quitting = Arc::new(AtomicBool::new(false));

    let state = AppState {
        db: db.clone(),
        engine: engine.clone(),
        watcher: watcher.clone(),
        downloads: downloads.clone(),
        minimize_to_tray: minimize_to_tray.clone(),
        hotkeys_suspended: hotkeys_suspended.clone(),
        is_quitting: is_quitting.clone(),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(state)
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    let app = window.app_handle();
                    if let Some(st) = app.try_state::<AppState>() {
                        let quitting = st.is_quitting.load(Ordering::Relaxed);
                        let hide_on_close = st.minimize_to_tray.load(Ordering::Relaxed);
                        if hide_on_close && !quitting {
                            api.prevent_close();
                            let _ = window.hide();
                        }
                    }
                }
            }
        })
        .setup(move |app| {
            // Setup System Tray icon with Show / Stop All / Quit menu
            let tray_menu = build_tray_menu(app.handle())?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&tray_menu)
                .tooltip("Vortex Soundpad")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "tray_show" => restore_main_window(app),
                    "tray_stop_all" => {
                        if let Some(st) = app.try_state::<AppState>() {
                            st.engine.stop_all();
                            let _ = app.emit("playback:stopped-all", "tray");
                        }
                    }
                    "tray_quit" => {
                        if let Some(st) = app.try_state::<AppState>() {
                            st.is_quitting.store(true, Ordering::Relaxed);
                            st.engine.stop_all();
                            let _ = st.engine.stop_app_capture();
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        restore_main_window(tray.app_handle());
                    } else if let TrayIconEvent::DoubleClick {
                        button: MouseButton::Left,
                        ..
                    } = event
                    {
                        restore_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _ = tray_builder.build(app);

            // Register initial OS-level global hotkeys on a worker thread (never block main thread)
            let handle_hotkeys = app.handle().clone();
            std::thread::spawn(move || {
                let _ = hotkeys::sync_global_shortcuts(&handle_hotkeys);
            });

            if let Some(ref folder_str) = initial_settings.library_path {
                let folder_path = PathBuf::from(folder_str);
                if folder_path.exists() {
                    let handle_scan = app.handle().clone();
                    let db_scan = db.clone();
                    let folder_scan = folder_path.clone();
                    std::thread::spawn(move || {
                        let _ = scan_and_reconcile_directory(&db_scan, &folder_scan);
                        let _ = handle_scan.emit("library:updated", ());
                        let _ = hotkeys::sync_global_shortcuts(&handle_scan);
                    });

                    let handle = app.handle().clone();
                    let _ = watcher.watch_folder(folder_path, db.clone(), move || {
                        let _ = handle.emit("library:updated", ());
                    });
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_default_library_path,
            commands::get_settings,
            commands::update_settings,
            commands::select_or_change_library_folder,
            commands::list_library_sounds,
            commands::rescan_library,
            commands::import_audio_files,
            commands::toggle_favorite,
            commands::set_sound_hotkey,
            commands::set_hotkeys_suspended,
            commands::update_sound_gain_and_speed,
            commands::rename_sound_item,
            commands::remove_sound_reference,
            commands::delete_sound_permanently,
            commands::open_sound_file_location,
            commands::save_custom_sound_order,
            commands::list_collections,
            commands::create_collection,
            commands::toggle_sound_collection,
            commands::play_sound,
            commands::toggle_pause_sound,
            commands::stop_sound,
            commands::stop_all_sounds,
            commands::get_playback_snapshot,
            commands::get_audio_devices,
            commands::get_input_audio_devices,
            commands::get_vb_cable_status,
            commands::get_apo_status,
            commands::install_capture_apo,
            commands::uninstall_capture_apo,
            commands::probe_capture_apo,
            commands::list_running_audio_apps,
            commands::start_app_audio_capture,
            commands::stop_app_audio_capture,
            commands::set_app_audio_capture_volume,
            commands::get_app_audio_capture_status,
            commands::check_external_tools,
            commands::install_yt_dlp,
            commands::probe_media_url,
            commands::start_media_download,
            commands::cancel_media_download,
            commands::list_download_tasks,
            commands::clear_download_history,
            commands::load_waveform_for_editor,
            commands::split_editor_clips,
            commands::preview_editor_timeline,
            commands::export_editor_audio,
        ])
        .build(tauri::generate_context!())
        .expect("Erro ao inicializar aplicação Tauri Vortex Soundpad")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app_handle.try_state::<AppState>() {
                    let _ = state.engine.stop_app_capture();
                }
            }
        });
}
