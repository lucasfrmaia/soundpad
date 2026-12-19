use std::sync::Arc;
use serde::{Deserialize, Serialize};

use crate::audio::effects::{perceptual_volume_gain, wsola_time_stretch_stereo};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaybackVoiceStatus {
    pub voice_id: String,
    pub sound_id: String,
    pub is_paused: bool,
    pub progress_ms: f64,
    pub duration_ms: f64,
    pub volume_gain: f32,
    pub speed_ratio: f32,
}

pub struct ActiveVoice {
    pub voice_id: String,
    pub sound_id: String,
    /// Active playback stereo buffer (either identical to source when speed==1.0, or WSOLA-processed)
    pub processed_samples: Arc<Vec<f32>>,
    /// Smooth crossfade state when swapping buffers live (prevents clicks/pops on speed change)
    crossfade_old_samples: Option<Arc<Vec<f32>>>,
    crossfade_old_cursor: usize,
    crossfade_remaining: usize,
    crossfade_total: usize,
    pub sample_rate: u32,
    pub frame_cursor: usize,
    pub current_gain: f32,
    pub target_gain: f32,
    pub speed_ratio: f32,
    pub is_paused: bool,
    /// When true (e.g. Waveform Editor preview), audio plays ONLY on local headphones — NEVER on microphone/VB-CABLE/APO!
    pub monitor_only: bool,
    /// When Some(remaining_frames), applies a short 8ms fade-out before termination to prevent clicks
    pub fade_out_remaining: Option<usize>,
    pub fade_out_total: usize,
    pub finished: bool,
}

impl ActiveVoice {
    pub fn new(
        voice_id: String,
        sound_id: String,
        source_samples: Arc<Vec<f32>>,
        sample_rate: u32,
        volume_gain: f32,
        speed_ratio: f32,
    ) -> Self {
        let clamped_gain = volume_gain.clamp(0.0, 1.0);
        let clamped_speed = speed_ratio.clamp(0.10, 2.00);
        let initial_amp = perceptual_volume_gain(clamped_gain);

        let processed_samples = if (clamped_speed - 1.0).abs() < 0.005 {
            source_samples.clone()
        } else {
            Arc::new(wsola_time_stretch_stereo(
                &source_samples,
                sample_rate,
                clamped_speed,
            ))
        };

        let fade_frames = ((sample_rate as usize) * 8 / 1000).max(96);

        Self {
            voice_id,
            sound_id,
            processed_samples,
            crossfade_old_samples: None,
            crossfade_old_cursor: 0,
            crossfade_remaining: 0,
            crossfade_total: ((sample_rate as usize) * 16 / 1000).max(256),
            sample_rate,
            frame_cursor: 0,
            current_gain: initial_amp,
            target_gain: clamped_gain,
            speed_ratio: clamped_speed,
            is_paused: false,
            monitor_only: false,
            fade_out_remaining: None,
            fade_out_total: fade_frames,
            finished: false,
        }
    }

    pub fn set_gain(&mut self, new_gain: f32) {
        self.target_gain = new_gain.clamp(0.0, 1.0);
    }

    /// Updates WSOLA time-stretched buffer while preserving proportional playback position
    /// and applying a click-free 16ms crossfade from the old buffer to the new buffer.
    pub fn set_speed(&mut self, new_speed: f32, new_processed: Arc<Vec<f32>>) {
        let total_new = new_processed.len() / 2;
        if total_new == 0 {
            return;
        }
        let total_old = (self.processed_samples.len() / 2).max(1);
        let progress_ratio = (self.frame_cursor as f64) / (total_old as f64);

        // Save outgoing buffer for smooth crossfade so there is ZERO pop/click
        let old_samples = std::mem::replace(&mut self.processed_samples, new_processed);
        self.crossfade_old_samples = Some(old_samples);
        self.crossfade_old_cursor = self.frame_cursor;
        self.crossfade_remaining = self.crossfade_total;

        self.frame_cursor = ((progress_ratio * (total_new as f64)).round() as usize)
            .min(total_new.saturating_sub(1));
        self.speed_ratio = new_speed.clamp(0.10, 2.00);
    }

    pub fn begin_smooth_stop(&mut self) {
        if self.fade_out_remaining.is_none() {
            self.fade_out_remaining = Some(self.fade_out_total);
        }
    }

    pub fn total_frames(&self) -> usize {
        self.processed_samples.len() / 2
    }

    pub fn status(&self) -> PlaybackVoiceStatus {
        let total_frames = self.total_frames();
        let duration_ms = (total_frames as f64 / self.sample_rate as f64) * 1000.0;
        let progress_ms = (self.frame_cursor as f64 / self.sample_rate as f64) * 1000.0;
        PlaybackVoiceStatus {
            voice_id: self.voice_id.clone(),
            sound_id: self.sound_id.clone(),
            is_paused: self.is_paused,
            progress_ms: progress_ms.min(duration_ms),
            duration_ms,
            volume_gain: self.target_gain,
            speed_ratio: self.speed_ratio,
        }
    }

    /// Reads next stereo frame (left, right) with smooth gain ramping, speed-swap crossfade & click-free fade-out
    #[inline]
    pub fn next_stereo_frame(&mut self) -> Option<(f32, f32)> {
        if self.finished || self.is_paused {
            return None;
        }

        let total_frames = self.processed_samples.len() / 2;
        if self.frame_cursor >= total_frames {
            self.finished = true;
            return None;
        }

        // Smooth gain interpolation in perceptual amplitude domain to avoid zipper noise
        let target_amp = perceptual_volume_gain(self.target_gain);
        self.current_gain += (target_amp - self.current_gain) * 0.008;

        let mut env = self.current_gain;

        // Micro fade-in on first 96 frames
        if self.frame_cursor < 96 {
            env *= (self.frame_cursor as f32) / 96.0;
        }

        // Micro fade-out when stopping
        if let Some(rem) = self.fade_out_remaining {
            if rem == 0 {
                self.finished = true;
                return None;
            }
            env *= (rem as f32) / (self.fade_out_total as f32);
            self.fade_out_remaining = Some(rem - 1);
        }

        let idx = self.frame_cursor * 2;
        if idx + 1 >= self.processed_samples.len() {
            self.finished = true;
            return None;
        }
        let mut raw_l = self.processed_samples[idx];
        let mut raw_r = self.processed_samples[idx + 1];

        // Smoothly crossfade from previous speed buffer if a speed change just happened
        if self.crossfade_remaining > 0 {
            if let Some(ref old_buf) = self.crossfade_old_samples {
                let old_idx = self.crossfade_old_cursor * 2;
                if old_idx + 1 < old_buf.len() {
                    let old_weight =
                        (self.crossfade_remaining as f32) / (self.crossfade_total.max(1) as f32);
                    let new_weight = 1.0 - old_weight;
                    raw_l = old_buf[old_idx] * old_weight + raw_l * new_weight;
                    raw_r = old_buf[old_idx + 1] * old_weight + raw_r * new_weight;
                    self.crossfade_old_cursor += 1;
                }
            }
            self.crossfade_remaining -= 1;
            if self.crossfade_remaining == 0 {
                self.crossfade_old_samples = None;
            }
        }

        let left = raw_l * env;
        let right = raw_r * env;
        self.frame_cursor += 1;

        if self.frame_cursor >= total_frames {
            self.finished = true;
        }

        Some((left, right))
    }
}
