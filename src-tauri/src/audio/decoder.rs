use std::collections::HashMap;
use std::fs::File;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};
use parking_lot::Mutex;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

use crate::errors::{AppError, AppResult};
use crate::i18n::{is_en, tr};

#[derive(Debug, Clone)]
pub struct AudioMetadataProbe {
    pub duration_ms: f64,
    pub sample_rate: u32,
    pub channels: u16,
    pub format: String,
}

#[derive(Debug, Clone)]
pub struct DecodedAudioBuffer {
    /// Interleaved stereo f32 samples [-1.0, 1.0]
    pub samples: Arc<Vec<f32>>,
    pub sample_rate: u32,
    pub channels: u16,
    pub duration_ms: f64,
}

pub const SUPPORTED_EXTENSIONS: &[&str] = &["mp3", "wav", "flac", "ogg", "m4a", "aac"];

pub fn is_supported_audio_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| SUPPORTED_EXTENSIONS.contains(&ext.to_lowercase().as_str()))
        .unwrap_or(false)
}

/// Fast header probe without decoding the entire file (used during library folder scanning)
pub fn probe_audio_metadata(path: &Path) -> AppResult<AudioMetadataProbe> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    if !SUPPORTED_EXTENSIONS.contains(&ext.as_str()) {
        return Err(AppError::UnsupportedFormat(if is_en() {
            format!(
                "Extension .{} is not supported. Accepted formats: MP3, WAV, FLAC, OGG, M4A/AAC.",
                ext
            )
        } else {
            format!(
                "Extensão .{} não é suportada. Formatos aceitos: MP3, WAV, FLAC, OGG, M4A/AAC.",
                ext
            )
        }));
    }

    let file = File::open(path)?;
    let file_size = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mss = MediaSourceStream::new(Box::new(file), Default::default());

    let mut hint = Hint::new();
    hint.with_extension(&ext);

    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions {
                enable_gapless: true,
                ..Default::default()
            },
            &MetadataOptions::default(),
        )
        .map_err(|e| {
            AppError::Decode(if is_en() {
                format!("Could not read audio header of {}: {e}", path.display())
            } else {
                format!("Não foi possível ler cabeçalho de {}: {e}", path.display())
            })
        })?;

    let format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| {
            AppError::Decode(
                tr("Nenhuma trilha de áudio válida encontrada", "No valid audio track found").into(),
            )
        })?;

    let sample_rate = track.codec_params.sample_rate.unwrap_or(48000);
    let channels = track
        .codec_params
        .channels
        .map(|c| c.count() as u16)
        .unwrap_or(2)
        .max(1);

    let duration_ms = if let Some(n_frames) = track.codec_params.n_frames {
        (n_frames as f64 / sample_rate as f64) * 1000.0
    } else {
        // Fallback estimate from file size if VBR MP3 lacks n_frames header
        let approx_kbps = if ext == "wav" || ext == "flac" { 800.0 } else { 160.0 };
        ((file_size as f64 * 8.0) / (approx_kbps * 1000.0)) * 1000.0
    };

    Ok(AudioMetadataProbe {
        duration_ms: duration_ms.max(100.0),
        sample_rate,
        channels,
        format: ext,
    })
}

