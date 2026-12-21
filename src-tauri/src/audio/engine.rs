use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;
use crossbeam_channel::{unbounded, RecvTimeoutError, Sender};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use crate::audio::app_capture::{AppAudioCapture, AppCaptureStatus};
use crate::audio::decoder::AudioBufferCache;
use crate::audio::effects::wsola_time_stretch_stereo;
use crate::audio::mixer::AudioMixer;
use crate::audio::output::{
    build_apo_host_stream, build_mic_input_stream, build_monitor_stream, build_primary_stream,
    find_headphone_output_device, find_input_mic_device, find_monitor_output_device,
    find_primary_output_device,
};
use crate::audio::playback::{ActiveVoice, PlaybackVoiceStatus};
use crate::devices::{detect_windows_listen_to_vb_cable, is_vb_cable_device_name};
use crate::errors::AppResult;
use crate::i18n::{is_en, tr};
use crate::settings::{AppSettings, AudioRoutingMode};

#[derive(Clone, PartialEq, Eq)]
struct RouteConfig {
    routing_mode: AudioRoutingMode,
    primary_device: Option<String>,
    monitor_device: Option<String>,
    enable_monitoring: bool,
    input_mic_device: Option<String>,
    enable_mic_passthrough: bool,
}

enum OutputThreadCommand {
    Reconfigure(RouteConfig),
    NotifyActivity,
}

/// Hints Windows to release freed heap pages back to the OS working set after playback ends.
#[cfg(target_os = "windows")]
fn trim_process_working_set() {
    use windows::Win32::System::Threading::{GetCurrentProcess, SetProcessWorkingSetSize};
    unsafe {
        let _ = SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX);
    }
}

#[cfg(not(target_os = "windows"))]
fn trim_process_working_set() {}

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
    mic_gain_bits: Arc<AtomicU32>,
    monitor_gain_bits: Arc<AtomicU32>,
    monitor_enabled_atomic: Arc<AtomicBool>,
    windows_listen_suppressed: Arc<AtomicBool>,
    last_route_cfg: Mutex<RouteConfig>,
    app_capture_queue: Arc<Mutex<VecDeque<f32>>>,
    app_capture: AppAudioCapture,
    speed_generations: Arc<Mutex<HashMap<String, u64>>>,
    speed_gen_counter: AtomicU64,
}

