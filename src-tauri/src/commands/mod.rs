use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::audio::apo_bridge::{probe_apo_on_endpoint, ApoRuntimeTelemetry};
use crate::audio::apo_installer::{
    inspect_apo_status, request_elevated_apo_install, request_elevated_apo_uninstall,
    ApoSystemStatus,
};
use crate::audio::app_capture::{
    list_running_audio_apps as enumerate_running_apps, AppCaptureStatus, RunningAppInfo,
};
use crate::audio::engine::{AudioEngine, EngineSnapshot};
use crate::audio::playback::PlaybackVoiceStatus;
use crate::database::{CollectionRecord, Database, SoundRecord};
use crate::devices::{
    enumerate_input_devices, enumerate_output_devices, inspect_vb_cable_status, AudioDeviceInfo,
    VbCableStatus,
};
use crate::downloads::{DownloadManager, DownloadTaskStatus, ExternalToolStatus, MediaMetadataPreview};
use crate::editor::{
    build_preview_buffer, export_edited_timeline, load_editor_waveform, split_clips_at_frame,
    EditorWaveformPayload, TimelineClip,
};
use crate::errors::{AppError, AppResult};
use crate::hotkeys;
use crate::i18n::{is_en, tr};
use crate::library::{
    change_library_folder, copy_files_into_library, delete_sound_file_to_trash,
    normalize_path_string, sanitize_filename, scan_and_reconcile_directory, LibraryWatcher,
};
use crate::settings::AppSettings;

pub struct AppState {
    pub db: Arc<Database>,
    pub engine: Arc<AudioEngine>,
    pub watcher: Arc<LibraryWatcher>,
    pub downloads: Arc<DownloadManager>,
    pub minimize_to_tray: Arc<AtomicBool>,
    pub hotkeys_suspended: Arc<AtomicBool>,
    pub is_quitting: Arc<AtomicBool>,
}

// ---------------------------------------------------------------------------
// Settings & Library Folder Management
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_default_library_path() -> String {
    let base = dirs::audio_dir()
        .or_else(dirs::document_dir)
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    normalize_path_string(&base.join("VortexSoundpad"))
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> AppResult<AppSettings> {
    state.db.load_settings()
}

#[tauri::command]
pub async fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> AppResult<AppSettings> {
    let db = state.db.clone();
    let engine = state.engine.clone();
    let minimize_flag = state.minimize_to_tray.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let prev = db.load_settings().unwrap_or_default();
        let stop_changed = !prev
            .stop_all_hotkey
            .trim()
            .eq_ignore_ascii_case(settings.stop_all_hotkey.trim());

        if stop_changed && !settings.stop_all_hotkey.trim().is_empty() {
            hotkeys::validate_and_sync_shortcut(&app, settings.stop_all_hotkey.trim())?;
        }

        let lang_changed = !prev
            .language
            .trim()
            .eq_ignore_ascii_case(settings.language.trim());

        db.save_settings(&settings)?;
        crate::i18n::set_language(&settings.language);
        if lang_changed {
            crate::rebuild_tray_menu(&app);
        }
        minimize_flag.store(settings.minimize_to_tray, Ordering::Relaxed);
        engine.apply_settings(&settings);

        if stop_changed {
            let _ = hotkeys::sync_global_shortcuts(&app);
        }

        Ok(settings)
    })
    .await
    .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha ao salvar configurações", "Failed to save settings"))))?
}

#[tauri::command]
pub fn select_or_change_library_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
    migrate_existing: bool,
) -> AppResult<Vec<SoundRecord>> {
    let path = PathBuf::from(&folder_path);
    let sounds = change_library_folder(&state.db, &path, migrate_existing)?;

    let mut settings = state.db.load_settings()?;
    settings.library_path = Some(normalize_path_string(&path));
    state.db.save_settings(&settings)?;

    let app_clone = app.clone();
    let _ = state.watcher.watch_folder(path, state.db.clone(), move || {
        let _ = app_clone.emit("library:updated", ());
    });

    Ok(sounds)
}