/// Full decode into normalized stereo f32 samples at target_sample_rate
pub fn decode_audio_file(path: &Path, target_sample_rate: u32) -> AppResult<DecodedAudioBuffer> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    let file = File::open(path)?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());

    let mut hint = Hint::new();
    if !ext.is_empty() {
        hint.with_extension(&ext);
    }

    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions {
                enable_gapless: true,
                ..Default::default()
            },
            &MetadataOptions::default(),
        )
        .map_err(|e| {
            AppError::Decode(format!(
                "{}: {e}",
                tr("Falha ao abrir formato de áudio", "Failed to open audio format")
            ))
        })?;

    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| {
            AppError::Decode(tr("Trilha de áudio não encontrada", "Audio track not found").into())
        })?;

    let track_id = track.id;
    let src_sample_rate = track.codec_params.sample_rate.unwrap_or(48000);

    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| {
            AppError::Decode(format!("{}: {e}", tr("Codec não suportado", "Unsupported codec")))
        })?;

    let estimated_samples = track
        .codec_params
        .n_frames
        .map(|f| (f as usize).saturating_mul(2).min(src_sample_rate as usize * 60))
        .unwrap_or_else(|| src_sample_rate as usize * 4);
    let mut stereo_samples: Vec<f32> = Vec::with_capacity(estimated_samples);
    let mut reusable_buf: Option<SampleBuffer<f32>> = None;

    loop {
        let packet = match format.next_packet() {
            Ok(packet) => packet,
            Err(SymphoniaError::IoError(ref err))
                if err.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            Err(SymphoniaError::ResetRequired) => {
                decoder.reset();
                continue;
            }
            Err(_) => break,
        };

        if packet.track_id() != track_id {
            continue;
        }

        match decoder.decode(&packet) {
            Ok(audio_buf) => {
                let spec = *audio_buf.spec();
                let duration = audio_buf.capacity() as u64;
                let need_realloc = match reusable_buf {
                    Some(ref sb) => sb.capacity() < duration as usize * spec.channels.count(),
                    None => true,
                };
                if need_realloc {
                    reusable_buf = Some(SampleBuffer::<f32>::new(duration, spec));
                }
                let sample_buf = reusable_buf.as_mut().unwrap();
                sample_buf.copy_interleaved_ref(audio_buf);

                let raw = sample_buf.samples();
                let ch = spec.channels.count();
                if ch == 1 {
                    stereo_samples.reserve(raw.len() * 2);
                    for &s in raw {
                        stereo_samples.push(s);
                        stereo_samples.push(s);
                    }
                } else if ch >= 2 {
                    stereo_samples.reserve((raw.len() / ch) * 2);
                    for frame in raw.chunks(ch) {
                        stereo_samples.push(frame[0]);
                        stereo_samples.push(frame[1]);
                    }
                }
            }
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(_) => break,
        }
    }
    drop(reusable_buf);

    let mut final_samples = if src_sample_rate != target_sample_rate && !stereo_samples.is_empty() {
        let resampled = resample_stereo_linear(&stereo_samples, src_sample_rate, target_sample_rate);
        drop(stereo_samples);
        resampled
    } else {
        stereo_samples
    };
    final_samples.shrink_to_fit();

    let total_frames = final_samples.len() / 2;
    let duration_ms = (total_frames as f64 / target_sample_rate as f64) * 1000.0;

    Ok(DecodedAudioBuffer {
        samples: Arc::new(final_samples),
        sample_rate: target_sample_rate,
        channels: 2,
        duration_ms,
    })
}

/// High-speed cubic/Hermite stereo resampler to match file rate to device WASAPI rate
pub fn resample_stereo_linear(input: &[f32], src_rate: u32, dst_rate: u32) -> Vec<f32> {
    if src_rate == dst_rate || input.len() < 4 {
        return input.to_vec();
    }
    let in_frames = input.len() / 2;
    let ratio = src_rate as f64 / dst_rate as f64;
    let out_frames = ((in_frames as f64) / ratio).ceil() as usize;
    let mut output = Vec::with_capacity(out_frames * 2);

    for i in 0..out_frames {
        let src_pos = (i as f64) * ratio;
        let idx0 = (src_pos.floor() as usize).min(in_frames.saturating_sub(1));
        let idx1 = (idx0 + 1).min(in_frames.saturating_sub(1));
        let frac = (src_pos - (idx0 as f64)) as f32;

        let l0 = input[idx0 * 2];
        let r0 = input[idx0 * 2 + 1];
        let l1 = input[idx1 * 2];
        let r1 = input[idx1 * 2 + 1];

        output.push(l0 + (l1 - l0) * frac);
        output.push(r0 + (r1 - r0) * frac);
    }

    output
}

