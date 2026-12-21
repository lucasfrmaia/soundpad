use std::path::{Path, PathBuf};
use std::sync::Arc;
use hound::{SampleFormat, WavSpec, WavWriter};
use serde::{Deserialize, Serialize};

use crate::audio::decoder::{compute_waveform_peaks, decode_audio_file, resample_stereo_linear};
use crate::database::{Database, SoundRecord, WaveformCacheRecord};
use crate::errors::{AppError, AppResult};
use crate::i18n::{is_en, tr};
use crate::library::{import_or_update_single_file, resolve_non_conflicting_path, sanitize_filename};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TimelineClip {
    pub id: String,
    /// Start frame in the original source audio (sample-accurate)
    pub source_start_frame: usize,
    /// End frame in the original source audio (sample-accurate, exclusive)
    pub source_end_frame: usize,
    /// Position frame on the editor timeline (allows moving clips and leaving empty gaps)
    pub timeline_start_frame: usize,
    pub gain: f32,
    pub label: String,
}

impl TimelineClip {
    pub fn frame_length(&self) -> usize {
        self.source_end_frame.saturating_sub(self.source_start_frame)
    }

    pub fn timeline_end_frame(&self) -> usize {
        self.timeline_start_frame + self.frame_length()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EditorWaveformPayload {
    pub sound_id: String,
    pub title: String,
    pub file_path: String,
    pub sample_rate: u32,
    pub total_frames: usize,
    pub duration_ms: f64,
    pub peaks_low: Vec<f32>,
    pub peaks_med: Vec<f32>,
    pub peaks_high: Vec<f32>,
    pub initial_clip: TimelineClip,
}

pub fn load_editor_waveform(db: &Database, sound_id: &str) -> AppResult<EditorWaveformPayload> {
    let sound = db.get_sound(sound_id)?;
    let path = Path::new(&sound.file_path);
    if !path.exists() {
        return Err(AppError::NotFound(if is_en() {
            format!("Original audio file not found at {}", sound.file_path)
        } else {
            format!("Arquivo de áudio original não encontrado em {}", sound.file_path)
        }));
    }

    let decoded = decode_audio_file(path, sound.sample_rate.max(44100))?;
    let total_frames = decoded.samples.len() / 2;

    let cached = db.get_waveform_cache(sound_id)?;
    let (peaks_low, peaks_med, peaks_high) = if let Some(c) = cached {
        if !c.peaks_high.is_empty() {
            (c.peaks_low, c.peaks_med, c.peaks_high)
        } else {
            build_and_save_peaks(db, sound_id, &decoded.samples)?
        }
    } else {
        build_and_save_peaks(db, sound_id, &decoded.samples)?
    };

    let initial_clip = TimelineClip {
        id: uuid::Uuid::new_v4().to_string(),
        source_start_frame: 0,
        source_end_frame: total_frames,
        timeline_start_frame: 0,
        gain: 1.0,
        label: sound.title.clone(),
    };

    Ok(EditorWaveformPayload {
        sound_id: sound.id,
        title: sound.title,
        file_path: sound.file_path,
        sample_rate: decoded.sample_rate,
        total_frames,
        duration_ms: decoded.duration_ms,
        peaks_low,
        peaks_med,
        peaks_high,
        initial_clip,
    })
}

fn build_and_save_peaks(
    db: &Database,
    sound_id: &str,
    stereo_samples: &[f32],
) -> AppResult<(Vec<f32>, Vec<f32>, Vec<f32>)> {
    let peaks_low = compute_waveform_peaks(stereo_samples, 128);
    let peaks_med = compute_waveform_peaks(stereo_samples, 1024);
    let peaks_high = compute_waveform_peaks(stereo_samples, 4096);

    let _ = db.save_waveform_cache(&WaveformCacheRecord {
        sound_id: sound_id.to_string(),
        peaks_low: peaks_low.clone(),
        peaks_med: peaks_med.clone(),
        peaks_high: peaks_high.clone(),
    });

    Ok((peaks_low, peaks_med, peaks_high))
}

/// Splits a clip at `playhead_timeline_frame` (Key 'S' behavior in Section 12)
pub fn split_clips_at_frame(
    clips: &[TimelineClip],
    playhead_timeline_frame: usize,
) -> Vec<TimelineClip> {
    let mut result = Vec::with_capacity(clips.len() + 1);

    for clip in clips {
        let start = clip.timeline_start_frame;
        let end = clip.timeline_end_frame();

        // Only split if playhead is strictly inside the clip with at least 64 frames on each side
        if playhead_timeline_frame > start + 64 && playhead_timeline_frame + 64 < end {
            let offset_in_clip = playhead_timeline_frame - start;
            let split_source_frame = clip.source_start_frame + offset_in_clip;

            let left_clip = TimelineClip {
                id: uuid::Uuid::new_v4().to_string(),
                source_start_frame: clip.source_start_frame,
                source_end_frame: split_source_frame,
                timeline_start_frame: start,
                gain: clip.gain,
                label: format!("{} (Pt. 1)", clip.label),
            };

            let right_clip = TimelineClip {
                id: uuid::Uuid::new_v4().to_string(),
                source_start_frame: split_source_frame,
                source_end_frame: clip.source_end_frame,
                timeline_start_frame: playhead_timeline_frame,
                gain: clip.gain,
                label: format!("{} (Pt. 2)", clip.label),
            };

            result.push(left_clip);
            result.push(right_clip);
        } else {
            result.push(clip.clone());
        }
    }

    result
}

/// Assembles non-destructive timeline clips into a sample-accurate stereo f32 buffer,
/// preserving timeline positions (including empty silent spaces between moved clips)
/// and applying micro-crossfades (32 frames) at clip boundaries to prevent click artifacts.
pub fn assemble_timeline_stereo(
    source_stereo: &[f32],
    clips: &[TimelineClip],
) -> Vec<f32> {
    if clips.is_empty() || source_stereo.is_empty() {
        return Vec::new();
    }

    let source_total_frames = source_stereo.len() / 2;
    let max_end_frame = clips
        .iter()
        .map(|c| c.timeline_end_frame())
        .max()
        .unwrap_or(0);

    if max_end_frame == 0 {
        return Vec::new();
    }

    let mut out_stereo = vec![0.0f32; max_end_frame * 2];

    for clip in clips {
        let len = clip.frame_length();
        if len == 0 {
            continue;
        }
        let fade_len = 32usize.min(len / 4);

        for i in 0..len {
            let src_frame = clip.source_start_frame + i;
            let dst_frame = clip.timeline_start_frame + i;
            if src_frame >= source_total_frames || dst_frame >= max_end_frame {
                break;
            }

            let mut env = clip.gain.clamp(0.0, 2.0);
            if fade_len > 0 {
                if i < fade_len {
                    env *= (i as f32) / (fade_len as f32);
                } else if i + fade_len >= len {
                    env *= ((len - 1 - i) as f32) / (fade_len as f32);
                }
            }

            out_stereo[dst_frame * 2] =
                (out_stereo[dst_frame * 2] + source_stereo[src_frame * 2] * env).clamp(-0.999, 0.999);
            out_stereo[dst_frame * 2 + 1] =
                (out_stereo[dst_frame * 2 + 1] + source_stereo[src_frame * 2 + 1] * env).clamp(-0.999, 0.999);
        }
    }

    out_stereo
}

pub fn export_edited_timeline(
    db: &Database,
    sound_id: &str,
    clips: &[TimelineClip],
    replace_original: bool,
    new_title: Option<String>,
) -> AppResult<SoundRecord> {
    if clips.is_empty() {
        return Err(AppError::Editor(
            tr(
                "A timeline está vazia. Mantenha ao menos um segmento para exportar.",
                "The timeline is empty. Keep at least one clip to export.",
            )
            .into(),
        ));
    }

    let original = db.get_sound(sound_id)?;
    let src_path = PathBuf::from(&original.file_path);
    if !src_path.exists() {
        return Err(AppError::NotFound(if is_en() {
            format!("Original file not found: {}", original.file_path)
        } else {
            format!("Arquivo original não encontrado: {}", original.file_path)
        }));
    }

    let sample_rate = original.sample_rate.max(44100);
    let decoded = decode_audio_file(&src_path, sample_rate)?;
    let assembled = assemble_timeline_stereo(&decoded.samples, clips);

    if assembled.is_empty() {
        return Err(AppError::Editor(
            tr(
                "Nenhum dado de áudio resultante após processar os segmentos.",
                "No audio data produced after processing the timeline clips.",
            )
            .into(),
        ));
    }

    let parent_dir = src_path
        .parent()
        .ok_or_else(|| AppError::Editor(tr("Pasta de destino inválida", "Invalid destination folder").into()))?;

    let target_path = if replace_original {
        // If original is already .wav, overwrite directly via temp file; otherwise write WAV or convert via ffmpeg
        if original.format.eq_ignore_ascii_case("wav") {
            src_path.clone()
        } else {
            // Try ffmpeg if available to preserve original format (e.g. mp3), otherwise write wav
            src_path.clone()
        }
    } else {
        let default_edited_title = format!(
            "{} ({})",
            original.title,
            tr("Editado", "Edited")
        );
        let base_title = new_title
            .as_deref()
            .unwrap_or(&default_edited_title)
            .to_string();
        let clean_name = sanitize_filename(&base_title);
        let dummy = parent_dir.join(format!("{}.wav", clean_name));
        resolve_non_conflicting_path(parent_dir, &dummy)
    };

    write_stereo_wav_or_transcode(&assembled, sample_rate, &target_path)?;

    // Invalidate old waveform cache and re-import updated sound record
    let updated_record = import_or_update_single_file(db, &target_path)?;
    let _ = build_and_save_peaks(db, &updated_record.id, &assembled);

    if let Some(custom_title) = new_title {
        if !replace_original && !custom_title.trim().is_empty() {
            return db.rename_sound(&updated_record.id, custom_title.trim(), None, None);
        }
    }

    Ok(updated_record)
}

fn write_stereo_wav_or_transcode(
    stereo_samples: &[f32],
    sample_rate: u32,
    target_path: &Path,
) -> AppResult<()> {
    let ext = target_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("wav")
        .to_lowercase();

    let temp_wav = target_path.with_extension("tmp_vortex_export.wav");
    {
        let spec = WavSpec {
            channels: 2,
            sample_rate,
            bits_per_sample: 16,
            sample_format: SampleFormat::Int,
        };
        let mut writer = WavWriter::create(&temp_wav, spec)
            .map_err(|e| AppError::Editor(format!("{}: {e}", tr("Falha ao criar arquivo WAV", "Failed to create WAV file"))))?;

        for &sample in stereo_samples {
            let pcm = (sample.clamp(-1.0, 1.0) * 32767.0) as i16;
            writer
                .write_sample(pcm)
                .map_err(|e| AppError::Editor(format!("{}: {e}", tr("Erro de escrita PCM", "PCM write error"))))?;
        }
        writer
            .finalize()
            .map_err(|e| AppError::Editor(format!("{}: {e}", tr("Erro ao finalizar WAV", "Failed to finalize WAV"))))?;
    }

    if ext == "wav" {
        std::fs::rename(&temp_wav, target_path)?;
        return Ok(());
    }

    // For non-WAV replacement (e.g., MP3/FLAC/OGG), use ffmpeg cleanly without shell concatenation
    let mut cmd = std::process::Command::new("ffmpeg");
    cmd.args([
        "-y",
        "-i",
        &temp_wav.to_string_lossy(),
        "-vn",
        &target_path.to_string_lossy(),
    ]);

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    match cmd.output() {
        Ok(out) if out.status.success() => {
            let _ = std::fs::remove_file(&temp_wav);
            Ok(())
        }
        _ => {
            // Fallback: keep high-quality WAV if ffmpeg cannot encode target extension
            std::fs::rename(&temp_wav, target_path)?;
            Ok(())
        }
    }
}

pub fn build_preview_buffer(
    file_path: &Path,
    timeline_sample_rate: u32,
    engine_sample_rate: u32,
    clips: &[TimelineClip],
    start_frame: usize,
) -> AppResult<Arc<Vec<f32>>> {
    // Decode at the exact timeline sample rate so clip frame indices align 100% accurately
    let decoded = decode_audio_file(file_path, timeline_sample_rate.max(44100))?;
    let assembled = assemble_timeline_stereo(&decoded.samples, clips);
    let total_frames = assembled.len() / 2;
    let clamped_start = if start_frame < total_frames {
        start_frame
    } else {
        0
    };
    let sliced = &assembled[(clamped_start * 2)..];
    let final_samples = if timeline_sample_rate != engine_sample_rate && !sliced.is_empty() {
        resample_stereo_linear(sliced, timeline_sample_rate, engine_sample_rate)
    } else {
        sliced.to_vec()
    };
    Ok(Arc::new(final_samples))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_split_clips_at_playhead_frame() {
        let initial = vec![TimelineClip {
            id: "c1".into(),
            source_start_frame: 0,
            source_end_frame: 48000,
            timeline_start_frame: 0,
            gain: 1.0,
            label: "Meme".into(),
        }];

        let after_split = split_clips_at_frame(&initial, 16000);
        assert_eq!(after_split.len(), 2);
        assert_eq!(after_split[0].source_start_frame, 0);
        assert_eq!(after_split[0].source_end_frame, 16000);
        assert_eq!(after_split[1].source_start_frame, 16000);
        assert_eq!(after_split[1].source_end_frame, 48000);
        assert_eq!(after_split[1].timeline_start_frame, 16000);
    }

    #[test]
    fn test_assemble_timeline_with_deleted_segment_and_moved_clip() {
        // 1000 stereo frames filled with 0.5
        let source = vec![0.5f32; 1000 * 2];
        let clips = vec![
            TimelineClip {
                id: "1".into(),
                source_start_frame: 0,
                source_end_frame: 300,
                timeline_start_frame: 0,
                gain: 1.0,
                label: "A".into(),
            },
            // Gap between 300..500 on timeline!
            TimelineClip {
                id: "2".into(),
                source_start_frame: 600,
                source_end_frame: 900,
                timeline_start_frame: 500,
                gain: 1.0,
                label: "B".into(),
            },
        ];

        let out = assemble_timeline_stereo(&source, &clips);
        assert_eq!(out.len() / 2, 800); // Ends at frame 500 + 300 = 800
        // Frame 400 is in the empty gap -> must be silent (0.0)
        assert_eq!(out[400 * 2], 0.0);
        // Frame 150 is inside Clip A -> must have signal (~0.5)
        assert!((out[150 * 2] - 0.5).abs() < 0.01);
    }
}
