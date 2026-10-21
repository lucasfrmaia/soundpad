use std::collections::VecDeque;
use std::path::Path;
use std::sync::Arc;
use std::thread;
use crossbeam_channel::{unbounded, Sender};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use crate::audio::decoder::AudioBufferCache;
use crate::audio::effects::wsola_time_stretch_stereo;
use crate::audio::mixer::AudioMixer;
use crate::audio::output::{build_monitor_stream, build_primary_stream, find_output_device_by_name};
use crate::audio::playback::{ActiveVoice, PlaybackVoiceStatus};
use crate::errors::AppResult;
use crate::settings::AppSettings;

pub enum OutputThreadCommand {
    Reconfigure {
        primary_device: Option<String>,
        monitor_device: Option<String>,
        enable_monitoring: bool,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EngineSnapshot {
    pub active_voices: Vec<PlaybackVoiceStatus>,
    pub finished_sound_ids: Vec<String>,
    pub active_output_device: String,
    pub sample_rate: u32,
}

pub struct AudioEngine {
    mixer: Arc<Mutex<AudioMixer>>,
    cache: Arc<AudioBufferCache>,
    cmd_tx: Sender<OutputThreadCommand>,
    sample_rate: Arc<Mutex<u32>>,
    active_device_label: Arc<Mutex<String>>,
}

impl AudioEngine {
    pub fn new(initial_settings: &AppSettings) -> Self {
        let mixer = Arc::new(Mutex::new(AudioMixer::new()));
        {
            let mut m = mixer.lock();
            m.master_volume = initial_settings.master_volume.clamp(0.0, 2.0);
            m.allow_concurrent = initial_settings.allow_concurrent_playback;
            m.max_voices = initial_settings.max_concurrent_voices;
            m.clipping_policy = initial_settings.clipping_policy.clone();
        }

        let cache = Arc::new(AudioBufferCache::new(64));
        let sample_rate = Arc::new(Mutex::new(48000u32));
        let active_device_label = Arc::new(Mutex::new("Dispositivo Padrão".to_string()));
        let (cmd_tx, cmd_rx) = unbounded::<OutputThreadCommand>();

        let mixer_thread = mixer.clone();
        let sr_thread = sample_rate.clone();
        let label_thread = active_device_label.clone();

        let init_primary = initial_settings.output_device_name.clone();
        let init_monitor = initial_settings.monitor_device_name.clone();
        let init_mon_enabled = initial_settings.enable_local_monitoring;

        thread::Builder::new()
            .name("vortex-audio-hardware".into())
            .spawn(move || {
                let monitor_queue = Arc::new(Mutex::new(VecDeque::<f32>::with_capacity(96000)));
                let mut _primary_stream = None;
                let mut _monitor_stream = None;

                let mut configure_streams =
                    |prim_name: Option<String>, mon_name: Option<String>, mon_enabled: bool| {
                        _primary_stream = None;
                        _monitor_stream = None;

                        if let Ok((prim_dev, resolved_name)) =
                            find_output_device_by_name(prim_name.as_deref())
                        {
                            let mon_q = if mon_enabled {
                                Some(monitor_queue.clone())
                            } else {
                                None
                            };
                            if let Ok((stream, sr)) =
                                build_primary_stream(&prim_dev, mixer_thread.clone(), mon_q)
                            {
                                *sr_thread.lock() = sr;
                                *label_thread.lock() = resolved_name.clone();
                                _primary_stream = Some(stream);

                                if mon_enabled {
                                    if let Ok((mon_dev, mon_resolved)) =
                                        find_output_device_by_name(mon_name.as_deref())
                                    {
                                        // Avoid feedback loop if monitor and primary are identical
                                        if mon_resolved != resolved_name {
                                            if let Ok(m_stream) =
                                                build_monitor_stream(&mon_dev, monitor_queue.clone())
                                            {
                                                _monitor_stream = Some(m_stream);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    };

                configure_streams(init_primary, init_monitor, init_mon_enabled);

                while let Ok(cmd) = cmd_rx.recv() {
                    match cmd {
                        OutputThreadCommand::Reconfigure {
                            primary_device,
                            monitor_device,
                            enable_monitoring,
                        } => {
                            configure_streams(primary_device, monitor_device, enable_monitoring);
                        }
                    }
                }
            })
            .ok();

        Self {
            mixer,
            cache,
            cmd_tx,
            sample_rate,
            active_device_label,
        }
    }

    pub fn play_sound(
        &self,
        sound_id: &str,
        file_path: &Path,
        volume_gain: f32,
        speed_ratio: f32,
    ) -> AppResult<PlaybackVoiceStatus> {
        let target_sr = *self.sample_rate.lock();
        let decoded = self.cache.get_or_decode(file_path, target_sr)?;
        let voice_id = uuid::Uuid::new_v4().to_string();

        let voice = ActiveVoice::new(
            voice_id,
            sound_id.to_string(),
            decoded.samples,
            target_sr,
            volume_gain,
            speed_ratio,
        );
        let status = voice.status();
        self.mixer.lock().add_voice(voice);
        Ok(status)
    }

    pub fn play_raw_samples(
        &self,
        sound_id: &str,
        stereo_samples: Arc<Vec<f32>>,
        sample_rate: u32,
        volume_gain: f32,
        speed_ratio: f32,
    ) -> PlaybackVoiceStatus {
        let voice_id = uuid::Uuid::new_v4().to_string();
        let voice = ActiveVoice::new(
            voice_id,
            sound_id.to_string(),
            stereo_samples,
            sample_rate,
            volume_gain,
            speed_ratio,
        );
        let status = voice.status();
        self.mixer.lock().add_voice(voice);
        status
    }

    pub fn toggle_pause(&self, sound_id: &str) -> Option<bool> {
        self.mixer.lock().toggle_pause_sound(sound_id)
    }

    pub fn stop_sound(&self, sound_id: &str) {
        self.mixer.lock().stop_sound(sound_id);
    }

    pub fn stop_all(&self) {
        self.mixer.lock().stop_all();
    }

    pub fn set_live_gain(&self, sound_id: &str, gain: f32) {
        self.mixer.lock().update_sound_gain(sound_id, gain);
    }

    pub fn set_live_speed(&self, sound_id: &str, file_path: &Path, speed: f32) -> AppResult<()> {
        let target_sr = *self.sample_rate.lock();
        let decoded = self.cache.get_or_decode(file_path, target_sr)?;
        let stretched = if (speed - 1.0).abs() < 0.005 {
            decoded.samples
        } else {
            Arc::new(wsola_time_stretch_stereo(&decoded.samples, target_sr, speed))
        };
        self.mixer
            .lock()
            .update_sound_speed(sound_id, speed, stretched);
        Ok(())
    }

    pub fn apply_settings(&self, settings: &AppSettings) {
        {
            let mut m = self.mixer.lock();
            m.master_volume = settings.master_volume.clamp(0.0, 2.0);
            m.allow_concurrent = settings.allow_concurrent_playback;
            m.max_voices = settings.max_concurrent_voices.max(1);
            m.clipping_policy = settings.clipping_policy.clone();
        }
        let _ = self.cmd_tx.send(OutputThreadCommand::Reconfigure {
            primary_device: settings.output_device_name.clone(),
            monitor_device: settings.monitor_device_name.clone(),
            enable_monitoring: settings.enable_local_monitoring,
        });
    }

    pub fn invalidate_cache(&self, path: &Path) {
        self.cache.invalidate(path);
    }

    pub fn get_cache(&self) -> Arc<AudioBufferCache> {
        self.cache.clone()
    }

    pub fn current_sample_rate(&self) -> u32 {
        *self.sample_rate.lock()
    }

    pub fn snapshot(&self) -> EngineSnapshot {
        let mut m = self.mixer.lock();
        let active_voices = m.active_statuses();
        let finished_sound_ids = m.take_finished_sounds();
        drop(m);

        EngineSnapshot {
            active_voices,
            finished_sound_ids,
            active_output_device: self.active_device_label.lock().clone(),
            sample_rate: *self.sample_rate.lock(),
        }
    }
}
