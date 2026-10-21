use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use parking_lot::Mutex;
use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::database::{Database, SoundRecord};
use crate::errors::{AppError, AppResult};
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

        let local_candidate = self.bin_dir.join(&exe_name);
        if local_candidate.exists() {
            return Some(local_candidate);
        }

        // Check system PATH via explicit version invocation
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
            return Err(AppError::Validation("Insira uma URL válida.".into()));
        }
        if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
            return Err(AppError::Validation(
                "A URL deve iniciar com https:// ou http://".into(),
            ));
        }
        // Reject shell metacharacters or newline injection
        if trimmed.chars().any(|c| c.is_control() || c == '`' || c == ';') {
            return Err(AppError::Validation(
                "URL contém caracteres inválidos ou não permitidos.".into(),
            ));
        }

        let lower = trimmed.to_lowercase();
        if lower.contains("youtube.com/") || lower.contains("youtu.be/") {
            Ok("youtube".to_string())
        } else if lower.contains("instagram.com/") {
            Ok("instagram".to_string())
        } else {
            Err(AppError::Validation(
                "Plataforma não suportada. Insira um link público do YouTube (vídeo/Shorts) ou Instagram (Reels/Post).".into(),
            ))
        }
    }

    pub fn probe_url_metadata(&self, url: &str) -> AppResult<MediaMetadataPreview> {
        let platform = Self::detect_platform_and_validate(url)?;
        let yt_dlp = self.resolve_binary("yt-dlp").ok_or_else(|| {
            AppError::Download(
                "O utilitário 'yt-dlp' não foi encontrado no sistema. Instale-o via Winget ('winget install yt-dlp.yt-dlp') ou clique em Instalar Dependência nas Configurações.".into(),
            )
        })?;

        let mut cmd = Command::new(yt_dlp);
        cmd.args([
            "--dump-single-json",
            "--no-playlist",
            "--no-warnings",
            "--",
            url.trim(),
        ]);

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }

        let output = cmd
            .output()
            .map_err(|e| AppError::Download(format!("Erro ao executar yt-dlp: {e}")))?;

        if !output.status.success() {
            let err_str = String::from_utf8_lossy(&output.stderr);
            return Err(AppError::Download(format!(
                "Não foi possível extrair informações da mídia (verifique se o link é público): {}",
                err_str.lines().last().unwrap_or("Erro desconhecido")
            )));
        }

        let json: serde_json::Value = serde_json::from_slice(&output.stdout)
            .map_err(|e| AppError::Download(format!("Resposta de metadados inválida: {e}")))?;

        let title = json
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Áudio Importado")
            .to_string();
        let uploader = json
            .get("uploader")
            .or_else(|| json.get("channel"))
            .and_then(|v| v.as_str())
            .unwrap_or("Criador")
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

    pub fn start_download(
        &self,
        db: Arc<Database>,
        library_folder: PathBuf,
        url: String,
        custom_title: Option<String>,
        target_format: String,
    ) -> AppResult<DownloadTaskStatus> {
        let platform = Self::detect_platform_and_validate(&url)?;
        let yt_dlp = self.resolve_binary("yt-dlp").ok_or_else(|| {
            AppError::Download(
                "Executável 'yt-dlp' não encontrado. Instale com 'winget install yt-dlp.yt-dlp'.".into(),
            )
        })?;

        let format_clean = match target_format.to_lowercase().as_str() {
            "wav" => "wav",
            "flac" => "flac",
            _ => "mp3",
        }
        .to_string();

        let task_id = uuid::Uuid::new_v4().to_string();
        let display_title = custom_title
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Baixando mídia...".to_string());

        let initial_status = DownloadTaskStatus {
            task_id: task_id.clone(),
            url: url.trim().to_string(),
            platform: platform.clone(),
            title: display_title.clone(),
            format: format_clean.clone(),
            progress_percent: 2.0,
            status: "downloading".to_string(),
            status_detail: "Iniciando extração segura com yt-dlp...".to_string(),
            imported_sound: None,
            error_message: None,
        };

        self.tasks
            .lock()
            .insert(task_id.clone(), initial_status.clone());

        let tasks_ref = self.tasks.clone();
        let children_ref = self.children.clone();
        let task_id_Worker = task_id.clone();
        let url_clean = url.trim().to_string();

        std::thread::spawn(move || {
            let _ = std::fs::create_dir_all(&library_folder);
            let safe_stem = sanitize_filename(&display_title);
            let dummy = library_folder.join(format!("{}.{}", safe_stem, format_clean));
            let final_dest = resolve_non_conflicting_path(&library_folder, &dummy);

            let mut cmd = Command::new(&yt_dlp);
            cmd.args([
                "--no-playlist",
                "--newline",
                "-x",
                "--audio-format",
                &format_clean,
                "--audio-quality",
                "0",
                "-o",
                &final_dest.to_string_lossy(),
                "--",
                &url_clean,
            ])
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
                        .insert(task_id_Worker.clone(), child_arc.clone());

                    let pct_regex = Regex::new(r"(\d+(?:\.\d+)?)%").ok();
                    if let Some(out) = stdout {
                        let reader = BufReader::new(out);
                        for line in reader.lines().flatten() {
                            if let Some(ref re) = pct_regex {
                                if let Some(caps) = re.captures(&line) {
                                    if let Ok(pct) = caps[1].parse::<f32>() {
                                        if let Some(t) = tasks_ref.lock().get_mut(&task_id_Worker) {
                                            if t.status != "cancelled" {
                                                t.progress_percent = pct.clamp(5.0, 95.0);
                                                t.status_detail = format!("Baixando áudio ({:.1}%)...", pct);
                                            }
                                        }
                                    }
                                }
                            }
                            if line.contains("[ExtractAudio]") {
                                if let Some(t) = tasks_ref.lock().get_mut(&task_id_Worker) {
                                    t.progress_percent = 96.0;
                                    t.status = "converting".into();
                                    t.status_detail = "Convertendo com FFmpeg para a biblioteca...".into();
                                }
                            }
                        }
                    }

                    let exit_ok = if let Some(mut c) = child_arc.lock().take() {
                        c.wait().map(|s| s.success()).unwrap_or(false)
                    } else {
                        false
                    };
                    children_ref.lock().remove(&task_id_Worker);

                    // Check if cancelled
                    let was_cancelled = tasks_ref
                        .lock()
                        .get(&task_id_Worker)
                        .map(|t| t.status == "cancelled")
                        .unwrap_or(false);

                    if was_cancelled {
                        let _ = std::fs::remove_file(&final_dest);
                        return;
                    }

                    if exit_ok && final_dest.exists() {
                        match import_or_update_single_file(&db, &final_dest) {
                            Ok(record) => {
                                if let Some(t) = tasks_ref.lock().get_mut(&task_id_Worker) {
                                    t.progress_percent = 100.0;
                                    t.status = "completed".into();
                                    t.status_detail = "Áudio importado com sucesso na biblioteca!".into();
                                    t.imported_sound = Some(record);
                                }
                            }
                            Err(err) => {
                                if let Some(t) = tasks_ref.lock().get_mut(&task_id_Worker) {
                                    t.status = "failed".into();
                                    t.error_message = Some(err.to_string());
                                    t.status_detail = "Falha ao registrar áudio na biblioteca.".into();
                                }
                            }
                        }
                    } else {
                        if let Some(t) = tasks_ref.lock().get_mut(&task_id_Worker) {
                            t.status = "failed".into();
                            t.error_message = Some(
                                "O download falhou ou a mídia exige autenticação/permissão.".into(),
                            );
                            t.status_detail = "Falha na extração da URL.".into();
                        }
                    }
                }
                Err(e) => {
                    if let Some(t) = tasks_ref.lock().get_mut(&task_id_Worker) {
                        t.status = "failed".into();
                        t.error_message = Some(format!("Erro ao iniciar processo yt-dlp: {e}"));
                    }
                }
            }
        });

        Ok(initial_status)
    }

    pub fn cancel_download(&self, task_id: &str) -> AppResult<()> {
        if let Some(t) = self.tasks.lock().get_mut(task_id) {
            t.status = "cancelled".into();
            t.status_detail = "Download cancelado pelo usuário.".into();
        }
        if let Some(child_arc) = self.children.lock().remove(task_id) {
            if let Some(mut child) = child_arc.lock().take() {
                let _ = child.kill();
            }
        }
        Ok(())
    }

    pub fn list_tasks(&self) -> Vec<DownloadTaskStatus> {
        let map = self.tasks.lock();
        let mut list: Vec<DownloadTaskStatus> = map.values().cloned().collect();
        list.sort_by(|a, b| b.task_id.cmp(&a.task_id));
        list
    }
}
