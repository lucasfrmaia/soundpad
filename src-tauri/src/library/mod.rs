use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use chrono::Utc;
use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use parking_lot::Mutex;
use sha2::{Digest, Sha256};

use crate::audio::decoder::{is_supported_audio_file, probe_audio_metadata};
use crate::database::{Database, SoundRecord};
use crate::errors::{AppError, AppResult};
use crate::i18n::{is_en, tr};

/// Fast partial SHA-256 fingerprint (file size + first 64KB + last 64KB)
/// Enables instant rename detection without reading hundreds of megabytes
pub fn compute_fast_file_hash(path: &Path) -> AppResult<String> {
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    let mut hasher = Sha256::new();
    hasher.update(len.to_le_bytes());

    let chunk_size = 65536usize;
    let mut buf = vec![0u8; chunk_size];
    let n1 = file.read(&mut buf)?;
    hasher.update(&buf[..n1]);

    if len > (chunk_size as u64) * 2 {
        file.seek(SeekFrom::End(-(chunk_size as i64)))?;
        let n2 = file.read(&mut buf)?;
        hasher.update(&buf[..n2]);
    }

    Ok(hex::encode(hasher.finalize()))
}

pub fn scan_and_reconcile_directory(db: &Database, folder_path: &Path) -> AppResult<Vec<SoundRecord>> {
    if !folder_path.exists() {
        fs::create_dir_all(folder_path)?;
    }
    if !folder_path.is_dir() {
        return Err(AppError::Validation(if is_en() {
            format!("The selected path is not a valid folder: {}", folder_path.display())
        } else {
            format!("O caminho selecionado não é uma pasta válida: {}", folder_path.display())
        }));
    }

    let existing = db.list_sounds()?;
    let existing_by_path: std::collections::HashMap<&str, (u64, bool)> = existing
        .iter()
        .map(|rec| (rec.file_path.as_str(), (rec.file_size_bytes, rec.is_missing)))
        .collect();
    let mut seen_paths = std::collections::HashSet::<String>::with_capacity(existing.len());
    let mut new_or_changed_paths: Vec<PathBuf> = Vec::new();

    let entries = fs::read_dir(folder_path)?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() && is_supported_audio_file(&path) {
            let norm_path = normalize_path_string(&path);
            seen_paths.insert(norm_path.clone());

            // Fast path: skip Symphonia header probe + SHA-256 hashing for unchanged files already in DB
            let unchanged = existing_by_path
                .get(norm_path.as_str())
                .and_then(|&(saved_size, is_missing)| {
                    if is_missing {
                        return Some(false);
                    }
                    let disk_size = fs::metadata(&path).ok()?.len();
                    Some(disk_size == saved_size)
                })
                .unwrap_or(false);

            if !unchanged {
                new_or_changed_paths.push(path);
            }
        }
    }

    // Mark files that disappeared from the folder as missing first so rename reconciliation works
    let mut marked_any_missing = false;
    for rec in &existing {
        if !seen_paths.contains(&rec.file_path) && !Path::new(&rec.file_path).exists() {
            let _ = db.mark_missing_by_path(&rec.file_path);
            marked_any_missing = true;
        }
    }

    // Only probe/hash new or modified files (instead of re-hashing every unchanged file twice!)
    for path in &new_or_changed_paths {
        let _ = import_or_update_single_file(db, path);
    }

    // If any file disappeared and wasn't reconciled yet, do a targeted pass over new files only
    if marked_any_missing && !new_or_changed_paths.is_empty() {
        for path in &new_or_changed_paths {
            let _ = import_or_update_single_file(db, path);
        }
    }

    db.list_sounds()
}

pub fn import_or_update_single_file(db: &Database, path: &Path) -> AppResult<SoundRecord> {
    if !path.exists() || !path.is_file() {
        return Err(AppError::NotFound(if is_en() {
            format!("File not found: {}", path.display())
        } else {
            format!("Arquivo não encontrado: {}", path.display())
        }));
    }

    if !is_supported_audio_file(path) {
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or_else(|| tr("desconhecido", "unknown"));
        return Err(AppError::UnsupportedFormat(if is_en() {
            format!("The '.{}' format is not supported. Use MP3, WAV, FLAC, OGG, or M4A.", ext)
        } else {
            format!("O formato '.{}' não é suportado. Utilize MP3, WAV, FLAC, OGG ou M4A.", ext)
        }));
    }

    let meta = fs::metadata(path)?;
    let probe = probe_audio_metadata(path)?;
    let file_hash = compute_fast_file_hash(path)?;
    let norm_path = normalize_path_string(path);

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("audio")
        .to_string();

    let title = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or_else(|| tr("Áudio", "Audio"))
        .to_string();

    let now = Utc::now().to_rfc3339();

    let record = SoundRecord {
        id: uuid::Uuid::new_v4().to_string(),
        file_path: norm_path,
        file_hash,
        title,
        file_name,
        format: probe.format,
        duration_ms: probe.duration_ms,
        sample_rate: probe.sample_rate,
        channels: probe.channels,
        file_size_bytes: meta.len(),
        is_favorite: false,
        volume_gain: 1.0,
        speed_ratio: 1.0,
        play_count: 0,
        custom_order: 0,
        hotkey: None,
        is_missing: false,
        created_at: now.clone(),
        updated_at: now,
        last_played_at: None,
    };

    db.upsert_sound(&record)
}

