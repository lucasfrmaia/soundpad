use std::sync::Arc;
use serde::{Deserialize, Serialize};

use crate::audio::effects::wsola_time_stretch_stereo;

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
    /// Original decoded stereo buffer (at device sample rate)
    pub source_samples: Arc<Vec<f32>>,
    /// Active playback stereo buffer (either identical to source_samples when speed==1.0, or WSOLA-processed)
    pub processed_samples: Arc<Vec<f32>>,
    pub sample_rate: u32,
    pub frame_cursor: usize,
    pub current_gain: f32,
    pub target_gain: f32,
    pub speed_ratio: f32,
    pub is_paused: bool,
    /// When Some(remaining_frames), applies a short 5ms fade-out before termination to prevent clicks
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
        let clamped_gain = volume_gain.clamp(0.0, 2.0);
        let clamped_speed = speed_ratio.clamp(0.50, 2.00);

        let processed_samples = if (clamped_speed - 1.0).abs() < 0.005 {
            source_samples.clone()
        } else {
            Arc::new(wsola_time_stretch_stereo(
                &source_samples,
                sample_rate,
                clamped_speed,
            ))
        };

        let fade_frames = ((sample_rate as usize) * 5 / 1000).max(64);

        Self {
            voice_id,
            sound_id,
            source_samples,
            processed_samples,
            sample_rate,
            frame_cursor: 0,
            current_gain: clamped_gain,
            target_gain: clamped_gain,
            speed_ratio: clamped_speed,
            is_paused: false,
            fade_out_remaining: None,
            fade_out_total: fade_frames,
            finished: false,
        }
    }

    pub fn set_gain(&mut self, new_gain: f32) {
        self.target_gain = new_gain.clamp(0.0, 2.0);
    }

    /// Updates WSOLA time-stretched buffer while preserving proportional playback position
    pub fn set_speed(&mut self, new_speed: f32, new_processed: Arc<Vec<f32>>) {
        let total_old = (self.processed_samples.len() / 2).max(1);
        let progress_ratio = (self.frame_cursor as f64) / (total_old as f64);
        let total_new = new_processed.len() / 2;
        self.processed_samples = new_processed;
        self.frame_cursor = ((progress_ratio * (total_new as f64)).round() as usize)
            .min(total_new.saturating_sub(1));
        self.speed_ratio = new_speed.clamp(0.50, 2.00);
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

    /// Reads next stereo frame (left, right) with smooth gain ramping & click-free fade-out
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

        // Smooth gain interpolation to avoid zipper noise when moving slider
        self.current_gain += (self.target_gain - self.current_gain) * 0.015;

        let mut env = self.current_gain;

        // Micro fade-in on first 64 frames
        if self.frame_cursor < 64 {
            env *= (self.frame_cursor as f32) / 64.0;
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
        let left = self.processed_samples[idx] * env;
        let right = self.processed_samples[idx + 1] * env;
        self.frame_cursor += 1;

        if self.frame_cursor >= total_frames {
            self.finished = true;
        }

        Some((left, right))
    }
}
