use std::sync::Arc;
use crate::audio::effects::{
    apply_clipping_protection, monitor_relative_gain, perceptual_volume_gain, SOUNDPAD_MIC_HEADROOM,
};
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

    /// Renders `frames` stereo frames into `mic_out` (normal Soundpad audio only)
    /// and `monitor_out` (normal Soundpad audio scaled by `soundpad_monitor_gain` + monitor-only previews at 100%).
    /// Monitor-only voices (like Waveform Editor preview) NEVER leak into `mic_out`.
    pub fn render_dual_stereo_block(
        &mut self,
        mic_out: &mut [f32],
        monitor_out: &mut [f32],
        soundpad_monitor_gain: f32,
    ) {
        mic_out.fill(0.0);
        monitor_out.fill(0.0);

        let active_mic_count = self
            .voices
            .iter()
            .filter(|v| !v.finished && !v.is_paused && !v.monitor_only)
            .count();
        let active_mon_only_count = self
            .voices
            .iter()
            .filter(|v| !v.finished && !v.is_paused && v.monitor_only)
            .count();

        if active_mic_count == 0 && active_mon_only_count == 0 {
            self.cleanup_finished();
            return;
        }

        let frames = (mic_out.len() / 2).min(monitor_out.len() / 2);
        let master_amp = perceptual_volume_gain(self.master_volume);
        let mon_amp = monitor_relative_gain(soundpad_monitor_gain);
        let total_mon_voices = (if mon_amp > 0.0001 { active_mic_count } else { 0 })
            + active_mon_only_count;
        let needs_mon_protection = active_mon_only_count > 0 || mon_amp > 1.0001;

        for f in 0..frames {
            let mut mic_l = 0.0f32;
            let mut mic_r = 0.0f32;
            let mut prev_l = 0.0f32;
            let mut prev_r = 0.0f32;

            for voice in &mut self.voices {
                if let Some((l, r)) = voice.next_stereo_frame() {
                    if voice.monitor_only {
                        prev_l += l;
                        prev_r += r;
                    } else {
                        mic_l += l;
                        mic_r += r;
                    }
                }
            }

            if active_mic_count > 0 {
                let master_l = mic_l * master_amp;
                let master_r = mic_r * master_amp;
                let protected_l =
                    apply_clipping_protection(master_l, active_mic_count, &self.clipping_policy);
                let protected_r =
                    apply_clipping_protection(master_r, active_mic_count, &self.clipping_policy);
                mic_out[f * 2] = protected_l * SOUNDPAD_MIC_HEADROOM;
                mic_out[f * 2 + 1] = protected_r * SOUNDPAD_MIC_HEADROOM;

                if mon_amp > 0.0001 {
                    prev_l += protected_l * mon_amp;
                    prev_r += protected_r * mon_amp;
                }
            }

            if total_mon_voices > 0 {
                if needs_mon_protection {
                    monitor_out[f * 2] = apply_clipping_protection(
                        prev_l,
                        total_mon_voices.max(1),
                        &self.clipping_policy,
                    );
                    monitor_out[f * 2 + 1] = apply_clipping_protection(
                        prev_r,
                        total_mon_voices.max(1),
                        &self.clipping_policy,
                    );
                } else {
                    monitor_out[f * 2] = prev_l;
                    monitor_out[f * 2 + 1] = prev_r;
                }
            }
        }

        self.cleanup_finished();
    }

    /// Renders `frames` stereo frames into `out_stereo` (length = frames * 2)
    #[allow(dead_code)]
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
        let master_amp = perceptual_volume_gain(self.master_volume);
        for f in 0..frames {
            let mut sum_l = 0.0f32;
            let mut sum_r = 0.0f32;

            for voice in &mut self.voices {
                if let Some((l, r)) = voice.next_stereo_frame() {
                    sum_l += l;
                    sum_r += r;
                }
            }

            let master_l = sum_l * master_amp;
            let master_r = sum_r * master_amp;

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