impl AudioEngine {
    pub fn new(initial_settings: &AppSettings) -> Self {
        let mixer = Arc::new(Mutex::new(AudioMixer::new()));
        {
            let mut m = mixer.lock();
            m.master_volume = initial_settings.master_volume.clamp(0.0, 1.0);
            m.allow_concurrent = initial_settings.allow_concurrent_playback;
            m.max_voices = initial_settings.max_concurrent_voices.max(1);
            m.clipping_policy = initial_settings.clipping_policy.clone();
        }

        // Strict RAM-bounded LRU cache: max 16 short clips, 24 MB total, never caches files > 8 MB decoded
        let cache = Arc::new(AudioBufferCache::new_bounded(
            16,
            24 * 1024 * 1024,
            8 * 1024 * 1024,
        ));
        let speed_generations = Arc::new(Mutex::new(HashMap::new()));
        let sample_rate = Arc::new(Mutex::new(48000u32));
        let active_device_label = Arc::new(Mutex::new(
            tr("Inicializando áudio...", "Initializing audio...").to_string(),
        ));
        let mic_gain_bits = Arc::new(AtomicU32::new(
            initial_settings.mic_volume.clamp(0.0, 1.0).to_bits(),
        ));
        let monitor_gain_bits = Arc::new(AtomicU32::new(
            initial_settings.monitor_volume.clamp(0.0, 2.0).to_bits(),
        ));
        let monitor_gain_thread = monitor_gain_bits.clone();
        let monitor_enabled_atomic = Arc::new(AtomicBool::new(
            initial_settings.enable_local_monitoring,
        ));
        let monitor_enabled_thread = monitor_enabled_atomic.clone();
        let windows_listen_suppressed = Arc::new(AtomicBool::new(false));
        let listen_suppressed_thread = windows_listen_suppressed.clone();
        let app_capture_queue = Arc::new(Mutex::new(VecDeque::<f32>::with_capacity(24000)));
        let app_capture = AppAudioCapture::new();
        let app_gain_thread = app_capture.gain_bits();
        let app_queue_thread = app_capture_queue.clone();
        let (cmd_tx, cmd_rx) = unbounded::<OutputThreadCommand>();

        let mixer_thread = mixer.clone();
        let cache_thread = cache.clone();
        let speed_gen_thread = speed_generations.clone();
        let sr_thread = sample_rate.clone();
        let label_thread = active_device_label.clone();
        let mic_gain_thread = mic_gain_bits.clone();

        let init_route_cfg = RouteConfig {
            routing_mode: initial_settings.routing_mode,
            primary_device: initial_settings.output_device_name.clone(),
            monitor_device: initial_settings.monitor_device_name.clone(),
            enable_monitoring: initial_settings.enable_local_monitoring,
            input_mic_device: initial_settings.input_mic_device_name.clone(),
            enable_mic_passthrough: initial_settings.enable_mic_passthrough,
        };
        let init_route_for_thread = init_route_cfg.clone();

        thread::Builder::new()
            .name("vortex-audio-hardware".into())
            .spawn(move || {
                let monitor_queue = Arc::new(Mutex::new(VecDeque::<f32>::with_capacity(48000)));
                let mic_queue = Arc::new(Mutex::new(VecDeque::<f32>::with_capacity(24000)));
                let mut _primary_stream = None;
                let mut _monitor_stream = None;
                let mut _mic_stream = None;

                let mut configure_streams = |cfg: RouteConfig| {
                    _primary_stream = None;
                    _monitor_stream = None;
                    _mic_stream = None;
                    monitor_queue.lock().clear();
                    mic_queue.lock().clear();

                    if cfg.routing_mode == AudioRoutingMode::CaptureApo {
                        listen_suppressed_thread.store(false, Ordering::SeqCst);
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
                                        _primary_stream = Some(stream);
                                    }
                                    Err(err) => {
                                        eprintln!(
                                            "[Vortex APO] Falha ao iniciar host APO em '{}': {}",
                                            resolved_name, err
                                        );
                                        *label_thread.lock() = if is_en() {
                                            format!("APO error on {resolved_name} ({err})")
                                        } else {
                                            format!("Erro APO em {resolved_name} ({err})")
                                        };
                                    }
                                }
                            }
                            Err(err) => {
                                eprintln!("[Vortex APO] Nenhum dispositivo de saída: {}", err);
                                *label_thread.lock() = tr(
                                    "Sem dispositivo de saída",
                                    "No output device",
                                )
                                .to_string();
                            }
                        }
                        return;
                    }

                    let prim_name = cfg.primary_device;
                    let mon_name = cfg.monitor_device;
                    let _mon_enabled = cfg.enable_monitoring;
                    let mic_name = cfg.input_mic_device;
                    let mic_enabled = cfg.enable_mic_passthrough;