/// Copies external audio files into the active Soundpad library folder safely avoiding overwrites
pub fn copy_files_into_library(
    db: &Database,
    library_folder: &Path,
    source_paths: &[PathBuf],
) -> AppResult<Vec<SoundRecord>> {
    if !library_folder.exists() {
        fs::create_dir_all(library_folder)?;
    }

    let mut imported = Vec::new();
    for src in source_paths {
        if !is_supported_audio_file(src) {
            return Err(AppError::UnsupportedFormat(if is_en() {
                format!(
                    "Unsupported format for '{}'. Accepted formats: MP3, WAV, FLAC, OGG, M4A.",
                    src.display()
                )
            } else {
                format!(
                    "Formato não suportado para '{}'. Formatos aceitos: MP3, WAV, FLAC, OGG, M4A.",
                    src.display()
                )
            }));
        }

        let dest = if src.parent() == Some(library_folder) {
            src.clone()
        } else {
            let unique_dest = resolve_non_conflicting_path(library_folder, src);
            fs::copy(src, &unique_dest)?;
            unique_dest
        };

        let rec = import_or_update_single_file(db, &dest)?;
        imported.push(rec);
    }

    Ok(imported)
}

/// Changes library folder with optional safe file migration (copying existing files to new directory)
pub fn change_library_folder(
    db: &Database,
    new_folder: &Path,
    migrate_existing_files: bool,
) -> AppResult<Vec<SoundRecord>> {
    if !new_folder.exists() {
        fs::create_dir_all(new_folder)?;
    }

    if migrate_existing_files {
        let current_sounds = db.list_sounds()?;
        for s in current_sounds {
            let src = PathBuf::from(&s.file_path);
            if src.exists() && src.parent() != Some(new_folder) {
                let dst = resolve_non_conflicting_path(new_folder, &src);
                if fs::copy(&src, &dst).is_ok() {
                    let norm_dst = normalize_path_string(&dst);
                    let fname = dst
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or(&s.file_name);
                    let _ = db.rename_sound(&s.id, &s.title, Some(&norm_dst), Some(fname));
                }
            }
        }
    }

    scan_and_reconcile_directory(db, new_folder)
}

/// Deletes file permanently using Windows Recycle Bin (`trash` crate)
pub fn delete_sound_file_to_trash(db: &Database, sound_id: &str) -> AppResult<()> {
    let rec = db.get_sound(sound_id)?;
    let path = PathBuf::from(&rec.file_path);
    if path.exists() {
        trash::delete(&path).map_err(|e| {
            AppError::Io(format!(
                "{}: {e}",
                tr(
                    "Falha ao enviar arquivo para a Lixeira do Windows",
                    "Failed to move file to the Windows Recycle Bin",
                )
            ))
        })?;
    }
    db.remove_sound_from_library(sound_id)?;
    Ok(())
}

pub fn resolve_non_conflicting_path(target_dir: &Path, original_file: &Path) -> PathBuf {
    let stem = original_file
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("audio");
    let ext = original_file
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("mp3");

    let sanitized_stem = sanitize_filename(stem);
    let mut candidate = target_dir.join(format!("{}.{}", sanitized_stem, ext));
    let mut counter = 1u32;

    while candidate.exists() {
        candidate = target_dir.join(format!("{} ({}).{}", sanitized_stem, counter, ext));
        counter += 1;
    }

    candidate
}

pub fn sanitize_filename(name: &str) -> String {
    let invalid_chars = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];
    let cleaned: String = name
        .chars()
        .map(|c| if invalid_chars.contains(&c) || c.is_control() { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "audio_clip".to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

pub fn normalize_path_string(path: &Path) -> String {
    path.to_string_lossy().replace('/', "\\")
}

/// Directory Watcher with debounce and automatic reconciliation
pub struct LibraryWatcher {
    watcher: Mutex<Option<RecommendedWatcher>>,
    watched_path: Mutex<Option<PathBuf>>,
}

impl LibraryWatcher {
    pub fn new() -> Self {
        Self {
            watcher: Mutex::new(None),
            watched_path: Mutex::new(None),
        }
    }

    pub fn watch_folder<F>(&self, folder: PathBuf, db: Arc<Database>, on_change: F) -> AppResult<()>
    where
        F: Fn() + Send + Sync + 'static,
    {
        if !folder.exists() {
            fs::create_dir_all(&folder)?;
        }

        let folder_for_cb = folder.clone();
        let on_change = Arc::new(on_change);
        let pending_gen = Arc::new(std::sync::atomic::AtomicU64::new(0));

        let mut watcher = RecommendedWatcher::new(
            move |res: Result<Event, notify::Error>| {
                if let Ok(_event) = res {
                    // Trailing-edge debounce (400ms): guarantees rapid create+delete sequences
                    // always reconcile cleanly after filesystem settles instead of dropping deletes.
                    let gen = pending_gen.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                    let pending_check = pending_gen.clone();
                    let db_bg = db.clone();
                    let folder_bg = folder_for_cb.clone();
                    let cb_bg = on_change.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(400));
                        if pending_check.load(std::sync::atomic::Ordering::SeqCst) == gen {
                            let _ = scan_and_reconcile_directory(&db_bg, &folder_bg);
                            cb_bg();
                        }
                    });
                }
            },
            Config::default(),
        )
        .map_err(|e| {
            AppError::Io(format!(
                "{}: {e}",
                tr("Erro ao iniciar monitor de pasta", "Failed to start folder watcher")
            ))
        })?;

        watcher.watch(&folder, RecursiveMode::NonRecursive).map_err(|e| {
            AppError::Io(format!(
                "{}: {e}",
                tr("Não foi possível monitorar a pasta", "Could not watch folder")
            ))
        })?;

        *self.watcher.lock() = Some(watcher);
        *self.watched_path.lock() = Some(folder);
        Ok(())
    }
}