#[tauri::command]
pub async fn list_library_sounds(state: State<'_, AppState>) -> AppResult<Vec<SoundRecord>> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Fast DB read (< 1ms). Only scan disk on first load if DB has zero records;
        // subsequent folder updates are handled automatically by LibraryWatcher & rescan_library.
        let sounds = db.list_sounds()?;
        if sounds.is_empty() {
            let settings = db.load_settings()?;
            if let Some(ref folder) = settings.library_path {
                let path = Path::new(folder);
                if path.exists() {
                    return scan_and_reconcile_directory(&db, path);
                }
            }
        }
        Ok(sounds)
    })
    .await
    .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha na tarefa de listagem", "Failed to list library sounds"))))?
}

#[tauri::command]
pub async fn rescan_library(state: State<'_, AppState>) -> AppResult<Vec<SoundRecord>> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let settings = db.load_settings()?;
        if let Some(ref folder) = settings.library_path {
            scan_and_reconcile_directory(&db, Path::new(folder))
        } else {
            db.list_sounds()
        }
    })
    .await
    .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha ao reescanear pasta", "Failed to rescan library folder"))))?
}

#[tauri::command]
pub async fn import_audio_files(
    state: State<'_, AppState>,
    file_paths: Vec<String>,
) -> AppResult<Vec<SoundRecord>> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let settings = db.load_settings()?;
        let folder = settings.library_path.ok_or_else(|| {
            AppError::Validation(
                tr(
                    "Selecione primeiro uma pasta padrão para a biblioteca.",
                    "Please select a default library folder first.",
                )
                .into(),
            )
        })?;
        let paths: Vec<PathBuf> = file_paths.into_iter().map(PathBuf::from).collect();
        copy_files_into_library(&db, Path::new(&folder), &paths)
    })
    .await
    .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha ao importar arquivos", "Failed to import files"))))?
}

// ---------------------------------------------------------------------------
// Sound Card Operations, Favorites, Custom Order & Context Menu
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn toggle_favorite(
    state: State<'_, AppState>,
    sound_id: String,
    is_favorite: bool,
) -> AppResult<SoundRecord> {
    state.db.set_favorite(&sound_id, is_favorite)
}

#[tauri::command]
pub async fn set_sound_hotkey(
    app: AppHandle,
    state: State<'_, AppState>,
    sound_id: String,
    hotkey: Option<String>,
) -> AppResult<SoundRecord> {
    let db = state.db.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let normalized = hotkey
            .map(|h| h.trim().to_string())
            .filter(|h| !h.is_empty());

        if let Some(ref combo) = normalized {
            hotkeys::parse_shortcut(combo)?;

            let settings = db.load_settings().unwrap_or_default();
            if !settings.stop_all_hotkey.trim().is_empty()
                && combo.eq_ignore_ascii_case(settings.stop_all_hotkey.trim())
            {
                return Err(AppError::Validation(if is_en() {
                    format!(
                        "The shortcut \"{combo}\" is already assigned to \"Stop all\". Choose another combination."
                    )
                } else {
                    format!(
                        "O atalho \"{combo}\" já está em uso pela ação \"Parar tudo\". Escolha outra combinação."
                    )
                }));
            }

            // Probe OS registration before persisting
            hotkeys::validate_and_sync_shortcut(&app, combo)?;
        }

        let updated = db.set_sound_hotkey(&sound_id, normalized.as_deref())?;
        let _ = hotkeys::sync_global_shortcuts(&app);
        Ok(updated)
    })
    .await
    .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha ao atualizar atalho do áudio", "Failed to update sound shortcut"))))?
}

#[tauri::command]
pub async fn set_hotkeys_suspended(app: AppHandle, suspended: bool) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || hotkeys::set_hotkeys_suspended(&app, suspended))
        .await
        .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha ao pausar/retomar atalhos globais", "Failed to pause/resume global shortcuts"))))?
}

#[tauri::command]
pub async fn update_sound_gain_and_speed(
    state: State<'_, AppState>,
    sound_id: String,
    volume_gain: Option<f32>,
    speed_ratio: Option<f32>,
) -> AppResult<SoundRecord> {
    let db = state.db.clone();
    let engine = state.engine.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let updated = db.update_sound_params(&sound_id, volume_gain, speed_ratio)?;

        if let Some(g) = volume_gain {
            engine.set_live_gain(&sound_id, g);
        }
        if let Some(s) = speed_ratio {
            let _ = engine.set_live_speed(&sound_id, Path::new(&updated.file_path), s);
        }

        Ok(updated)
    })
    .await
    .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha ao atualizar parâmetros de áudio", "Failed to update audio parameters"))))?
}

