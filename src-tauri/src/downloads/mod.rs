use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use parking_lot::Mutex;
use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::database::{Database, SoundRecord};
use crate::errors::{AppError, AppResult};
use crate::i18n::{is_en, tr};
use crate::library::{import_or_update_single_file, resolve_non_conflicting_path, sanitize_filename};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaMetadataPreview {
    pub url: String,
    pub platform: String,
    pub title: String,
    pub uploader: String,
    pub duration_seconds: f64,
    pub thumbnail_url: Option<String>,
    pub suggested_filename: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadTaskStatus {
    pub task_id: String,
    pub url: String,
    pub platform: String,
    pub title: String,
    pub format: String,
    pub progress_percent: f32,
    pub status: String, // "fetching" | "downloading" | "converting" | "completed" | "failed" | "cancelled"
    pub status_detail: String,
    pub imported_sound: Option<SoundRecord>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExternalToolStatus {
    pub yt_dlp_available: bool,
    pub yt_dlp_path: Option<String>,
    pub ffmpeg_available: bool,
    pub ffmpeg_path: Option<String>,
}

pub struct DownloadManager {
    tasks: Arc<Mutex<HashMap<String, DownloadTaskStatus>>>,
    children: Arc<Mutex<HashMap<String, Arc<Mutex<Option<Child>>>>>>,
    bin_dir: PathBuf,
}

impl DownloadManager {
    pub fn new(bin_dir: PathBuf) -> Self {
        let _ = std::fs::create_dir_all(&bin_dir);
        Self {
            tasks: Arc::new(Mutex::new(HashMap::new())),
            children: Arc::new(Mutex::new(HashMap::new())),
            bin_dir,
        }
    }

    pub fn resolve_binary(&self, bin_name: &str) -> Option<PathBuf> {
        let exe_name = if cfg!(windows) {
            format!("{bin_name}.exe")
        } else {
            bin_name.to_string()
        };

        // 1. User-local AppData bin directory (%LOCALAPPDATA%\VortexSoundpad\bin)
        let local_candidate = self.bin_dir.join(&exe_name);
        if local_candidate.exists() {
            return Some(local_candidate);
        }

        // 2. Bundled Tauri installer resource directories next to the executable
        if let Ok(current_exe) = std::env::current_exe() {
            if let Some(exe_dir) = current_exe.parent() {
                let bundled_candidates = [
                    exe_dir.join("resources").join("bin").join(&exe_name),
                    exe_dir.join("bin").join(&exe_name),
                    exe_dir.join(&exe_name),
                ];
                for candidate in bundled_candidates {
                    if candidate.exists() {
                        return Some(candidate);
                    }
                }
            }
        }

        // 3. Check system PATH via explicit version invocation
        let mut cmd = Command::new(&exe_name);
        cmd.arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }

        if cmd.status().is_ok() {
            return Some(PathBuf::from(exe_name));
        }

        None
    }

    /// Automatically downloads the official standalone `yt-dlp.exe` binary into AppData\VortexSoundpad\bin
    pub fn install_yt_dlp(&self) -> AppResult<String> {
        let _ = std::fs::create_dir_all(&self.bin_dir);
        let dest = self.bin_dir.join(if cfg!(windows) {
            "yt-dlp.exe"
        } else {
            "yt-dlp"
        });

        let url = if cfg!(windows) {
            "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
        } else {
            "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp"
        };

        let mut cmd = Command::new("curl.exe");
        cmd.args([
            "-L",
            "--fail",
            "--silent",
            "--show-error",
            "-o",
            &dest.to_string_lossy(),
            url,
        ]);

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }

        let out = cmd.output().map_err(|e| {
            AppError::Download(format!(
                "{}: {e}",
                tr("Erro ao baixar yt-dlp automaticamente", "Failed to download yt-dlp automatically")
            ))
        })?;

        if !out.status.success() || !dest.exists() {
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(AppError::Download(format!(
                "{}: {}",
                tr(
                    "Não foi possível baixar yt-dlp automaticamente",
                    "Could not download yt-dlp automatically",
                ),
                err.trim()
            )));
        }

        Ok(dest.to_string_lossy().to_string())
    }

    pub fn check_tools(&self) -> ExternalToolStatus {
        let yt = self.resolve_binary("yt-dlp");
        let ff = self.resolve_binary("ffmpeg");
        ExternalToolStatus {
            yt_dlp_available: yt.is_some(),
            yt_dlp_path: yt.map(|p| p.to_string_lossy().to_string()),
            ffmpeg_available: ff.is_some(),
            ffmpeg_path: ff.map(|p| p.to_string_lossy().to_string()),
        }
    }

    pub fn detect_platform_and_validate(url: &str) -> AppResult<String> {
        let trimmed = url.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation(
                tr("Insira uma URL válida.", "Please enter a valid URL.").into(),
            ));
        }
        if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
            return Err(AppError::Validation(
                tr(
                    "A URL deve iniciar com https:// ou http://",
                    "The URL must start with https:// or http://",
                )
                .into(),
            ));
        }
        // Reject shell metacharacters or newline injection
        if trimmed.chars().any(|c| c.is_control() || c == '`' || c == ';') {
            return Err(AppError::Validation(
                tr(
                    "URL contém caracteres inválidos ou não permitidos.",
                    "URL contains invalid or disallowed characters.",
                )
                .into(),
            ));
        }

        let lower = trimmed.to_lowercase();
        if lower.contains("youtube.com/") || lower.contains("youtu.be/") {
            Ok("youtube".to_string())
        } else if lower.contains("instagram.com/") {
            Ok("instagram".to_string())
        } else {
            Err(AppError::Validation(
                tr(
                    "Plataforma não suportada. Insira um link público do YouTube (vídeo/Shorts) ou Instagram (Reels/Post).",
                    "Unsupported platform. Please enter a public YouTube (video/Shorts) or Instagram (Reels/Post) link.",
                )
                .into(),
            ))
        }
    }

    pub fn probe_url_metadata(&self, url: &str) -> AppResult<MediaMetadataPreview> {
        let platform = Self::detect_platform_and_validate(url)?;
        let yt_dlp = self.resolve_binary("yt-dlp").ok_or_else(|| {
            AppError::Download(
                tr(
                    "O utilitário 'yt-dlp' não foi encontrado. Clique em 'Instalar yt-dlp' para baixar automaticamente.",
                    "The 'yt-dlp' tool was not found. Click 'Install yt-dlp' to download it automatically.",
                )
                .into(),
            )
        })?;

        let mut cmd = Command::new(yt_dlp);
        cmd.args([
            "--dump-single-json",
            "--no-playlist",
            "--no-warnings",
            "--encoding",
            "utf-8",
            "--",
            url.trim(),
        ]);

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }

        let output = cmd.output().map_err(|e| {
            AppError::Download(format!("{}: {e}", tr("Erro ao executar yt-dlp", "Failed to run yt-dlp")))
        })?;

        if !output.status.success() {
            let err_str = String::from_utf8_lossy(&output.stderr);
            return Err(AppError::Download(format!(
                "{}: {}",
                tr(
                    "Não foi possível extrair informações da mídia (verifique se o link é público)",
                    "Could not extract media info (check that the link is public)",
                ),
                err_str
                    .lines()
                    .last()
                    .unwrap_or_else(|| tr("Erro desconhecido", "Unknown error"))
            )));
        }

        let json: serde_json::Value = serde_json::from_slice(&output.stdout).map_err(|e| {
            AppError::Download(format!(
                "{}: {e}",
                tr("Resposta de metadados inválida", "Invalid metadata response")
            ))
        })?;

        let title = json
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or_else(|| tr("Áudio Importado", "Imported Audio"))
            .to_string();
        let uploader = json
            .get("uploader")
            .or_else(|| json.get("channel"))
            .and_then(|v| v.as_str())
            .unwrap_or_else(|| tr("Criador", "Creator"))
            .to_string();
        let duration_seconds = json
            .get("duration")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0);
        let thumbnail_url = json
            .get("thumbnail")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        let suggested_filename = sanitize_filename(&title);

        Ok(MediaMetadataPreview {
            url: url.trim().to_string(),
            platform,
            title,
            uploader,
            duration_seconds,
            thumbnail_url,
            suggested_filename,
        })
    }

    fn fetch_video_title_quick(yt_dlp: &PathBuf, url: &str) -> Option<String> {
        let mut cmd = Command::new(yt_dlp);
        cmd.args([
            "--print",
            "title",
            "--no-playlist",
            "--no-warnings",
            "--encoding",
            "utf-8",
            "--",
            url,
        ]);

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }

        let output = cmd.output().ok()?;
        if !output.status.success() {
            return None;
        }
        let raw = String::from_utf8_lossy(&output.stdout);
        let first_line = raw.lines().find(|l| !l.trim().is_empty())?.trim();
        if first_line.is_empty() {
            None
        } else {
            Some(first_line.to_string())
        }
    }

    pub fn start_download(
        &self,
        db: Arc<Database>,
        target_folder: PathBuf,
        url: String,
        custom_title: Option<String>,
        target_format: String,
    ) -> AppResult<DownloadTaskStatus> {
        let platform = Self::detect_platform_and_validate(&url)?;
        let yt_dlp = self.resolve_binary("yt-dlp").ok_or_else(|| {
            AppError::Download(
                tr(
                    "Executável 'yt-dlp' não encontrado. Clique em 'Instalar yt-dlp' na tela de downloads.",
                    "Executable 'yt-dlp' not found. Click 'Install yt-dlp' on the downloads screen.",
                )
                .into(),
            )
        })?;
        let ffmpeg_bin = self.resolve_binary("ffmpeg");

        let format_clean = match target_format.to_lowercase().as_str() {
            "wav" => "wav",
            "flac" => "flac",
            _ => "mp3",
        }
        .to_string();

        let explicit_title = custom_title
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let task_id = uuid::Uuid::new_v4().to_string();
        let initial_title = explicit_title
            .clone()
            .unwrap_or_else(|| tr("Obtendo título do vídeo...", "Fetching video title...").to_string());

        let initial_status = DownloadTaskStatus {
            task_id: task_id.clone(),
            url: url.trim().to_string(),
            platform: platform.clone(),
            title: initial_title,
            format: format_clean.clone(),
            progress_percent: 2.0,
            status: "fetching".to_string(),
            status_detail: tr("Obtendo informações do vídeo...", "Fetching video details...").to_string(),
            imported_sound: None,
            error_message: None,
        };

        self.tasks
            .lock()
            .insert(task_id.clone(), initial_status.clone());

        let tasks_ref = self.tasks.clone();
        let children_ref = self.children.clone();
        let task_id_worker = task_id.clone();
        let url_clean = url.trim().to_string();

        std::thread::spawn(move || {
            let _ = std::fs::create_dir_all(&target_folder);

            // Always resolve the real video title when user didn't type a custom name
            let resolved_title = match explicit_title {
                Some(t) => t,
                None => Self::fetch_video_title_quick(&yt_dlp, &url_clean)
                    .unwrap_or_else(|| tr("Áudio Importado", "Imported Audio").to_string()),
            };

            // Check if cancelled during metadata fetch
            if tasks_ref
                .lock()
                .get(&task_id_worker)
                .map(|t| t.status == "cancelled")
                .unwrap_or(false)
            {
                return;
            }

            if let Some(t) = tasks_ref.lock().get_mut(&task_id_worker) {
                t.title = resolved_title.clone();
                t.status = "downloading".into();
                t.progress_percent = 5.0;
                t.status_detail = if is_en() {
                    format!("Downloading to {}...", target_folder.display())
                } else {
                    format!("Baixando em {}...", target_folder.display())
                };
            }

            let safe_stem = sanitize_filename(&resolved_title);
            let dummy = target_folder.join(format!("{}.{}", safe_stem, format_clean));
            let final_dest = resolve_non_conflicting_path(&target_folder, &dummy);

            // Download & convert inside an isolated temp directory so LibraryWatcher NEVER sees
            // intermediate .m4a/.mp4/.webm/.part files and never creates duplicate ghost entries!
            let staging_dir = std::env::temp_dir().join(format!("vortex_dl_{}", task_id_worker));
            let _ = std::fs::create_dir_all(&staging_dir);
            let staged_base = staging_dir.join("media");
            let staged_expected = staging_dir.join(format!("media.{}", format_clean));
            let output_template = format!("{}.%(ext)s", staged_base.to_string_lossy());

            let mut cmd = Command::new(&yt_dlp);
            cmd.args([
                "--no-playlist",
                "--newline",
                "-x",
                "--audio-format",
                &format_clean,
                "--audio-quality",
                "0",
            ]);

            if let Some(ref ff_path) = ffmpeg_bin {
                if let Some(ff_parent) = ff_path.parent() {
                    if !ff_parent.as_os_str().is_empty() {
                        cmd.arg("--ffmpeg-location").arg(ff_parent);
                    }
                }
            }

            cmd.args(["-o", &output_template, "--", &url_clean])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());

            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x08000000);
            }

            let child_res = cmd.spawn();
            match child_res {
                Ok(mut child) => {
                    let stdout = child.stdout.take();
                    let child_arc = Arc::new(Mutex::new(Some(child)));
                    children_ref
                        .lock()
                        .insert(task_id_worker.clone(), child_arc.clone());

                    let pct_regex = Regex::new(r"(\d+(?:\.\d+)?)%").ok();
                    if let Some(out) = stdout {
                        let reader = BufReader::new(out);
                        for line in reader.lines().flatten() {
                            if let Some(ref re) = pct_regex {
                                if let Some(caps) = re.captures(&line) {
                                    if let Ok(pct) = caps[1].parse::<f32>() {
                                        if let Some(t) = tasks_ref.lock().get_mut(&task_id_worker) {
                                            if t.status != "cancelled" {
                                                t.progress_percent = pct.clamp(5.0, 95.0);
                                                t.status_detail = if is_en() {
                                                    format!("Downloading audio ({:.1}%)...", pct)
                                                } else {
                                                    format!("Baixando áudio ({:.1}%)...", pct)
                                                };
                                            }
                                        }
                                    }
                                }
                            }
                            if line.contains("[ExtractAudio]") {
                                if let Some(t) = tasks_ref.lock().get_mut(&task_id_worker) {
                                    t.progress_percent = 96.0;
                                    t.status = "converting".into();
                                    t.status_detail = tr(
                                        "Convertendo com FFmpeg para a pasta escolhida...",
                                        "Converting with FFmpeg to the selected folder...",
                                    )
                                    .into();
                                }
                            }
                        }
                    }

                    let exit_ok = if let Some(mut c) = child_arc.lock().take() {
                        c.wait().map(|s| s.success()).unwrap_or(false)
                    } else {
                        false
                    };
                    children_ref.lock().remove(&task_id_worker);

                    // Check if cancelled
                    let was_cancelled = tasks_ref
                        .lock()
                        .get(&task_id_worker)
                        .map(|t| t.status == "cancelled")
                        .unwrap_or(false);

                    if was_cancelled {
                        let _ = std::fs::remove_dir_all(&staging_dir);
                        return;
                    }

                    // Locate the finished audio file inside the isolated staging folder
                    let staged_audio = if staged_expected.exists() {
                        Some(staged_expected.clone())
                    } else {
                        std::fs::read_dir(&staging_dir)
                            .ok()
                            .and_then(|rd| {
                                rd.flatten()
                                    .map(|e| e.path())
                                    .find(|p| {
                                        p.is_file()
                                            && p.extension()
                                                .and_then(|e| e.to_str())
                                                .map(|ext| ext.eq_ignore_ascii_case(&format_clean))
                                                .unwrap_or(false)
                                    })
                            })
                    };

                    if exit_ok {
                        if let Some(src_audio) = staged_audio {
                            // Re-resolve non-conflicting path right before moving into library folder
                            let dest_path = resolve_non_conflicting_path(&target_folder, &final_dest);
                            let move_res = std::fs::rename(&src_audio, &dest_path).or_else(|_| {
                                // Cross-volume fallback (e.g. C:\Temp -> D:\Music)
                                std::fs::copy(&src_audio, &dest_path).map(|_| ())
                            });
                            let _ = std::fs::remove_dir_all(&staging_dir);

                            match move_res {
                                Ok(()) => match import_or_update_single_file(&db, &dest_path) {
                                    Ok(mut record) => {
                                        if let Ok(renamed) =
                                            db.rename_sound(&record.id, &resolved_title, None, None)
                                        {
                                            record = renamed;
                                        }
                                        if let Some(t) = tasks_ref.lock().get_mut(&task_id_worker) {
                                            t.progress_percent = 100.0;
                                            t.status = "completed".into();
                                            t.status_detail = if is_en() {
                                                format!("Saved to {}", dest_path.display())
                                            } else {
                                                format!("Salvo em {}", dest_path.display())
                                            };
                                            t.imported_sound = Some(record);
                                        }
                                    }
                                    Err(err) => {
                                        if let Some(t) = tasks_ref.lock().get_mut(&task_id_worker) {
                                            t.status = "failed".into();
                                            t.error_message = Some(err.to_string());
                                            t.status_detail = tr(
                                                "Falha ao registrar áudio na biblioteca.",
                                                "Failed to register audio in library.",
                                            )
                                            .into();
                                        }
                                    }
                                },
                                Err(err) => {
                                    if let Some(t) = tasks_ref.lock().get_mut(&task_id_worker) {
                                        t.status = "failed".into();
                                        t.error_message = Some(if is_en() {
                                            format!("Could not move audio to the selected folder: {err}")
                                        } else {
                                            format!("Não foi possível mover o áudio para a pasta escolhida: {err}")
                                        });
                                        t.status_detail = tr(
                                            "Falha ao salvar arquivo final.",
                                            "Failed to save final file.",
                                        )
                                        .into();
                                    }
                                }
                            }
                        } else {
                            let _ = std::fs::remove_dir_all(&staging_dir);
                            if let Some(t) = tasks_ref.lock().get_mut(&task_id_worker) {
                                t.status = "failed".into();
                                t.error_message = Some(
                                    tr(
                                        "O download terminou, mas o arquivo de áudio convertido não foi encontrado.",
                                        "The download finished, but the converted audio file was not found.",
                                    )
                                    .into(),
                                );
                                t.status_detail = tr(
                                    "Falha na conversão do áudio.",
                                    "Audio conversion failed.",
                                )
                                .into();
                            }
                        }
                    } else {
                        let _ = std::fs::remove_dir_all(&staging_dir);
                        if let Some(t) = tasks_ref.lock().get_mut(&task_id_worker) {
                            t.status = "failed".into();
                            t.error_message = Some(
                                tr(
                                    "O download falhou ou a mídia exige autenticação/permissão.",
                                    "Download failed or the media requires authentication/permission.",
                                )
                                .into(),
                            );
                            t.status_detail = tr(
                                "Falha na extração da URL.",
                                "URL extraction failed.",
                            )
                            .into();
                        }
                    }
                }
                Err(e) => {
                    let _ = std::fs::remove_dir_all(&staging_dir);
                    if let Some(t) = tasks_ref.lock().get_mut(&task_id_worker) {
                        t.status = "failed".into();
                        t.error_message = Some(format!(
                            "{}: {e}",
                            tr("Erro ao iniciar processo yt-dlp", "Failed to start yt-dlp process")
                        ));
                    }
                }
            }
        });

        Ok(initial_status)
    }

    pub fn cancel_download(&self, task_id: &str) -> AppResult<()> {
        if let Some(t) = self.tasks.lock().get_mut(task_id) {
            t.status = "cancelled".into();
            t.status_detail = tr("Download cancelado pelo usuário.", "Download cancelled by user.").into();
        }
        if let Some(child_arc) = self.children.lock().remove(task_id) {
            if let Some(mut child) = child_arc.lock().take() {
                let _ = child.kill();
            }
        }
        Ok(())
    }

    pub fn clear_finished_tasks(&self) -> Vec<DownloadTaskStatus> {
        let mut map = self.tasks.lock();
        map.retain(|_, v| {
            matches!(v.status.as_str(), "fetching" | "downloading" | "converting")
        });
        let mut list: Vec<DownloadTaskStatus> = map.values().cloned().collect();
        list.sort_by(|a, b| b.task_id.cmp(&a.task_id));
        list
    }

    pub fn list_tasks(&self) -> Vec<DownloadTaskStatus> {
        let mut map = self.tasks.lock();
        if map.len() > 30 {
            let mut finished_keys: Vec<String> = map
                .iter()
                .filter(|(_, v)| {
                    matches!(v.status.as_str(), "completed" | "failed" | "cancelled")
                })
                .map(|(k, _)| k.clone())
                .collect();
            finished_keys.sort();
            let to_remove = map.len().saturating_sub(25).min(finished_keys.len());
            for k in finished_keys.into_iter().take(to_remove) {
                map.remove(&k);
            }
        }
        let mut list: Vec<DownloadTaskStatus> = map.values().cloned().collect();
        list.sort_by(|a, b| b.task_id.cmp(&a.task_id));
        list
    }
}
