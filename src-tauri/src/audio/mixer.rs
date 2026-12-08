use std::sync::Arc;
use crate::audio::effects::apply_clipping_protection;
use crate::audio::playback::{ActiveVoice, PlaybackVoiceStatus};
use crate::settings::ClippingPolicy;

pub struct AudioMixer {
    voices: Vec<ActiveVoice>,
    retired_voices: Vec<ActiveVoice>,
    pub master_volume: f32,
    pub allow_concurrent: bool,
    pub max_voices: usize,
    pub clipping_policy: ClippingPolicy,
    finished_sound_ids: Vec<String>,
}

impl AudioMixer {
    pub fn new() -> Self {
        Self {
            voices: Vec::with_capacity(16),
            retired_voices: Vec::with_capacity(16),
            master_volume: 1.0,
            allow_concurrent: false,
            max_voices: 8,
            clipping_policy: ClippingPolicy::SoftLimiter,
            finished_sound_ids: Vec::new(),
        }
    }

    pub fn add_voice(&mut self, voice: ActiveVoice) {
        if !self.allow_concurrent {
            // Smoothly fade out any currently playing voices (prevents clicks when switching sounds)
            for v in &mut self.voices {
                v.begin_smooth_stop();
            }
        } else {
            // If same sound is already playing, replace that specific sound's voice or enforce max_voices
            let active_count = self
                .voices
                .iter()
                .filter(|v| !v.finished && v.fade_out_remaining.is_none())
                .count();
            if active_count >= self.max_voices {
                if let Some(oldest) = self
                    .voices
                    .iter_mut()
                    .find(|v| !v.finished && v.fade_out_remaining.is_none())
                {
                    oldest.begin_smooth_stop();
                }
            }
        }
        self.voices.push(voice);
    }

    pub fn toggle_pause_sound(&mut self, sound_id: &str) -> Option<bool> {
        let mut new_state = None;
        for v in &mut self.voices {
            if v.sound_id == sound_id && !v.finished && v.fade_out_remaining.is_none() {
                v.is_paused = !v.is_paused;
                new_state = Some(v.is_paused);
            }
        }
        new_state
    }

    pub fn stop_sound(&mut self, sound_id: &str) {
        for v in &mut self.voices {
            if v.sound_id == sound_id && !v.finished {
                v.begin_smooth_stop();
            }
        }
    }

    pub fn stop_all(&mut self) {
        for v in &mut self.voices {
            if !v.finished {
                v.begin_smooth_stop();
            }
        }
    }

    pub fn is_sound_playing(&self, sound_id: &str) -> bool {
        self.voices
            .iter()
            .any(|v| v.sound_id == sound_id && !v.finished && v.fade_out_remaining.is_none())
    }

    pub fn update_sound_gain(&mut self, sound_id: &str, gain: f32) {
        for v in &mut self.voices {
            if v.sound_id == sound_id && !v.finished {
                v.set_gain(gain);
            }
        }
    }

    pub fn update_sound_speed(
        &mut self,
        sound_id: &str,
        speed: f32,
        new_processed: Arc<Vec<f32>>,
    ) {
        for v in &mut self.voices {
            if v.sound_id == sound_id && !v.finished {
                v.set_speed(speed, new_processed.clone());
            }
        }
    }

    pub fn active_statuses(&self) -> Vec<PlaybackVoiceStatus> {
        self.voices
            .iter()
            .filter(|v| !v.finished && v.fade_out_remaining.is_none())
            .map(|v| v.status())
            .collect()
    }

    pub fn take_finished_sounds(&mut self) -> Vec<String> {
        std::mem::take(&mut self.finished_sound_ids)
    }

    /// Moves finished ActiveVoices out so large Vec<f32> buffers are deallocated OFF the audio callback thread.
    pub fn take_retired_voices(&mut self) -> Vec<ActiveVoice> {
        std::mem::take(&mut self.retired_voices)
    }

    pub fn has_any_voices(&self) -> bool {
        !self.voices.is_empty()
    }

    /// Renders `frames` stereo frames into `out_stereo` (length = frames * 2)
    pub fn render_stereo_block(&mut self, out_stereo: &mut [f32]) {
        out_stereo.fill(0.0);

        let active_count = self
            .voices
            .iter()
            .filter(|v| !v.finished && !v.is_paused)
            .count();

        if active_count == 0 {
            self.cleanup_finished();
            return;
        }

        let frames = out_stereo.len() / 2;
        for f in 0..frames {
            let mut sum_l = 0.0f32;
            let mut sum_r = 0.0f32;

            for voice in &mut self.voices {
                if let Some((l, r)) = voice.next_stereo_frame() {
                    sum_l += l;
                    sum_r += r;
                }
            }

            let master_l = sum_l * self.master_volume;
            let master_r = sum_r * self.master_volume;

            out_stereo[f * 2] =
                apply_clipping_protection(master_l, active_count, &self.clipping_policy);
            out_stereo[f * 2 + 1] =
                apply_clipping_protection(master_r, active_count, &self.clipping_policy);
        }

        self.cleanup_finished();
    }

    fn cleanup_finished(&mut self) {
        let mut i = 0;
        while i < self.voices.len() {
            if self.voices[i].finished {
                let removed = self.voices.remove(i);
                // Only record as finished if no other active voice for the same sound_id remains
                let still_playing = self
                    .voices
                    .iter()
                    .any(|v| v.sound_id == removed.sound_id && !v.finished);
                if !still_playing && self.finished_sound_ids.len() < 128 {
                    self.finished_sound_ids.push(removed.sound_id.clone());
                }
                if self.retired_voices.len() < 32 {
                    self.retired_voices.push(removed);
                }
            } else {
                i += 1;
            }
        }
    }
}