#[tauri::command]
pub fn rename_sound_item(
    state: State<'_, AppState>,
    sound_id: String,
    new_title: String,
    rename_file_on_disk: bool,
) -> AppResult<SoundRecord> {
    let trimmed = new_title.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(
            tr("O nome do áudio não pode ser vazio.", "The audio name cannot be empty.").into(),
        ));
    }

    let current = state.db.get_sound(&sound_id)?;
    if rename_file_on_disk {
        let old_path = PathBuf::from(&current.file_path);
        if old_path.exists() {
            if let Some(parent) = old_path.parent() {
                let ext = old_path
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or(&current.format);
                let safe_stem = sanitize_filename(trimmed);
                let new_path = parent.join(format!("{}.{}", safe_stem, ext));
                if new_path != old_path {
                    std::fs::rename(&old_path, &new_path)?;
                    state.engine.invalidate_cache(&old_path);
                    let norm_new = normalize_path_string(&new_path);
                    let fname = new_path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or(&current.file_name);
                    return state
                        .db
                        .rename_sound(&sound_id, trimmed, Some(&norm_new), Some(fname));
                }
            }
        }
    }

    state.db.rename_sound(&sound_id, trimmed, None, None)
}

#[tauri::command]
pub fn remove_sound_reference(
    app: AppHandle,
    state: State<'_, AppState>,
    sound_id: String,
) -> AppResult<()> {
    state.engine.stop_sound(&sound_id);
    state.db.remove_sound_from_library(&sound_id)?;
    std::thread::spawn(move || {
        let _ = hotkeys::sync_global_shortcuts(&app);
    });
    Ok(())
}

#[tauri::command]
pub fn delete_sound_permanently(
    app: AppHandle,
    state: State<'_, AppState>,
    sound_id: String,
) -> AppResult<()> {
    state.engine.stop_sound(&sound_id);
    delete_sound_file_to_trash(&state.db, &sound_id)?;
    std::thread::spawn(move || {
        let _ = hotkeys::sync_global_shortcuts(&app);
    });
    Ok(())
}

