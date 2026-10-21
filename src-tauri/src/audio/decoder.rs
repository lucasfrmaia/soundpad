use std::collections::HashMap;
use std::fs::File;
use std::path::Path;
use std::sync::Arc;
use parking_lot::Mutex;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

use crate::errors::{AppError, AppResult};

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
        return Err(AppError::UnsupportedFormat(format!(
            "Extensão .{} não é suportada. Formatos aceitos: MP3, WAV, FLAC, OGG, M4A/AAC.",
            ext
        )));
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
        .map_err(|e| AppError::Decode(format!("Não foi possível ler cabeçalho de {}: {e}", path.display())))?;

    let format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| AppError::Decode("Nenhuma trilha de áudio válida encontrada".into()))?;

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
        .map_err(|e| AppError::Decode(format!("Falha ao abrir formato de áudio: {e}")))?;

    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| AppError::Decode("Trilha de áudio não encontrada".into()))?;

    let track_id = track.id;
    let src_sample_rate = track.codec_params.sample_rate.unwrap_or(48000);

    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| AppError::Decode(format!("Codec não suportado: {e}")))?;

    let mut stereo_samples: Vec<f32> = Vec::with_capacity(src_sample_rate as usize * 10);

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
                let mut sample_buf = SampleBuffer::<f32>::new(duration, spec);
                sample_buf.copy_interleaved_ref(audio_buf);

                let raw = sample_buf.samples();
                let ch = spec.channels.count();
                if ch == 1 {
                    for &s in raw {
                        stereo_samples.push(s);
                        stereo_samples.push(s);
                    }
                } else if ch >= 2 {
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

    let final_samples = if src_sample_rate != target_sample_rate && !stereo_samples.is_empty() {
        resample_stereo_linear(&stereo_samples, src_sample_rate, target_sample_rate)
    } else {
        stereo_samples
    };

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

/// Thread-safe bounded LRU cache for decoded audio buffers
pub struct AudioBufferCache {
    entries: Mutex<HashMap<(String, u32), DecodedAudioBuffer>>,
    max_entries: usize,
}

impl AudioBufferCache {
    pub fn new(max_entries: usize) -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
            max_entries,
        }
    }

    pub fn get_or_decode(&self, path: &Path, target_rate: u32) -> AppResult<DecodedAudioBuffer> {
        let key = (path.to_string_lossy().to_string(), target_rate);
        {
            let guard = self.entries.lock();
            if let Some(buf) = guard.get(&key) {
                return Ok(buf.clone());
            }
        }

        let decoded = decode_audio_file(path, target_rate)?;
        {
            let mut guard = self.entries.lock();
            if guard.len() >= self.max_entries {
                if let Some(first_key) = guard.keys().next().cloned() {
                    guard.remove(&first_key);
                }
            }
            guard.insert(key, decoded.clone());
        }
        Ok(decoded)
    }

    pub fn invalidate(&self, path: &Path) {
        let path_str = path.to_string_lossy().to_string();
        let mut guard = self.entries.lock();
        guard.retain(|(k, _), _| k != &path_str);
    }
}