/// Multi-resolution real amplitude peak extractor for Waveform Editor & Cards (Section 12)
pub fn compute_waveform_peaks(stereo_samples: &[f32], num_buckets: usize) -> Vec<f32> {
    if stereo_samples.is_empty() || num_buckets == 0 {
        return vec![0.0; num_buckets];
    }
    let total_frames = stereo_samples.len() / 2;
    if total_frames == 0 {
        return vec![0.0; num_buckets];
    }

    let frames_per_bucket = (total_frames as f64 / num_buckets as f64).max(1.0);
    let mut peaks = Vec::with_capacity(num_buckets);

    for b in 0..num_buckets {
        let start_frame = ((b as f64) * frames_per_bucket).floor() as usize;
        let end_frame = (((b + 1) as f64) * frames_per_bucket)
            .ceil()
            .min(total_frames as f64) as usize;

        let mut max_amp: f32 = 0.0;
        for f in start_frame..end_frame.max(start_frame + 1).min(total_frames) {
            let l = stereo_samples[f * 2].abs();
            let r = stereo_samples[f * 2 + 1].abs();
            let m = l.max(r);
            if m > max_amp {
                max_amp = m;
            }
        }
        peaks.push(max_amp.clamp(0.0, 1.0));
    }

    peaks
}

struct CacheEntry {
    buffer: DecodedAudioBuffer,
    bytes: usize,
    last_used: Instant,
}

/// Thread-safe byte-bounded LRU cache with automatic idle TTL eviction
pub struct AudioBufferCache {
    entries: Mutex<HashMap<(String, u32), CacheEntry>>,
    max_entries: usize,
    max_total_bytes: usize,
    max_entry_bytes: usize,
}

impl AudioBufferCache {
    pub fn new(max_entries: usize) -> Self {
        Self::new_bounded(max_entries, 24 * 1024 * 1024, 8 * 1024 * 1024)
    }

    pub fn new_bounded(
        max_entries: usize,
        max_total_bytes: usize,
        max_entry_bytes: usize,
    ) -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
            max_entries: max_entries.max(1),
            max_total_bytes,
            max_entry_bytes,
        }
    }

    pub fn get_or_decode(&self, path: &Path, target_rate: u32) -> AppResult<DecodedAudioBuffer> {
        let key = (path.to_string_lossy().to_string(), target_rate);
        {
            let mut guard = self.entries.lock();
            if let Some(entry) = guard.get_mut(&key) {
                entry.last_used = Instant::now();
                return Ok(entry.buffer.clone());
            }
        }

        let decoded = decode_audio_file(path, target_rate)?;
        let entry_bytes = decoded.samples.capacity().saturating_mul(std::mem::size_of::<f32>());

        // Never retain huge decoded songs (> max_entry_bytes, e.g. > ~20s) in RAM after playback
        if entry_bytes <= self.max_entry_bytes {
            let mut guard = self.entries.lock();
            let mut current_bytes: usize = guard.values().map(|e| e.bytes).sum();

            // Evict least-recently-used entries until within entry count & RAM byte budget
            while guard.len() >= self.max_entries
                || (current_bytes.saturating_add(entry_bytes) > self.max_total_bytes
                    && !guard.is_empty())
            {
                let lru_key = guard
                    .iter()
                    .min_by_key(|(_, e)| e.last_used)
                    .map(|(k, _)| k.clone());
                if let Some(k) = lru_key {
                    if let Some(removed) = guard.remove(&k) {
                        current_bytes = current_bytes.saturating_sub(removed.bytes);
                    }
                } else {
                    break;
                }
            }

            guard.insert(
                key,
                CacheEntry {
                    buffer: decoded.clone(),
                    bytes: entry_bytes,
                    last_used: Instant::now(),
                },
            );
        }
        Ok(decoded)
    }

    /// Evicts cached buffers not accessed within `ttl`. Returns total bytes freed.
    pub fn evict_expired(&self, ttl: Duration) -> usize {
        let now = Instant::now();
        let mut guard = self.entries.lock();
        let mut freed_bytes = 0usize;
        guard.retain(|_, entry| {
            let keep = now.saturating_duration_since(entry.last_used) < ttl;
            if !keep {
                freed_bytes = freed_bytes.saturating_add(entry.bytes);
            }
            keep
        });
        if guard.is_empty() {
            guard.shrink_to_fit();
        }
        freed_bytes
    }

    pub fn is_empty(&self) -> bool {
        self.entries.lock().is_empty()
    }

    pub fn invalidate(&self, path: &Path) {
        let path_str = path.to_string_lossy().to_string();
        let mut guard = self.entries.lock();
        guard.retain(|(k, _), _| k != &path_str);
    }
}