                    match find_primary_output_device(prim_name.as_deref()) {
                        Ok((prim_dev, resolved_name)) => {
                            let is_vb_cable = is_vb_cable_device_name(&resolved_name);

                            // Always open a distinct local headphone monitor stream when available
                            // so Waveform Editor previews can play exclusively on headphones
                            // even when Soundpad local monitoring is turned off!
                            let mon_target =
                                find_monitor_output_device(mon_name.as_deref(), &resolved_name);

                            // Only enable live physical mic passthrough when routing into VB-CABLE
                            // AND Windows "Listen to this device" is NOT already forwarding a mic
                            // into VB-CABLE (prevents speaker feedback AND duplicate/echoing voice!)
                            let windows_listen_mic = if is_vb_cable {
                                detect_windows_listen_to_vb_cable()
                            } else {
                                None
                            };
                            let suppressed_by_win_listen = windows_listen_mic.is_some();
                            listen_suppressed_thread
                                .store(suppressed_by_win_listen, Ordering::SeqCst);

                            if let Some(ref conflict_mic) = windows_listen_mic {
                                eprintln!(
                                    "[Vortex Audio] Windows 'Escutar o dispositivo' já está ativo em '{}' -> CABLE Input. Repasse interno de microfone pausado automaticamente para evitar voz duplicada.",
                                    conflict_mic
                                );
                            }

                            let mic_target = if mic_enabled && is_vb_cable && !suppressed_by_win_listen {
                                find_input_mic_device(mic_name.as_deref())
                            } else {
                                None
                            };

                            let mon_q = if mon_target.is_some() {
                                Some(monitor_queue.clone())
                            } else {
                                None
                            };
                            let mic_q = if mic_target.is_some() {
                                Some(mic_queue.clone())
                            } else {
                                None
                            };
                            // Only route captured app audio when primary output IS VB-CABLE
                            // (prevents feedback/double-audio if headphones are selected as primary)
                            let app_q = if is_vb_cable {
                                Some(app_queue_thread.clone())
                            } else {
                                None
                            };

                            match build_primary_stream(
                                &prim_dev,
                                mixer_thread.clone(),
                                mon_q,
                                monitor_enabled_thread.clone(),
                                monitor_gain_thread.clone(),
                                mic_q,
                                mic_gain_thread.clone(),
                                app_q,
                                app_gain_thread.clone(),
                            ) {
                                Ok((stream, sr)) => {
                                    *sr_thread.lock() = sr;
                                    *label_thread.lock() = resolved_name.clone();
                                    _primary_stream = Some(stream);

                                    if let Some((mon_dev, mon_resolved)) = mon_target {
                                        match build_monitor_stream(
                                            &mon_dev,
                                            monitor_queue.clone(),
                                            monitor_gain_thread.clone(),
                                            sr,
                                        ) {
                                            Ok(m_stream) => {
                                                _monitor_stream = Some(m_stream);
                                            }
                                            Err(err) => {
                                                eprintln!(
                                                    "[Vortex Audio] Falha ao iniciar monitoramento em '{}': {}",
                                                    mon_resolved, err
                                                );
                                            }
                                        }
                                    }

                                    if let Some((mic_dev, mic_resolved)) = mic_target {
                                        match build_mic_input_stream(
                                            &mic_dev,
                                            mic_queue.clone(),
                                            sr,
                                        ) {
                                            Ok(in_stream) => {
                                                _mic_stream = Some(in_stream);
                                            }
                                            Err(err) => {
                                                eprintln!(
                                                    "[Vortex Audio] Falha ao iniciar captura do microfone '{}': {}",
                                                    mic_resolved, err
                                                );
                                            }
                                        }
                                    }
                                }
                                Err(err) => {
                                    eprintln!(
                                        "[Vortex Audio] Falha ao abrir saída principal '{}': {}",
                                        resolved_name, err
                                    );
                                    *label_thread.lock() = if is_en() {
                                        format!("Error on {resolved_name} ({err})")
                                    } else {
                                        format!("Erro em {resolved_name} ({err})")
                                    };
                                }
                            }
                        }
                        Err(err) => {
                            eprintln!("[Vortex Audio] Nenhum dispositivo de saída: {}", err);
                            *label_thread.lock() = tr(
                                "Sem dispositivo de saída",
                                "No output device",
                            )
                            .to_string();
                        }
                    }
                };

                configure_streams(init_route_for_thread);

                // Demand-driven maintenance: sleeps infinitely on recv() with 0 wakeups when clean & idle.
                // After audio plays, checks every 4s to drop retired buffers off the audio thread,
                // evict cached clips idle > 20s, and return freed pages to Windows.
                let mut needs_idle_cleanup = false;
                loop {
                    let msg = if needs_idle_cleanup {
                        match cmd_rx.recv_timeout(Duration::from_secs(4)) {
                            Ok(cmd) => Some(cmd),
                            Err(RecvTimeoutError::Timeout) => None,
                            Err(RecvTimeoutError::Disconnected) => break,
                        }
                    } else {
                        match cmd_rx.recv() {
                            Ok(cmd) => Some(cmd),
                            Err(_) => break,
                        }
                    };

                    if let Some(cmd) = msg {
                        match cmd {
                            OutputThreadCommand::Reconfigure(cfg) => {
                                configure_streams(cfg);
                            }
                            OutputThreadCommand::NotifyActivity => {
                                needs_idle_cleanup = true;
                            }
                        }
                    }

                    if needs_idle_cleanup {
                        let retired = {
                            let mut m = mixer_thread.lock();
                            m.take_retired_voices()
                        };
                        let had_retired = !retired.is_empty();
                        drop(retired);

                        let is_playing = mixer_thread.lock().has_any_voices();
                        let mut reclaimed_memory = had_retired;

                        if !is_playing {
                            let mut sg = speed_gen_thread.lock();
                            if !sg.is_empty() {
                                sg.clear();
                                sg.shrink_to_fit();
                            }
                            drop(sg);

                            let freed_bytes = cache_thread.evict_expired(Duration::from_secs(20));
                            if freed_bytes > 0 {
                                reclaimed_memory = true;
                            }
                        }

                        if reclaimed_memory && !is_playing {
                            trim_process_working_set();
                        }

                        if !is_playing && cache_thread.is_empty() {
                            needs_idle_cleanup = false;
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
            mic_gain_bits,
            monitor_gain_bits,
            monitor_enabled_atomic,
            windows_listen_suppressed,
            last_route_cfg: Mutex::new(init_route_cfg),
            app_capture_queue,
            app_capture,
            speed_generations,
            speed_gen_counter: AtomicU64::new(1),
        }
    }

    /// Forces stream recreation (e.g., right after Windows Audiosrv restarts during APO install/uninstall).
    pub fn force_reconfigure(&self) {
        let cfg = self.last_route_cfg.lock().clone();
        let _ = self.cmd_tx.send(OutputThreadCommand::Reconfigure(cfg));
    }

    /// Re-checks Windows "Listen to this device" -> VB-CABLE state and automatically
    /// reconfigures streams if the user toggled it in Windows while Vortex was running.
    pub fn sync_windows_listen_guard(&self) {
        let cfg = self.last_route_cfg.lock().clone();
        if cfg.routing_mode == AudioRoutingMode::CaptureApo {
            return;
        }
        let currently_listening = detect_windows_listen_to_vb_cable().is_some();
        let was_suppressed = self.windows_listen_suppressed.load(Ordering::SeqCst);
        if currently_listening != was_suppressed {
            let _ = self.cmd_tx.send(OutputThreadCommand::Reconfigure(cfg));
        }
    }

    pub fn start_app_capture(&self, pid: u32, app_name: String) -> AppResult<AppCaptureStatus> {
        self.sync_windows_listen_guard();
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
        let _ = self.cmd_tx.send(OutputThreadCommand::NotifyActivity);
        Ok(status)
    }

    /// Plays raw stereo samples exclusively to local headphones/speakers (`monitor_only = true`),
    /// NEVER routing to CABLE Input or the Capture APO microphone bus (used for Waveform Editor preview).
    pub fn play_monitor_only_samples(
        &self,
        sound_id: &str,
        stereo_samples: Arc<Vec<f32>>,
        sample_rate: u32,
        volume_gain: f32,
        speed_ratio: f32,
    ) -> PlaybackVoiceStatus {
        let voice_id = uuid::Uuid::new_v4().to_string();
        let mut voice = ActiveVoice::new(
            voice_id,
            sound_id.to_string(),
            stereo_samples,
            sample_rate,
            volume_gain,
            speed_ratio,
        );
        voice.monitor_only = true;
        let status = voice.status();
        self.mixer.lock().add_voice(voice);
        let _ = self.cmd_tx.send(OutputThreadCommand::NotifyActivity);
        status
    }

    pub fn toggle_pause(&self, sound_id: &str) -> Option<bool> {
        self.mixer.lock().toggle_pause_sound(sound_id)
    }

    pub fn stop_sound(&self, sound_id: &str) {
        self.mixer.lock().stop_sound(sound_id);
        let _ = self.cmd_tx.send(OutputThreadCommand::NotifyActivity);
    }

    pub fn stop_all(&self) {
        self.mixer.lock().stop_all();
        let _ = self.cmd_tx.send(OutputThreadCommand::NotifyActivity);
    }

    pub fn set_live_gain(&self, sound_id: &str, gain: f32) {
        self.mixer.lock().update_sound_gain(sound_id, gain);
    }

    pub fn set_live_speed(&self, sound_id: &str, file_path: &Path, speed: f32) -> AppResult<()> {
        // Skip expensive WSOLA computation completely if this sound is not currently playing!
        if !self.mixer.lock().is_sound_playing(sound_id) {
            return Ok(());
        }

        // Tag this request with a monotonic generation so rapid slider drags only apply the latest speed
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

        // Only apply if no newer speed change superseded this one while WSOLA was computing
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
            m.master_volume = settings.master_volume.clamp(0.0, 1.0);
            m.allow_concurrent = settings.allow_concurrent_playback;
            m.max_voices = settings.max_concurrent_voices.max(1);
            m.clipping_policy = settings.clipping_policy.clone();
        }
        self.mic_gain_bits.store(
            settings.mic_volume.clamp(0.0, 1.0).to_bits(),
            Ordering::Relaxed,
        );
        self.monitor_gain_bits.store(
            settings.monitor_volume.clamp(0.0, 2.0).to_bits(),
            Ordering::Relaxed,
        );
        self.monitor_enabled_atomic
            .store(settings.enable_local_monitoring, Ordering::Relaxed);
        let next_cfg = RouteConfig {
            routing_mode: settings.routing_mode,
            primary_device: settings.output_device_name.clone(),
            monitor_device: settings.monitor_device_name.clone(),
            enable_monitoring: settings.enable_local_monitoring,
            input_mic_device: settings.input_mic_device_name.clone(),
            enable_mic_passthrough: settings.enable_mic_passthrough,
        };
        let mut prev_guard = self.last_route_cfg.lock();
        let route_changed = *prev_guard != next_cfg;
        if route_changed {
            *prev_guard = next_cfg.clone();
            drop(prev_guard);
            let _ = self.cmd_tx.send(OutputThreadCommand::Reconfigure(next_cfg));
        } else {
            drop(prev_guard);
            // Proactively re-verify Windows "Escutar o dispositivo" guard in VB-CABLE mode
            if settings.routing_mode == AudioRoutingMode::VbCable {
                self.sync_windows_listen_guard();
            }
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
        let (active_voices, finished_sound_ids, retired) = {
            let mut m = self.mixer.lock();
            (
                m.active_statuses(),
                m.take_finished_sounds(),
                m.take_retired_voices(),
            )
        };
        let had_retired = !retired.is_empty();
        drop(retired);
        if had_retired && active_voices.is_empty() {
            trim_process_working_set();
        }

        EngineSnapshot {
            active_voices,
            finished_sound_ids,
            active_output_device: self.active_device_label.lock().clone(),
            sample_rate: *self.sample_rate.lock(),
        }
    }
}
