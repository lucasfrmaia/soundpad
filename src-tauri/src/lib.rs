pub mod audio;
pub mod commands;
pub mod database;
pub mod devices;
pub mod downloads;
pub mod editor;
pub mod errors;
pub mod library;
pub mod settings;

use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Emitter, Manager};

use crate::audio::engine::AudioEngine;
use crate::commands::AppState;
use crate::database::Database;
use crate::downloads::DownloadManager;
use crate::library::{scan_and_reconcile_directory, LibraryWatcher};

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
    let engine = Arc::new(AudioEngine::new(&initial_settings));
    let watcher = Arc::new(LibraryWatcher::new());
    let downloads = Arc::new(DownloadManager::new(bin_dir));

    let state = AppState {
        db: db.clone(),
        engine: engine.clone(),
        watcher: watcher.clone(),
        downloads: downloads.clone(),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(state)
        .setup(move |app| {
            if let Some(ref folder_str) = initial_settings.library_path {
                let folder_path = PathBuf::from(folder_str);
                if folder_path.exists() {
                    let handle_scan = app.handle().clone();
                    let db_scan = db.clone();
                    let folder_scan = folder_path.clone();
                    std::thread::spawn(move || {
                        let _ = scan_and_reconcile_directory(&db_scan, &folder_scan);
                        let _ = handle_scan.emit("library:updated", ());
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
