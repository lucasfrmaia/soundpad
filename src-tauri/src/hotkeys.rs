use std::path::Path;
use std::str::FromStr;
use std::sync::atomic::Ordering;

use parking_lot::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::commands::AppState;
use crate::errors::{AppError, AppResult};
use crate::i18n::{is_en, tr};

/// Serializes all OS global-shortcut sync/suspend operations so rapid updates never race.
static HOTKEY_SYNC_LOCK: Mutex<()> = Mutex::new(());

/// Normalizes a user-facing shortcut string (e.g. "Ctrl+Alt+1") into a canonical
/// `tauri_plugin_global_shortcut::Shortcut`.
pub fn parse_shortcut(combo: &str) -> AppResult<Shortcut> {
    let trimmed = combo.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(
            tr("O atalho não pode ser vazio.", "The shortcut cannot be empty.").into(),
        ));
    }
    Shortcut::from_str(trimmed).map_err(|_| {
        AppError::Validation(if is_en() {
            format!(
                "Shortcut \"{trimmed}\" is not supported by Windows. Try combinations like Ctrl+Alt+1, Alt+Shift+S, F8, or Numpad1."
            )
        } else {
            format!(
                "Atalho \"{trimmed}\" não é suportado pelo Windows. Tente combinações como Ctrl+Alt+1, Alt+Shift+S, F8 ou Numpad1."
            )
        })
    })
}

/// Validates and registers all active OS-level global shortcuts (Stop-All + every Sound hotkey).
///
/// IMPORTANT: Must NEVER be called synchronously on the main UI thread (e.g. inside `setup`
/// or a non-async Tauri command), because `tauri-plugin-global-shortcut` dispatches to the main
/// thread and waits on a channel. Always call from `spawn_blocking` or a worker thread.
pub fn sync_global_shortcuts(app: &AppHandle) -> AppResult<()> {
    let _guard = HOTKEY_SYNC_LOCK.lock();

    let Some(state) = app.try_state::<AppState>() else {
        return Ok(());
    };

    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    if state.hotkeys_suspended.load(Ordering::Relaxed) {
        return Ok(());
    }

    let settings = state.db.load_settings().unwrap_or_default();
    let sounds = state.db.list_sounds().unwrap_or_default();

    // 1. Register global Stop-All hotkey
    let stop_combo = settings.stop_all_hotkey.trim().to_string();
    if !stop_combo.is_empty() {
        if let Ok(stop_shortcut) = parse_shortcut(&stop_combo) {
            let stop_combo_label = stop_combo.clone();
            let _ = gs.on_shortcut(stop_shortcut, move |app_handle, _shortcut, event| {
                if event.state != ShortcutState::Pressed {
                    return;
                }
                let handle = app_handle.clone();
                let combo_for_event = stop_combo_label.clone();
                std::thread::spawn(move || {
                    if let Some(st) = handle.try_state::<AppState>() {
                        let snap = st.engine.snapshot();
                        let active_ids: Vec<String> = snap
                            .active_voices
                            .into_iter()
                            .map(|v| v.sound_id)
                            .collect();
                        st.engine.stop_all();
                        apply_reset_policies(&st, &active_ids);
                        let _ = handle.emit("playback:stopped-all", combo_for_event);
                    }
                });
            });
        }
    }

    // 2. Register per-sound global hotkeys
    for sound in sounds {
        let Some(ref raw_hotkey) = sound.hotkey else {
            continue;
        };
        let combo = raw_hotkey.trim();
        if combo.is_empty() || combo.eq_ignore_ascii_case(&stop_combo) {
            continue;
        }
        let Ok(shortcut) = parse_shortcut(combo) else {
            continue;
        };

        let sound_id = sound.id.clone();
        let _ = gs.on_shortcut(shortcut, move |app_handle, _shortcut, event| {
            if event.state != ShortcutState::Pressed {
                return;
            }
            let handle = app_handle.clone();
            let sid = sound_id.clone();
            std::thread::spawn(move || {
                trigger_sound_by_hotkey(&handle, &sid);
            });
        });
    }

    Ok(())
}

/// Validates that a single shortcut can actually be registered with Windows (e.g., not already
/// claimed by another OS application) and then performs a full resync.
pub fn validate_and_sync_shortcut(app: &AppHandle, combo: &str) -> AppResult<()> {
    let shortcut = parse_shortcut(combo)?;

    let _guard = HOTKEY_SYNC_LOCK.lock();
    let Some(state) = app.try_state::<AppState>() else {
        return Ok(());
    };

    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    // Probe-register this exact shortcut to verify Windows accepts it right now
    let probe_res = gs.register(shortcut);
    if let Err(err) = probe_res {
        // Restore existing shortcuts before surfacing the error
        drop(_guard);
        let _ = sync_global_shortcuts(app);
        return Err(AppError::Validation(if is_en() {
            format!(
                "Windows did not allow registering shortcut \"{combo}\" (it may already be in use by another app): {err}"
            )
        } else {
            format!(
                "O Windows não permitiu registrar o atalho \"{combo}\" (pode estar em uso por outro programa): {err}"
            )
        }));
    }
    let _ = gs.unregister(shortcut);

    let suspended = state.hotkeys_suspended.load(Ordering::Relaxed);
    drop(_guard);

    if !suspended {
        sync_global_shortcuts(app)?;
    }
    Ok(())
}

/// Temporarily suspends or resumes all OS global hotkeys (used while recording a new shortcut
/// in the UI so already-registered combinations reach the WebView cleanly).
pub fn set_hotkeys_suspended(app: &AppHandle, suspended: bool) -> AppResult<()> {
    if let Some(state) = app.try_state::<AppState>() {
        state.hotkeys_suspended.store(suspended, Ordering::Relaxed);
    }
    if suspended {
        let _guard = HOTKEY_SYNC_LOCK.lock();
        let _ = app.global_shortcut().unregister_all();
        Ok(())
    } else {
        sync_global_shortcuts(app)
    }
}

fn trigger_sound_by_hotkey(app: &AppHandle, sound_id: &str) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };

    let Ok(sound) = state.db.get_sound(sound_id) else {
        return;
    };
    let path = Path::new(&sound.file_path);
    if !path.exists() {
        let _ = state.db.mark_missing_by_path(&sound.file_path);
        let _ = app.emit("library:updated", ());
        return;
    }

    if let Ok(status) = state
        .engine
        .play_sound(&sound.id, path, sound.volume_gain, sound.speed_ratio)
    {
        let _ = state.db.increment_play_count(&sound.id);
        let _ = app.emit("playback:hotkey-triggered", status);
    }
}

fn apply_reset_policies(state: &AppState, finished_ids: &[String]) {
    if finished_ids.is_empty() {
        return;
    }
    let Ok(settings) = state.db.load_settings() else {
        return;
    };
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
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_common_soundboard_shortcuts() {
        let valid = [
            "Alt+Shift+S",
            "Ctrl+Alt+1",
            "Ctrl+Shift+A",
            "Alt+Q",
            "F1",
            "F12",
            "Numpad0",
            "Numpad9",
            "NumpadAdd",
            "NumpadSubtract",
            "NumpadMultiply",
            "NumpadDivide",
            "Ctrl+Numpad1",
            "Alt+Space",
            "Ctrl+ArrowUp",
            "Insert",
            "Home",
            "End",
        ];
        for combo in valid {
            assert!(
                parse_shortcut(combo).is_ok(),
                "Expected valid shortcut to parse: {combo}"
            );
        }
        assert!(parse_shortcut("").is_err());
    }
}