#[tauri::command]
pub fn open_sound_file_location(state: State<'_, AppState>, sound_id: String) -> AppResult<()> {
    let sound = state.db.get_sound(&sound_id)?;
    let path = PathBuf::from(&sound.file_path);
    if !path.exists() {
        return Err(AppError::NotFound(
            tr("Arquivo não encontrado no disco.", "File not found on disk.").into(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        // Canonicalize and strip \\?\ verbatim prefix, normalize backslashes, and pass raw_arg
        // so explorer.exe never receives a broken quoted "/select,..." token (which opens Documents!)
        let resolved = std::fs::canonicalize(&path).unwrap_or(path);
        let raw_str = resolved.to_string_lossy().replace('/', "\\");
        let clean_win_path = raw_str.strip_prefix(r"\\?\").unwrap_or(&raw_str);
        let _ = Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{}\"", clean_win_path))
            .spawn();
    }

    Ok(())
}

#[tauri::command]
pub fn save_custom_sound_order(
    state: State<'_, AppState>,
    ordered_ids: Vec<String>,
) -> AppResult<()> {
    state.db.update_custom_order(&ordered_ids)
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn list_collections(state: State<'_, AppState>) -> AppResult<Vec<CollectionRecord>> {
    state.db.list_collections()
}

#[tauri::command]
pub fn create_collection(
    state: State<'_, AppState>,
    name: String,
    icon: String,
) -> AppResult<CollectionRecord> {
    if name.trim().is_empty() {
        return Err(AppError::Validation(
            tr("Informe um nome para a coleção.", "Please enter a name for the collection.").into(),
        ));
    }
    state.db.create_collection(name.trim(), &icon)
}

#[tauri::command]
pub fn toggle_sound_collection(
    state: State<'_, AppState>,
    collection_id: String,
    sound_id: String,
) -> AppResult<bool> {
    state
        .db
        .toggle_sound_in_collection(&collection_id, &sound_id)
}

// ---------------------------------------------------------------------------
// Playback & Real-Time Audio Engine
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn play_sound(
    app: AppHandle,
    state: State<'_, AppState>,
    sound_id: String,
    override_gain: Option<f32>,
    override_speed: Option<f32>,
) -> AppResult<PlaybackVoiceStatus> {
    let db = state.db.clone();
    let engine = state.engine.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let sound = db.get_sound(&sound_id)?;
        let path = Path::new(&sound.file_path);
        if !path.exists() {
            let _ = db.mark_missing_by_path(&sound.file_path);
            let _ = app.emit("library:updated", ());
            return Err(AppError::NotFound(if is_en() {
                format!("The file '{}' was not found on disk.", sound.file_name)
            } else {
                format!("O arquivo '{}' não foi encontrado no disco.", sound.file_name)
            }));
        }

        let gain = override_gain.unwrap_or(sound.volume_gain);
        let speed = override_speed.unwrap_or(sound.speed_ratio);

        let status = engine.play_sound(&sound_id, path, gain, speed)?;
        let _ = db.increment_play_count(&sound_id);
        Ok(status)
    })
    .await
    .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha ao reproduzir áudio", "Failed to play audio"))))?
}

#[tauri::command]
pub fn toggle_pause_sound(
    state: State<'_, AppState>,
    sound_id: String,
) -> AppResult<Option<bool>> {
    Ok(state.engine.toggle_pause(&sound_id))
}

#[tauri::command]
pub fn stop_sound(state: State<'_, AppState>, sound_id: String) -> AppResult<()> {
    state.engine.stop_sound(&sound_id);
    apply_post_playback_reset_policies(&state, &[sound_id])?;
    Ok(())
}

#[tauri::command]
pub fn stop_all_sounds(state: State<'_, AppState>) -> AppResult<()> {
    let snap = state.engine.snapshot();
    let active_ids: Vec<String> = snap.active_voices.into_iter().map(|v| v.sound_id).collect();
    state.engine.stop_all();
    apply_post_playback_reset_policies(&state, &active_ids)?;
    Ok(())
}

#[tauri::command]
pub fn get_playback_snapshot(state: State<'_, AppState>) -> AppResult<EngineSnapshot> {
    let snap = state.engine.snapshot();
    if !snap.finished_sound_ids.is_empty() {
        apply_post_playback_reset_policies(&state, &snap.finished_sound_ids)?;
    }
    Ok(snap)
}

/// Enforces Section 13 & Criterion #9: Independent reset policies for Volume and Speed after playback finishes
fn apply_post_playback_reset_policies(
    state: &State<'_, AppState>,
    finished_ids: &[String],
) -> AppResult<()> {
    if finished_ids.is_empty() {
        return Ok(());
    }
    let settings = state.db.load_settings()?;
    let reset_vol = if !settings.persist_individual_volume {
        Some(1.0f32)
    } else {
        None
    };
    let reset_spd = if !settings.persist_individual_speed {
        Some(1.0f32)
    } else {
        None
    };

    if reset_vol.is_some() || reset_spd.is_some() {
        for id in finished_ids {
            let _ = state.db.update_sound_params(id, reset_vol, reset_spd);
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Audio Output Devices & VB-CABLE
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn get_audio_devices() -> AppResult<Vec<AudioDeviceInfo>> {
    tauri::async_runtime::spawn_blocking(enumerate_output_devices)
        .await
        .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao enumerar saídas de áudio", "Failed to list audio outputs"))))?
}

#[tauri::command]
pub async fn get_input_audio_devices() -> AppResult<Vec<AudioDeviceInfo>> {
    tauri::async_runtime::spawn_blocking(enumerate_input_devices)
        .await
        .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao enumerar microfones", "Failed to list microphones"))))?
}

#[tauri::command]
pub async fn get_vb_cable_status(state: State<'_, AppState>) -> AppResult<VbCableStatus> {
    let engine = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        engine.sync_windows_listen_guard();
        inspect_vb_cable_status()
    })
    .await
    .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao inspecionar VB-CABLE", "Failed to inspect VB-CABLE"))))?
}

// ---------------------------------------------------------------------------
// Native Windows Capture APO (Plug-and-Play Mic Injection without VB-CABLE)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct ApoProbeResult {
    pub verified: bool,
    pub runtime: ApoRuntimeTelemetry,
}

#[tauri::command]
pub async fn get_apo_status() -> AppResult<ApoSystemStatus> {
    tauri::async_runtime::spawn_blocking(inspect_apo_status)
        .await
        .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao inspecionar Capture APO", "Failed to inspect Capture APO"))))?
}

#[tauri::command]
pub async fn install_capture_apo(
    state: State<'_, AppState>,
    endpoint_guid: String,
) -> AppResult<ApoSystemStatus> {
    let db = state.db.clone();
    let engine = state.engine.clone();
    let guid_clone = endpoint_guid.clone();
    let status = tauri::async_runtime::spawn_blocking(move || {
        let status = request_elevated_apo_install(&guid_clone)?;
        // Auto-switch app to Capture APO mode and re-open streams after Audiosrv restart
        let mut settings = db.load_settings()?;
        settings.routing_mode = crate::settings::AudioRoutingMode::CaptureApo;
        settings.apo_mic_endpoint_guid = Some(guid_clone);
        db.save_settings(&settings)?;
        engine.apply_settings(&settings);
        engine.force_reconfigure();
        Ok::<ApoSystemStatus, AppError>(status)
    })
    .await
    .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao instalar Capture APO", "Failed to install Capture APO"))))??;

    Ok(status)
}

#[tauri::command]
pub async fn uninstall_capture_apo(
    state: State<'_, AppState>,
    endpoint_guid: String,
) -> AppResult<ApoSystemStatus> {
    let db = state.db.clone();
    let engine = state.engine.clone();
    let guid_clone = endpoint_guid.clone();
    let status = tauri::async_runtime::spawn_blocking(move || {
        let status = request_elevated_apo_uninstall(&guid_clone)?;
        let any_left = status.endpoints.iter().any(|e| e.apo_installed);
        let mut settings = db.load_settings()?;
        if !any_left {
            settings.routing_mode = crate::settings::AudioRoutingMode::VbCable;
            settings.apo_mic_endpoint_guid = None;
            db.save_settings(&settings)?;
            engine.apply_settings(&settings);
        }
        engine.force_reconfigure();
        Ok::<ApoSystemStatus, AppError>(status)
    })
    .await
    .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao desinstalar Capture APO", "Failed to uninstall Capture APO"))))??;

    Ok(status)
}

#[tauri::command]
pub async fn probe_capture_apo(endpoint_id: String) -> AppResult<ApoProbeResult> {
    tauri::async_runtime::spawn_blocking(move || {
        probe_apo_on_endpoint(&endpoint_id)
            .map(|(verified, runtime)| ApoProbeResult { verified, runtime })
            .map_err(AppError::AudioDevice)
    })
    .await
    .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao testar Capture APO", "Failed to test Capture APO"))))?
}

// ---------------------------------------------------------------------------
// Per-Application Audio-to-Microphone Capture (WASAPI Process Loopback)
// ---------------------------------------------------------------------------

fn build_live_badged_icon(base: &tauri::image::Image<'_>) -> tauri::image::Image<'static> {
    let w = base.width();
    let h = base.height();
    let mut rgba = base.rgba().to_vec();

    // Draw a crisp glowing red ON-AIR / LIVE badge in the bottom-right corner of the taskbar icon
    let cx = (w as f32) * 0.74;
    let cy = (h as f32) * 0.74;
    let r_outer = ((w.min(h) as f32) * 0.27).max(4.0);
    let r_ring = ((w.min(h) as f32) * 0.23).max(3.2);
    let r_inner = ((w.min(h) as f32) * 0.18).max(2.4);

    for y in 0..h {
        for x in 0..w {
            let dx = (x as f32) + 0.5 - cx;
            let dy = (y as f32) + 0.5 - cy;
            let dist = (dx * dx + dy * dy).sqrt();
            if dist <= r_outer {
                let idx = ((y * w + x) * 4) as usize;
                if idx + 3 < rgba.len() {
                    if dist <= r_inner {
                        // Vibrant bright red/orange ON-AIR core (#EF4444)
                        rgba[idx] = 239;
                        rgba[idx + 1] = 68;
                        rgba[idx + 2] = 68;
                        rgba[idx + 3] = 255;
                    } else if dist <= r_ring {
                        // Crisp white highlight ring
                        rgba[idx] = 255;
                        rgba[idx + 1] = 255;
                        rgba[idx + 2] = 255;
                        rgba[idx + 3] = 255;
                    } else {
                        // Dark outer contrast border (#0B0D0E)
                        rgba[idx] = 11;
                        rgba[idx + 1] = 13;
                        rgba[idx + 2] = 14;
                        rgba[idx + 3] = 255;
                    }
                }
            }
        }
    }

    tauri::image::Image::new_owned(rgba, w, h)
}

pub fn update_app_capture_window_indicator(app: &AppHandle, active_app_name: Option<&str>) {
    let tray = app.tray_by_id("main-tray");
    if let Some(name) = active_app_name {
        if let Some(win) = app.get_webview_window("main") {
            let live_title = if is_en() {
                format!("● [LIVE MIC: {}] — SOUNDPAD", name)
            } else {
                format!("● [MIC AO VIVO: {}] — SOUNDPAD", name)
            };
            let _ = win.set_title(&live_title);
            if let Some(default_icon) = app.default_window_icon() {
                let badged = build_live_badged_icon(default_icon);
                let _ = win.set_icon(badged);
            }
        }
        if let Some(tray) = tray {
            let live_tip = if is_en() {
                format!("Vortex Soundpad — LIVE: {}", name)
            } else {
                format!("Vortex Soundpad — AO VIVO: {}", name)
            };
            let _ = tray.set_tooltip(Some(&live_tip));
            if let Some(default_icon) = app.default_window_icon() {
                let _ = tray.set_icon(Some(build_live_badged_icon(default_icon)));
            }
        }
    } else {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.set_title("Vortex Soundpad — Desktop Audio Studio");
            if let Some(default_icon) = app.default_window_icon() {
                let _ = win.set_icon(default_icon.clone().to_owned());
            }
        }
        if let Some(tray) = tray {
            let _ = tray.set_tooltip(Some("Vortex Soundpad"));
            if let Some(default_icon) = app.default_window_icon() {
                let _ = tray.set_icon(Some(default_icon.clone().to_owned()));
            }
        }
    }
}

#[tauri::command]
pub async fn list_running_audio_apps() -> AppResult<Vec<RunningAppInfo>> {
    tauri::async_runtime::spawn_blocking(enumerate_running_apps)
        .await
        .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha ao enumerar aplicativos", "Failed to list running apps"))))?
}

#[tauri::command]
pub async fn start_app_audio_capture(
    app: AppHandle,
    state: State<'_, AppState>,
    pid: u32,
    app_name: String,
) -> AppResult<AppCaptureStatus> {
    let engine = state.engine.clone();
    let app_name_for_engine = app_name.clone();
    let status = tauri::async_runtime::spawn_blocking(move || {
        engine.start_app_capture(pid, app_name_for_engine)
    })
    .await
    .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha ao iniciar captura do aplicativo", "Failed to start application capture"))))??;

    if status.active {
        update_app_capture_window_indicator(&app, Some(&app_name));
    }
    Ok(status)
}

#[tauri::command]
pub fn stop_app_audio_capture(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<AppCaptureStatus> {
    let status = state.engine.stop_app_capture();
    update_app_capture_window_indicator(&app, None);
    Ok(status)
}

#[tauri::command]
pub fn set_app_audio_capture_volume(
    state: State<'_, AppState>,
    volume: f32,
) -> AppResult<AppCaptureStatus> {
    Ok(state.engine.set_app_capture_volume(volume))
}

#[tauri::command]
pub fn get_app_audio_capture_status(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<AppCaptureStatus> {
    let status = state.engine.app_capture_status();
    if !status.active {
        update_app_capture_window_indicator(&app, None);
    }
    Ok(status)
}

// ---------------------------------------------------------------------------
// URL Media Downloader (YouTube & Instagram)
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn check_external_tools(state: State<'_, AppState>) -> AppResult<ExternalToolStatus> {
    Ok(state.downloads.check_tools())
}

#[tauri::command]
pub async fn install_yt_dlp(state: State<'_, AppState>) -> AppResult<ExternalToolStatus> {
    let downloads = state.downloads.clone();
    tauri::async_runtime::spawn_blocking(move || {
        downloads.install_yt_dlp()?;
        Ok(downloads.check_tools())
    })
    .await
    .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha ao instalar yt-dlp", "Failed to install yt-dlp"))))?
}

#[tauri::command]
pub async fn probe_media_url(
    state: State<'_, AppState>,
    url: String,
) -> AppResult<MediaMetadataPreview> {
    let downloads = state.downloads.clone();
    tauri::async_runtime::spawn_blocking(move || downloads.probe_url_metadata(&url))
        .await
        .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha ao analisar URL", "Failed to inspect URL"))))?
}

#[tauri::command]
pub fn start_media_download(
    state: State<'_, AppState>,
    url: String,
    custom_title: Option<String>,
    target_format: String,
    target_folder: Option<String>,
) -> AppResult<DownloadTaskStatus> {
    let settings = state.db.load_settings()?;
    let folder = target_folder
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or(settings.library_path)
        .ok_or_else(|| {
            AppError::Validation(
                tr(
                    "Selecione primeiro uma pasta de destino para salvar o áudio baixado.",
                    "Please select a destination folder to save the downloaded audio first.",
                )
                .into(),
            )
        })?;
    state.downloads.start_download(
        state.db.clone(),
        PathBuf::from(folder),
        url,
        custom_title,
        target_format,
    )
}

#[tauri::command]
pub fn cancel_media_download(state: State<'_, AppState>, task_id: String) -> AppResult<()> {
    state.downloads.cancel_download(&task_id)
}

#[tauri::command]
pub fn list_download_tasks(state: State<'_, AppState>) -> AppResult<Vec<DownloadTaskStatus>> {
    Ok(state.downloads.list_tasks())
}

#[tauri::command]
pub fn clear_download_history(state: State<'_, AppState>) -> AppResult<Vec<DownloadTaskStatus>> {
    Ok(state.downloads.clear_finished_tasks())
}

// ---------------------------------------------------------------------------
// Non-Destructive Waveform Editor
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn load_waveform_for_editor(
    state: State<'_, AppState>,
    sound_id: String,
) -> AppResult<EditorWaveformPayload> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || load_editor_waveform(&db, &sound_id))
        .await
        .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha ao carregar waveform", "Failed to load waveform"))))?
}

#[tauri::command]
pub fn split_editor_clips(
    clips: Vec<TimelineClip>,
    playhead_frame: usize,
) -> AppResult<Vec<TimelineClip>> {
    Ok(split_clips_at_frame(&clips, playhead_frame))
}

#[tauri::command]
pub async fn preview_editor_timeline(
    state: State<'_, AppState>,
    sound_id: String,
    clips: Vec<TimelineClip>,
    start_frame: Option<usize>,
) -> AppResult<PlaybackVoiceStatus> {
    let db = state.db.clone();
    let engine = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let sound = db.get_sound(&sound_id)?;
        let timeline_sr = sound.sample_rate.max(44100);
        let engine_sr = engine.current_sample_rate();
        let buffer = build_preview_buffer(
            Path::new(&sound.file_path),
            timeline_sr,
            engine_sr,
            &clips,
            start_frame.unwrap_or(0),
        )?;
        engine.stop_all();
        // Play editor preview exclusively on local headphones — NEVER through the microphone!
        let status = engine.play_monitor_only_samples(
            &format!("editor_preview_{sound_id}"),
            buffer,
            engine_sr,
            1.0,
            1.0,
        );
        Ok(status)
    })
    .await
    .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha ao reproduzir prévia", "Failed to play preview"))))?
}

#[tauri::command]
pub async fn export_editor_audio(
    state: State<'_, AppState>,
    sound_id: String,
    clips: Vec<TimelineClip>,
    replace_original: bool,
    new_title: Option<String>,
) -> AppResult<SoundRecord> {
    let db = state.db.clone();
    let engine = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let current = db.get_sound(&sound_id)?;
        engine.stop_all();
        engine.invalidate_cache(Path::new(&current.file_path));
        export_edited_timeline(&db, &sound_id, &clips, replace_original, new_title)
    })
    .await
    .map_err(|e| AppError::Io(format!("{}: {e}", tr("Falha ao exportar áudio", "Failed to export audio"))))?
}
