use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;
use std::thread;
use crossbeam_channel::{unbounded, Sender};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use crate::audio::app_capture::{AppAudioCapture, AppCaptureStatus};
use crate::audio::decoder::AudioBufferCache;
use crate::audio::effects::wsola_time_stretch_stereo;
use crate::audio::mixer::AudioMixer;
use crate::audio::output::{build_apo_host_stream, find_headphone_output_device};
use crate::audio::playback::{ActiveVoice, PlaybackVoiceStatus};
use crate::errors::AppResult;
use crate::settings::AppSettings;

#[derive(Clone, PartialEq, Eq)]
struct RouteConfig {
    monitor_device: Option<String>,
}

enum OutputThreadCommand {
    Reconfigure(RouteConfig),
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
    monitor_gain_bits: Arc<AtomicU32>,
    monitor_enabled_atomic: Arc<AtomicBool>,
    last_route_cfg: Mutex<RouteConfig>,
    app_capture_queue: Arc<Mutex<VecDeque<f32>>>,
    app_capture: AppAudioCapture,
    speed_generations: Mutex<HashMap<String, u64>>,
    speed_gen_counter: AtomicU64,
}

impl AudioEngine {
    pub fn new(initial_settings: &AppSettings) -> Self {
        let mixer = Arc::new(Mutex::new(AudioMixer::new()));
        {
            let mut m = mixer.lock();
            m.master_volume = initial_settings.master_volume.clamp(0.0, 2.0);
            m.allow_concurrent = initial_settings.allow_concurrent_playback;
            m.max_voices = initial_settings.max_concurrent_voices.max(1);
            m.clipping_policy = initial_settings.clipping_policy.clone();
        }

        let cache = Arc::new(AudioBufferCache::new(64));
        let sample_rate = Arc::new(Mutex::new(48000u32));
        let active_device_label = Arc::new(Mutex::new("Capture APO (Plug & Play)".to_string()));
        let monitor_gain_bits = Arc::new(AtomicU32::new(
            initial_settings.monitor_volume.clamp(0.0, 2.0).to_bits(),
        ));
        let monitor_gain_thread = monitor_gain_bits.clone();
        let monitor_enabled_atomic = Arc::new(AtomicBool::new(
            initial_settings.enable_local_monitoring,
        ));
        let monitor_enabled_thread = monitor_enabled_atomic.clone();
        let app_capture_queue = Arc::new(Mutex::new(VecDeque::<f32>::with_capacity(24000)));
        let app_capture = AppAudioCapture::new();
        let app_gain_thread = app_capture.gain_bits();
        let app_queue_thread = app_capture_queue.clone();
        let (cmd_tx, cmd_rx) = unbounded::<OutputThreadCommand>();

        let mixer_thread = mixer.clone();
        let sr_thread = sample_rate.clone();
        let label_thread = active_device_label.clone();

        let init_route_cfg = RouteConfig {
            monitor_device: initial_settings.monitor_device_name.clone(),
        };
        let init_route_for_thread = init_route_cfg.clone();

        thread::Builder::new()
            .name("vortex-audio-hardware".into())
            .spawn(move || {
                let mut _host_stream = None;

                let mut configure_streams = |cfg: RouteConfig| {
                    _host_stream = None;

                    match find_headphone_output_device(cfg.monitor_device.as_deref()) {
                        Ok((hp_dev, resolved_name)) => {
                            match build_apo_host_stream(
                                &hp_dev,
                                mixer_thread.clone(),
                                monitor_enabled_thread.clone(),
                                monitor_gain_thread.clone(),
                                Some(app_queue_thread.clone()),
                                app_gain_thread.clone(),
                            ) {
                                Ok((stream, sr)) => {
                                    *sr_thread.lock() = sr;
                                    *label_thread.lock() =
                                        format!("Capture APO (Plug & Play) • {resolved_name}");
                                    _host_stream = Some(stream);
                                }
                                Err(err) => {
                                    eprintln!(
                                        "[Vortex APO] Falha ao iniciar host de áudio em '{}': {}",
                                        resolved_name, err
                                    );
                                    *label_thread.lock() =
                                        format!("Erro em {} ({})", resolved_name, err);
                                }
                            }
                        }
                        Err(err) => {
                            eprintln!("[Vortex APO] Nenhum dispositivo de saída: {}", err);
                            *label_thread.lock() = "Sem dispositivo de saída".to_string();
                        }
                    }
                };

                configure_streams(init_route_for_thread);

                while let Ok(cmd) = cmd_rx.recv() {
                    match cmd {
                        OutputThreadCommand::Reconfigure(cfg) => {
                            configure_streams(cfg);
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
            monitor_gain_bits,
            monitor_enabled_atomic,
            last_route_cfg: Mutex::new(init_route_cfg),
            app_capture_queue,
            app_capture,
            speed_generations: Mutex::new(HashMap::new()),
            speed_gen_counter: AtomicU64::new(1),
        }
    }

    /// Forces stream recreation (e.g. right after Windows Audiosrv restarts during APO install/uninstall).
    pub fn force_reconfigure(&self) {
        let cfg = self.last_route_cfg.lock().clone();
        let _ = self.cmd_tx.send(OutputThreadCommand::Reconfigure(cfg));
    }

    pub fn start_app_capture(&self, pid: u32, app_name: String) -> AppResult<AppCaptureStatus> {
        let sr = *self.sample_rate.lock();
        self.app_capture
            .start(pid, app_name, sr, self.app_capture_queue.clone())
    }

    pub fn stop_app_capture(&self) -> AppCaptureStatus {
        self.app_capture.stop(&self.app_capture_queue);
        self.app_capture.status()
    }

    pub fn set_app_capture_volume(&self, volume: f32) -> AppCaptureStatus {
        self.app_capture.set_volume(volume);
        self.app_capture.status()
    }

    pub fn app_capture_status(&self) -> AppCaptureStatus {
        self.app_capture.status()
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
        if !self.mixer.lock().is_sound_playing(sound_id) {
            return Ok(());
        }

        let gen = self.speed_gen_counter.fetch_add(1, Ordering::SeqCst);
        self.speed_generations
            .lock()
            .insert(sound_id.to_string(), gen);

        let target_sr = *self.sample_rate.lock();
        let decoded = self.cache.get_or_decode(file_path, target_sr)?;
        let stretched = if (speed - 1.0).abs() < 0.005 {
            decoded.samples
        } else {
            Arc::new(wsola_time_stretch_stereo(&decoded.samples, target_sr, speed))
        };

        let is_latest = self
            .speed_generations
            .lock()
            .get(sound_id)
            .copied()
            .unwrap_or(0)
            == gen;
        if is_latest {
            self.mixer
                .lock()
                .update_sound_speed(sound_id, speed, stretched);
        }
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
        self.monitor_gain_bits.store(
            settings.monitor_volume.clamp(0.0, 2.0).to_bits(),
            Ordering::Relaxed,
        );
        self.monitor_enabled_atomic
            .store(settings.enable_local_monitoring, Ordering::Relaxed);

        let next_cfg = RouteConfig {
            monitor_device: settings.monitor_device_name.clone(),
        };
        let mut prev_guard = self.last_route_cfg.lock();
        if *prev_guard != next_cfg {
            *prev_guard = next_cfg.clone();
            drop(prev_guard);
            let _ = self.cmd_tx.send(OutputThreadCommand::Reconfigure(next_cfg));
        }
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
