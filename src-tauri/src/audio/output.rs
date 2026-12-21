use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Device, SampleFormat, Stream, StreamConfig};
use parking_lot::Mutex;

use crate::audio::apo_bridge::ApoSharedBusWriter;
use crate::audio::effects::{perceptual_volume_gain, SOUNDPAD_MIC_HEADROOM};
use crate::audio::mixer::AudioMixer;
use crate::devices::is_vb_cable_device_name;
use crate::errors::{AppError, AppResult};
use crate::i18n::tr;

/// Finds primary output device.
/// If `device_name` is None/"default", automatically prefers VB-CABLE (`CABLE Input`) when available,
/// falling back to the Windows default output device.
pub fn find_primary_output_device(device_name: Option<&str>) -> AppResult<(Device, String)> {
    let host = cpal::default_host();

    if let Some(target_name) = device_name {
        if !target_name.is_empty() && target_name != "default" {
            if let Ok(devices) = host.output_devices() {
                let target_lower = target_name.to_lowercase();
                let mut partial_match: Option<(Device, String)> = None;
                for dev in devices {
                    if let Ok(name) = dev.name() {
                        if name == target_name {
                            return Ok((dev, name));
                        }
                        if partial_match.is_none() && name.to_lowercase().contains(&target_lower) {
                            partial_match = Some((dev, name));
                        }
                    }
                }
                if let Some(found) = partial_match {
                    return Ok(found);
                }
            }
        }
    }

    // Auto-prefer VB-CABLE (`CABLE Input`) when no explicit device was chosen
    if let Ok(devices) = host.output_devices() {
        for dev in devices {
            if let Ok(name) = dev.name() {
                if is_vb_cable_device_name(&name) {
                    return Ok((dev, name));
                }
            }
        }
    }

    let default_dev = host
        .default_output_device()
        .ok_or_else(|| {
            AppError::AudioDevice(
                tr(
                    "Nenhum dispositivo de saída de áudio encontrado no Windows",
                    "No audio output device found in Windows",
                )
                .into(),
            )
        })?;
    let name = default_dev
        .name()
        .unwrap_or_else(|_| tr("Dispositivo Padrão", "Default Device").into());
    Ok((default_dev, name))
}

/// Finds local headphone/speaker monitor device.
/// Never picks the same device as `primary_name` and avoids VB-CABLE when auto-selecting.
pub fn find_monitor_output_device(
    device_name: Option<&str>,
    primary_name: &str,
) -> Option<(Device, String)> {
    let host = cpal::default_host();

    if let Some(target_name) = device_name {
        if !target_name.is_empty() && target_name != "default" {
            if let Ok(devices) = host.output_devices() {
                let target_lower = target_name.to_lowercase();
                for dev in devices {
                    if let Ok(name) = dev.name() {
                        if name != primary_name
                            && (name == target_name || name.to_lowercase().contains(&target_lower))
                        {
                            return Some((dev, name));
                        }
                    }
                }
            }
        }
    }

    // Prefer Windows default output device if it isn't the primary device or VB-CABLE
    if let Some(def) = host.default_output_device() {
        if let Ok(name) = def.name() {
            if name != primary_name && !is_vb_cable_device_name(&name) {
                return Some((def, name));
            }
        }
    }

    // Fallback: first non-VB-CABLE output device different from primary
    if let Ok(devices) = host.output_devices() {
        for dev in devices {
            if let Ok(name) = dev.name() {
                if name != primary_name && !is_vb_cable_device_name(&name) {
                    return Some((dev, name));
                }
            }
        }
    }

    None
}

/// Finds physical input microphone for live voice passthrough into VB-CABLE.
/// Explicitly excludes `CABLE Output` / VB-CABLE to guarantee zero audio feedback loops.
pub fn find_input_mic_device(device_name: Option<&str>) -> Option<(Device, String)> {
    let host = cpal::default_host();

    if let Some(target_name) = device_name {
        if !target_name.is_empty() && target_name != "default" {
            if let Ok(devices) = host.input_devices() {
                let target_lower = target_name.to_lowercase();
                for dev in devices {
                    if let Ok(name) = dev.name() {
                        if !is_vb_cable_device_name(&name)
                            && (name == target_name || name.to_lowercase().contains(&target_lower))
                        {
                            return Some((dev, name));
                        }
                    }
                }
            }
        }
    }

    // Prefer Windows default input device if it is a physical mic (not CABLE Output)
    if let Some(def) = host.default_input_device() {
        if let Ok(name) = def.name() {
            if !is_vb_cable_device_name(&name) {
                return Some((def, name));
            }
        }
    }

    // Fallback: first physical non-VB-CABLE input device
    if let Ok(devices) = host.input_devices() {
        for dev in devices {
            if let Ok(name) = dev.name() {
                if !is_vb_cable_device_name(&name) {
                    return Some((dev, name));
                }
            }
        }
    }

    None
}

/// Finds local headphone/speaker device for Capture APO mode (explicitly avoids VB-CABLE!).
pub fn find_headphone_output_device(device_name: Option<&str>) -> AppResult<(Device, String)> {
    if let Some((dev, name)) = find_monitor_output_device(device_name, "__none__") {
        return Ok((dev, name));
    }
    find_primary_output_device(None)
}

/// Renders one block in Capture APO Plug-and-Play mode:
/// - Pushes ONLY Soundpad + App Mic audio into Global\VortexSoundpadApoBusV1 (injected into real physical mic!)
/// - Writes Soundpad audio (scaled by `monitor_gain` when monitoring is enabled) + monitor-only Editor previews
///   to local headphones (`headphone_buf`). Editor previews NEVER enter `apo_buf`!
#[inline]
fn render_apo_block(
    frames: usize,
    sample_rate: u32,
    mixer: &Arc<Mutex<AudioMixer>>,
    monitor_enabled: &Arc<AtomicBool>,
    monitor_gain_bits: &Arc<AtomicU32>,
    app_queue: &Option<Arc<Mutex<VecDeque<f32>>>>,
    app_gain_bits: &Arc<AtomicU32>,
    apo_writer: &mut ApoSharedBusWriter,
    silent_tail_frames: &mut usize,
    headphone_buf: &mut Vec<f32>,
    apo_buf: &mut Vec<f32>,
) {
    headphone_buf.resize(frames * 2, 0.0);
    headphone_buf.fill(0.0);
    apo_buf.resize(frames * 2, 0.0);
    apo_buf.fill(0.0);

    let effective_mon_gain = if monitor_enabled.load(Ordering::Relaxed) {
        f32::from_bits(monitor_gain_bits.load(Ordering::Relaxed)).clamp(0.0, 2.0)
    } else {
        0.0
    };

    if let Some(mut m) = mixer.try_lock() {
        m.render_dual_stereo_block(apo_buf, headphone_buf, effective_mon_gain);
    }

    // Mix live captured App Mic audio (e.g. Opera/Spotify) into APO bus ONLY (never into headphones!)
    if let Some(ref aq) = app_queue {
        let app_level = f32::from_bits(app_gain_bits.load(Ordering::Relaxed)).clamp(0.0, 1.0);
        let app_gain = perceptual_volume_gain(app_level) * SOUNDPAD_MIC_HEADROOM;
        if app_gain > 0.0001 {
            if let Some(mut q) = aq.try_lock() {
                for f in 0..frames {
                    let al = q.pop_front().unwrap_or(0.0) * app_gain;
                    let ar = q.pop_front().unwrap_or(0.0) * app_gain;
                    let idx = f * 2;
                    apo_buf[idx] += al;
                    apo_buf[idx + 1] += ar;
                }
            }
        }
    }

    let mut peak = 0.0f32;
    for s in apo_buf.iter_mut() {
        if s.abs() > 0.95 {
            *s = s.tanh();
        }
        let a = s.abs();
        if a > peak {
            peak = a;
        }
    }

    let max_tail = (sample_rate as usize) / 6; // ~166ms clean silence tail before idling APO
    if peak > 1e-6 {
        *silent_tail_frames = 0;
        apo_writer.push_stereo_block(apo_buf, sample_rate);
    } else if *silent_tail_frames < max_tail {
        *silent_tail_frames += frames;
        apo_writer.push_stereo_block(apo_buf, sample_rate);
    } else {
        apo_writer.set_idle();
    }
}

/// Builds the host output stream for Capture APO Plug-and-Play mode (runs on local headphones/speakers,
/// pushing Soundpad + App Mic directly into the Windows Capture APO shared-memory bus).
pub fn build_apo_host_stream(
    device: &Device,
    mixer: Arc<Mutex<AudioMixer>>,
    monitor_enabled: Arc<AtomicBool>,
    monitor_gain_bits: Arc<AtomicU32>,
    app_queue: Option<Arc<Mutex<VecDeque<f32>>>>,
    app_gain_bits: Arc<AtomicU32>,
) -> AppResult<(Stream, u32)> {
    let supported_cfg = device.default_output_config().map_err(|e| {
        AppError::AudioDevice(format!(
            "{}: {e}",
            tr("Configuração de saída APO inválida", "Invalid APO output configuration")
        ))
    })?;

    let sample_rate = supported_cfg.sample_rate().0;
    let channels = supported_cfg.channels() as usize;
    let sample_format = supported_cfg.sample_format();
    let config: StreamConfig = supported_cfg.into();

    let err_fn = |err| {
        eprintln!("[Vortex APO] Aviso no stream de host APO: {err}");
    };

    let stream = match sample_format {
        SampleFormat::F32 => {
            let mut soundpad_buf = Vec::<f32>::with_capacity(4096);
            let mut apo_buf = Vec::<f32>::with_capacity(4096);
            let mut apo_writer = ApoSharedBusWriter::new();
            let mut silent_tail = usize::MAX / 2;
            device
                .build_output_stream(
                    &config,
                    move |data: &mut [f32], _: &cpal::OutputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        render_apo_block(
                            frames,
                            sample_rate,
                            &mixer,
                            &monitor_enabled,
                            &monitor_gain_bits,
                            &app_queue,
                            &app_gain_bits,
                            &mut apo_writer,
                            &mut silent_tail,
                            &mut soundpad_buf,
                            &mut apo_buf,
                        );
                        write_stereo_to_device_channels_f32(&soundpad_buf, data, channels);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao iniciar stream APO F32", "Failed to start APO F32 stream"))))?
        }
        SampleFormat::I16 => {
            let mut soundpad_buf = Vec::<f32>::with_capacity(4096);
            let mut apo_buf = Vec::<f32>::with_capacity(4096);
            let mut apo_writer = ApoSharedBusWriter::new();
            let mut silent_tail = usize::MAX / 2;
            device
                .build_output_stream(
                    &config,
                    move |data: &mut [i16], _: &cpal::OutputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        render_apo_block(
                            frames,
                            sample_rate,
                            &mixer,
                            &monitor_enabled,
                            &monitor_gain_bits,
                            &app_queue,
                            &app_gain_bits,
                            &mut apo_writer,
                            &mut silent_tail,
                            &mut soundpad_buf,
                            &mut apo_buf,
                        );
                        write_stereo_to_device_channels_i16(&soundpad_buf, data, channels);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao iniciar stream APO I16", "Failed to start APO I16 stream"))))?
        }
        SampleFormat::I32 => {
            let mut soundpad_buf = Vec::<f32>::with_capacity(4096);
            let mut apo_buf = Vec::<f32>::with_capacity(4096);
            let mut apo_writer = ApoSharedBusWriter::new();
            let mut silent_tail = usize::MAX / 2;
            device
                .build_output_stream(
                    &config,
                    move |data: &mut [i32], _: &cpal::OutputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        render_apo_block(
                            frames,
                            sample_rate,
                            &mixer,
                            &monitor_enabled,
                            &monitor_gain_bits,
                            &app_queue,
                            &app_gain_bits,
                            &mut apo_writer,
                            &mut silent_tail,
                            &mut soundpad_buf,
                            &mut apo_buf,
                        );
                        write_stereo_to_device_channels_i32(&soundpad_buf, data, channels);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao iniciar stream APO I32", "Failed to start APO I32 stream"))))?
        }
        SampleFormat::U16 => {
            let mut soundpad_buf = Vec::<f32>::with_capacity(4096);
            let mut apo_buf = Vec::<f32>::with_capacity(4096);
            let mut apo_writer = ApoSharedBusWriter::new();
            let mut silent_tail = usize::MAX / 2;
            device
                .build_output_stream(
                    &config,
                    move |data: &mut [u16], _: &cpal::OutputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        render_apo_block(
                            frames,
                            sample_rate,
                            &mixer,
                            &monitor_enabled,
                            &monitor_gain_bits,
                            &app_queue,
                            &app_gain_bits,
                            &mut apo_writer,
                            &mut silent_tail,
                            &mut soundpad_buf,
                            &mut apo_buf,
                        );
                        write_stereo_to_device_channels_u16(&soundpad_buf, data, channels);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao iniciar stream APO U16", "Failed to start APO U16 stream"))))?
        }
        other => {
            return Err(AppError::AudioDevice(format!(
                "{}: {other:?}",
                tr("Formato de saída APO não suportado", "Unsupported APO output format")
            )))
        }
    };

    stream.play().map_err(|e| {
        AppError::AudioDevice(format!(
            "{}: {e}",
            tr("Não foi possível ativar stream APO", "Could not start APO stream")
        ))
    })?;

    Ok((stream, sample_rate))
}

/// Renders one block from Soundpad mixer:
/// - `stereo_buf` (going to primary VB-CABLE Input) gets ONLY Soundpad audio + mic passthrough + App Mic.
/// - `monitor_queue` (going to local headphones) gets Soundpad audio (scaled by `monitor_gain` when enabled)
///   + monitor-only Waveform Editor previews (at 100%, NEVER sent to VB-CABLE!).
#[inline]
fn render_primary_block(
    frames: usize,
    sample_rate: u32,
    mixer: &Arc<Mutex<AudioMixer>>,
    monitor_queue: &Option<Arc<Mutex<VecDeque<f32>>>>,
    monitor_enabled: &Arc<AtomicBool>,
    monitor_gain_bits: &Arc<AtomicU32>,
    mic_queue: &Option<Arc<Mutex<VecDeque<f32>>>>,
    mic_gain_bits: &Arc<AtomicU32>,
    app_queue: &Option<Arc<Mutex<VecDeque<f32>>>>,
    app_gain_bits: &Arc<AtomicU32>,
    stereo_buf: &mut Vec<f32>,
    monitor_buf: &mut Vec<f32>,
) {
    stereo_buf.resize(frames * 2, 0.0);
    stereo_buf.fill(0.0);
    monitor_buf.resize(frames * 2, 0.0);
    monitor_buf.fill(0.0);

    let effective_mon_gain = if monitor_enabled.load(Ordering::Relaxed) {
        f32::from_bits(monitor_gain_bits.load(Ordering::Relaxed)).clamp(0.0, 2.0)
    } else {
        0.0
    };

    if let Some(mut m) = mixer.try_lock() {
        m.render_dual_stereo_block(stereo_buf, monitor_buf, effective_mon_gain);
    }

    // Send ONLY soundpad (when monitoring on) + editor previews to local headphone monitor
    if let Some(ref mq) = monitor_queue {
        if let Some(mut q) = mq.try_lock() {
            let max_monitor_samples = ((sample_rate as usize) / 4).max(2048) * 2; // ~250ms cap
            if q.len() > max_monitor_samples {
                let excess = q.len() - max_monitor_samples / 2;
                let drain_even = excess - (excess % 2);
                q.drain(..drain_even);
            }
            q.extend(monitor_buf.iter().copied());
        }
    }

    // Mix live physical microphone passthrough into primary output (VB-CABLE Input -> CABLE Output mic)
    if let Some(ref mic_q) = mic_queue {
        let mic_level = f32::from_bits(mic_gain_bits.load(Ordering::Relaxed)).clamp(0.0, 1.0);
        let mic_gain = perceptual_volume_gain(mic_level);
        if mic_gain > 0.0001 {
            if let Some(mut q) = mic_q.try_lock() {
                for f in 0..frames {
                    let ml = q.pop_front().unwrap_or(0.0) * mic_gain;
                    let mr = q.pop_front().unwrap_or(0.0) * mic_gain;
                    let idx = f * 2;
                    stereo_buf[idx] += ml;
                    stereo_buf[idx + 1] += mr;
                }
            }
        }
    }

    // Mix live captured application audio (e.g., Chrome/Spotify) into primary VB-CABLE output ONLY
    if let Some(ref aq) = app_queue {
        let app_level = f32::from_bits(app_gain_bits.load(Ordering::Relaxed)).clamp(0.0, 1.0);
        let app_gain = perceptual_volume_gain(app_level) * SOUNDPAD_MIC_HEADROOM;
        if app_gain > 0.0001 {
            if let Some(mut q) = aq.try_lock() {
                for f in 0..frames {
                    let al = q.pop_front().unwrap_or(0.0) * app_gain;
                    let ar = q.pop_front().unwrap_or(0.0) * app_gain;
                    let idx = f * 2;
                    stereo_buf[idx] += al;
                    stereo_buf[idx + 1] += ar;
                }
            }
        }
    }

    // Gentle soft limiting if combined voice + app + soundpad exceeds 0dBFS
    for s in stereo_buf.iter_mut() {
        if s.abs() > 0.95 {
            *s = s.tanh();
        }
    }
}

pub fn build_primary_stream(
    device: &Device,
    mixer: Arc<Mutex<AudioMixer>>,
    monitor_queue: Option<Arc<Mutex<VecDeque<f32>>>>,
    monitor_enabled: Arc<AtomicBool>,
    monitor_gain_bits: Arc<AtomicU32>,
    mic_queue: Option<Arc<Mutex<VecDeque<f32>>>>,
    mic_gain_bits: Arc<AtomicU32>,
    app_queue: Option<Arc<Mutex<VecDeque<f32>>>>,
    app_gain_bits: Arc<AtomicU32>,
) -> AppResult<(Stream, u32)> {
    let supported_cfg = device.default_output_config().map_err(|e| {
        AppError::AudioDevice(format!(
            "{}: {e}",
            tr("Configuração de saída inválida", "Invalid output configuration")
        ))
    })?;

    let sample_rate = supported_cfg.sample_rate().0;
    let channels = supported_cfg.channels() as usize;
    let sample_format = supported_cfg.sample_format();
    let config: StreamConfig = supported_cfg.into();

    let err_fn = |err| {
        eprintln!("[Vortex Audio] Aviso no stream de saída principal: {err}");
    };

    let stream = match sample_format {
        SampleFormat::F32 => {
            let mut stereo_buf = Vec::<f32>::with_capacity(4096);
            let mut monitor_buf = Vec::<f32>::with_capacity(4096);
            device
                .build_output_stream(
                    &config,
                    move |data: &mut [f32], _: &cpal::OutputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        render_primary_block(
                            frames,
                            sample_rate,
                            &mixer,
                            &monitor_queue,
                            &monitor_enabled,
                            &monitor_gain_bits,
                            &mic_queue,
                            &mic_gain_bits,
                            &app_queue,
                            &app_gain_bits,
                            &mut stereo_buf,
                            &mut monitor_buf,
                        );
                        write_stereo_to_device_channels_f32(&stereo_buf, data, channels);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao iniciar stream F32", "Failed to start F32 stream"))))?
        }
        SampleFormat::I16 => {
            let mut stereo_buf = Vec::<f32>::with_capacity(4096);
            let mut monitor_buf = Vec::<f32>::with_capacity(4096);
            device
                .build_output_stream(
                    &config,
                    move |data: &mut [i16], _: &cpal::OutputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        render_primary_block(
                            frames,
                            sample_rate,
                            &mixer,
                            &monitor_queue,
                            &monitor_enabled,
                            &monitor_gain_bits,
                            &mic_queue,
                            &mic_gain_bits,
                            &app_queue,
                            &app_gain_bits,
                            &mut stereo_buf,
                            &mut monitor_buf,
                        );
                        write_stereo_to_device_channels_i16(&stereo_buf, data, channels);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao iniciar stream I16", "Failed to start I16 stream"))))?
        }
        SampleFormat::I32 => {
            let mut stereo_buf = Vec::<f32>::with_capacity(4096);
            let mut monitor_buf = Vec::<f32>::with_capacity(4096);
            device
                .build_output_stream(
                    &config,
                    move |data: &mut [i32], _: &cpal::OutputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        render_primary_block(
                            frames,
                            sample_rate,
                            &mixer,
                            &monitor_queue,
                            &monitor_enabled,
                            &monitor_gain_bits,
                            &mic_queue,
                            &mic_gain_bits,
                            &app_queue,
                            &app_gain_bits,
                            &mut stereo_buf,
                            &mut monitor_buf,
                        );
                        write_stereo_to_device_channels_i32(&stereo_buf, data, channels);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao iniciar stream I32", "Failed to start I32 stream"))))?
        }
        SampleFormat::U16 => {
            let mut stereo_buf = Vec::<f32>::with_capacity(4096);
            let mut monitor_buf = Vec::<f32>::with_capacity(4096);
            device
                .build_output_stream(
                    &config,
                    move |data: &mut [u16], _: &cpal::OutputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        render_primary_block(
                            frames,
                            sample_rate,
                            &mixer,
                            &monitor_queue,
                            &monitor_enabled,
                            &monitor_gain_bits,
                            &mic_queue,
                            &mic_gain_bits,
                            &app_queue,
                            &app_gain_bits,
                            &mut stereo_buf,
                            &mut monitor_buf,
                        );
                        write_stereo_to_device_channels_u16(&stereo_buf, data, channels);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Falha ao iniciar stream U16", "Failed to start U16 stream"))))?
        }
        other => {
            return Err(AppError::AudioDevice(format!(
                "{}: {other:?}",
                tr("Formato de amostra do dispositivo não suportado", "Unsupported device sample format")
            )))
        }
    };

    stream.play().map_err(|e| {
        AppError::AudioDevice(format!(
            "{}: {e}",
            tr("Não foi possível ativar stream", "Could not start audio stream")
        ))
    })?;

    Ok((stream, sample_rate))
}

/// Pops `out_frames` stereo frames from `monitor_queue`, resampling linearly if `src_sr != dst_sr`,
/// and applies independent local headphone monitor gain (`monitor_gain_bits`).
#[inline]
fn pull_resampled_stereo(
    queue: &Arc<Mutex<VecDeque<f32>>>,
    monitor_gain_bits: &Arc<AtomicU32>,
    src_sr: u32,
    dst_sr: u32,
    frac_pos: &mut f64,
    prev_frame: &mut (f32, f32),
    out_stereo: &mut Vec<f32>,
    out_frames: usize,
) {
    out_stereo.resize(out_frames * 2, 0.0);
    out_stereo.fill(0.0);

    let Some(mut q) = queue.try_lock() else {
        return;
    };

    if src_sr == dst_sr {
        for f in 0..out_frames {
            out_stereo[f * 2] = q.pop_front().unwrap_or(0.0);
            out_stereo[f * 2 + 1] = q.pop_front().unwrap_or(0.0);
        }
    } else {
        let step = (src_sr as f64) / (dst_sr.max(1) as f64);
        for f in 0..out_frames {
            while *frac_pos >= 1.0 {
                if q.len() >= 2 {
                    let l = q.pop_front().unwrap_or(0.0);
                    let r = q.pop_front().unwrap_or(0.0);
                    *prev_frame = (l, r);
                } else {
                    *prev_frame = (0.0, 0.0);
                }
                *frac_pos -= 1.0;
            }
            let next_l = q.get(0).copied().unwrap_or(0.0);
            let next_r = q.get(1).copied().unwrap_or(0.0);
            let t = *frac_pos as f32;
            out_stereo[f * 2] = prev_frame.0 + (next_l - prev_frame.0) * t;
            out_stereo[f * 2 + 1] = prev_frame.1 + (next_r - prev_frame.1) * t;
            *frac_pos += step;
        }
    }

    drop(q);
    let _ = monitor_gain_bits;
}

pub fn build_monitor_stream(
    device: &Device,
    monitor_queue: Arc<Mutex<VecDeque<f32>>>,
    monitor_gain_bits: Arc<AtomicU32>,
    source_sample_rate: u32,
) -> AppResult<Stream> {
    let supported_cfg = device.default_output_config().map_err(|e| {
        AppError::AudioDevice(format!(
            "{}: {e}",
            tr("Configuração de monitoramento inválida", "Invalid monitor configuration")
        ))
    })?;

    let dst_sr = supported_cfg.sample_rate().0;
    let channels = supported_cfg.channels() as usize;
    let sample_format = supported_cfg.sample_format();
    let config: StreamConfig = supported_cfg.into();

    let err_fn = |err| {
        eprintln!("[Vortex Audio] Aviso no stream de monitoramento: {err}");
    };

    let stream = match sample_format {
        SampleFormat::F32 => {
            let mut stereo_buf = Vec::<f32>::with_capacity(4096);
            let mut frac_pos = 0.0f64;
            let mut prev_frame = (0.0f32, 0.0f32);
            device
                .build_output_stream(
                    &config,
                    move |data: &mut [f32], _: &cpal::OutputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        pull_resampled_stereo(
                            &monitor_queue,
                            &monitor_gain_bits,
                            source_sample_rate,
                            dst_sr,
                            &mut frac_pos,
                            &mut prev_frame,
                            &mut stereo_buf,
                            frames,
                        );
                        write_stereo_to_device_channels_f32(&stereo_buf, data, channels);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Erro no stream de monitoramento F32", "Monitor F32 stream error"))))?
        }
        SampleFormat::I16 => {
            let mut stereo_buf = Vec::<f32>::with_capacity(4096);
            let mut frac_pos = 0.0f64;
            let mut prev_frame = (0.0f32, 0.0f32);
            device
                .build_output_stream(
                    &config,
                    move |data: &mut [i16], _: &cpal::OutputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        pull_resampled_stereo(
                            &monitor_queue,
                            &monitor_gain_bits,
                            source_sample_rate,
                            dst_sr,
                            &mut frac_pos,
                            &mut prev_frame,
                            &mut stereo_buf,
                            frames,
                        );
                        write_stereo_to_device_channels_i16(&stereo_buf, data, channels);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Erro no stream de monitoramento I16", "Monitor I16 stream error"))))?
        }
        SampleFormat::I32 => {
            let mut stereo_buf = Vec::<f32>::with_capacity(4096);
            let mut frac_pos = 0.0f64;
            let mut prev_frame = (0.0f32, 0.0f32);
            device
                .build_output_stream(
                    &config,
                    move |data: &mut [i32], _: &cpal::OutputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        pull_resampled_stereo(
                            &monitor_queue,
                            &monitor_gain_bits,
                            source_sample_rate,
                            dst_sr,
                            &mut frac_pos,
                            &mut prev_frame,
                            &mut stereo_buf,
                            frames,
                        );
                        write_stereo_to_device_channels_i32(&stereo_buf, data, channels);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Erro no stream de monitoramento I32", "Monitor I32 stream error"))))?
        }
        SampleFormat::U16 => {
            let mut stereo_buf = Vec::<f32>::with_capacity(4096);
            let mut frac_pos = 0.0f64;
            let mut prev_frame = (0.0f32, 0.0f32);
            device
                .build_output_stream(
                    &config,
                    move |data: &mut [u16], _: &cpal::OutputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        pull_resampled_stereo(
                            &monitor_queue,
                            &monitor_gain_bits,
                            source_sample_rate,
                            dst_sr,
                            &mut frac_pos,
                            &mut prev_frame,
                            &mut stereo_buf,
                            frames,
                        );
                        write_stereo_to_device_channels_u16(&stereo_buf, data, channels);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Erro no stream de monitoramento U16", "Monitor U16 stream error"))))?
        }
        other => {
            return Err(AppError::AudioDevice(format!(
                "{}: {other:?}",
                tr("Formato de monitoramento não suportado", "Unsupported monitor format")
            )))
        }
    };

    stream.play().map_err(|e| {
        AppError::AudioDevice(format!(
            "{}: {e}",
            tr("Erro ao tocar monitoramento", "Failed to start monitor playback")
        ))
    })?;
    Ok(stream)
}

/// Captures live audio from a physical microphone and pushes stereo frames (resampled to `target_sr`)
/// into `mic_queue` for mixing into VB-CABLE Input.
pub fn build_mic_input_stream(
    device: &Device,
    mic_queue: Arc<Mutex<VecDeque<f32>>>,
    target_sr: u32,
) -> AppResult<Stream> {
    let supported_cfg = device.default_input_config().map_err(|e| {
        AppError::AudioDevice(format!(
            "{}: {e}",
            tr("Configuração do microfone inválida", "Invalid microphone configuration")
        ))
    })?;

    let src_sr = supported_cfg.sample_rate().0;
    let channels = supported_cfg.channels() as usize;
    let sample_format = supported_cfg.sample_format();
    let config: StreamConfig = supported_cfg.into();

    let err_fn = |err| {
        eprintln!("[Vortex Audio] Aviso na captura do microfone: {err}");
    };

    let push_stereo_frames =
        move |stereo_in: &[f32], q_arc: &Arc<Mutex<VecDeque<f32>>>| {
            let Some(mut q) = q_arc.try_lock() else {
                return;
            };
            // Keep mic latency very low (~90ms max)
            let max_mic_samples = ((target_sr as usize) * 90 / 1000).max(1024) * 2;
            if q.len() > max_mic_samples {
                let excess = q.len() - max_mic_samples / 2;
                let drain_even = excess - (excess % 2);
                q.drain(..drain_even);
            }

            if src_sr == target_sr {
                q.extend(stereo_in.iter().copied());
                return;
            }

            let in_frames = stereo_in.len() / 2;
            if in_frames == 0 {
                return;
            }
            let out_frames =
                ((in_frames as f64) * (target_sr as f64) / (src_sr.max(1) as f64)).round() as usize;
            let ratio = (in_frames as f64) / (out_frames.max(1) as f64);

            for i in 0..out_frames {
                let pos = (i as f64) * ratio;
                let idx0 = (pos.floor() as usize).min(in_frames - 1);
                let idx1 = (idx0 + 1).min(in_frames - 1);
                let frac = (pos - idx0 as f64) as f32;
                let l = stereo_in[idx0 * 2] * (1.0 - frac) + stereo_in[idx1 * 2] * frac;
                let r = stereo_in[idx0 * 2 + 1] * (1.0 - frac) + stereo_in[idx1 * 2 + 1] * frac;
                q.push_back(l);
                q.push_back(r);
            }
        };

    let stream = match sample_format {
        SampleFormat::F32 => {
            let mut stereo_tmp = Vec::<f32>::with_capacity(2048);
            device
                .build_input_stream(
                    &config,
                    move |data: &[f32], _: &cpal::InputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        stereo_tmp.clear();
                        stereo_tmp.reserve(frames * 2);
                        for f in 0..frames {
                            let l = data[f * channels];
                            let r = if channels >= 2 { data[f * channels + 1] } else { l };
                            stereo_tmp.push(l);
                            stereo_tmp.push(r);
                        }
                        push_stereo_frames(&stereo_tmp, &mic_queue);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Erro ao abrir microfone F32", "Failed to open microphone F32"))))?
        }
        SampleFormat::I16 => {
            let mut stereo_tmp = Vec::<f32>::with_capacity(2048);
            device
                .build_input_stream(
                    &config,
                    move |data: &[i16], _: &cpal::InputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        stereo_tmp.clear();
                        stereo_tmp.reserve(frames * 2);
                        for f in 0..frames {
                            let l = data[f * channels] as f32 / 32768.0;
                            let r = if channels >= 2 {
                                data[f * channels + 1] as f32 / 32768.0
                            } else {
                                l
                            };
                            stereo_tmp.push(l);
                            stereo_tmp.push(r);
                        }
                        push_stereo_frames(&stereo_tmp, &mic_queue);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Erro ao abrir microfone I16", "Failed to open microphone I16"))))?
        }
        SampleFormat::I32 => {
            let mut stereo_tmp = Vec::<f32>::with_capacity(2048);
            device
                .build_input_stream(
                    &config,
                    move |data: &[i32], _: &cpal::InputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        stereo_tmp.clear();
                        stereo_tmp.reserve(frames * 2);
                        for f in 0..frames {
                            let l = data[f * channels] as f32 / 2147483648.0;
                            let r = if channels >= 2 {
                                data[f * channels + 1] as f32 / 2147483648.0
                            } else {
                                l
                            };
                            stereo_tmp.push(l);
                            stereo_tmp.push(r);
                        }
                        push_stereo_frames(&stereo_tmp, &mic_queue);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Erro ao abrir microfone I32", "Failed to open microphone I32"))))?
        }
        SampleFormat::U16 => {
            let mut stereo_tmp = Vec::<f32>::with_capacity(2048);
            device
                .build_input_stream(
                    &config,
                    move |data: &[u16], _: &cpal::InputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        stereo_tmp.clear();
                        stereo_tmp.reserve(frames * 2);
                        for f in 0..frames {
                            let l = (data[f * channels] as f32 / 32768.0) - 1.0;
                            let r = if channels >= 2 {
                                (data[f * channels + 1] as f32 / 32768.0) - 1.0
                            } else {
                                l
                            };
                            stereo_tmp.push(l);
                            stereo_tmp.push(r);
                        }
                        push_stereo_frames(&stereo_tmp, &mic_queue);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("{}: {e}", tr("Erro ao abrir microfone U16", "Failed to open microphone U16"))))?
        }
        other => {
            return Err(AppError::AudioDevice(format!(
                "{}: {other:?}",
                tr("Formato do microfone não suportado", "Unsupported microphone format")
            )))
        }
    };

    stream.play().map_err(|e| {
        AppError::AudioDevice(format!(
            "{}: {e}",
            tr("Erro ao iniciar captura do microfone", "Failed to start microphone capture")
        ))
    })?;
    Ok(stream)
}

#[inline]
fn write_stereo_to_device_channels_f32(stereo_in: &[f32], out: &mut [f32], channels: usize) {
    let frames = stereo_in.len() / 2;
    if channels == 2 && out.len() == stereo_in.len() {
        out.copy_from_slice(stereo_in);
    } else if channels == 1 {
        for f in 0..frames {
            out[f] = (stereo_in[f * 2] + stereo_in[f * 2 + 1]) * 0.5;
        }
    } else if channels >= 2 {
        for f in 0..frames {
            out[f * channels] = stereo_in[f * 2];
            out[f * channels + 1] = stereo_in[f * 2 + 1];
            for c in 2..channels {
                out[f * channels + c] = 0.0;
            }
        }
    }
}

#[inline]
fn write_stereo_to_device_channels_i16(stereo_in: &[f32], out: &mut [i16], channels: usize) {
    let frames = stereo_in.len() / 2;
    for f in 0..frames {
        let l = (stereo_in[f * 2].clamp(-1.0, 1.0) * 32767.0) as i16;
        let r = (stereo_in[f * 2 + 1].clamp(-1.0, 1.0) * 32767.0) as i16;
        if channels == 1 {
            out[f] = ((l as i32 + r as i32) / 2) as i16;
        } else if channels >= 2 {
            out[f * channels] = l;
            out[f * channels + 1] = r;
            for c in 2..channels {
                out[f * channels + c] = 0;
            }
        }
    }
}

#[inline]
fn write_stereo_to_device_channels_i32(stereo_in: &[f32], out: &mut [i32], channels: usize) {
    let frames = stereo_in.len() / 2;
    for f in 0..frames {
        let l = (stereo_in[f * 2].clamp(-1.0, 1.0) * 2147483647.0) as i32;
        let r = (stereo_in[f * 2 + 1].clamp(-1.0, 1.0) * 2147483647.0) as i32;
        if channels == 1 {
            out[f] = ((l as i64 + r as i64) / 2) as i32;
        } else if channels >= 2 {
            out[f * channels] = l;
            out[f * channels + 1] = r;
            for c in 2..channels {
                out[f * channels + c] = 0;
            }
        }
    }
}

#[inline]
fn write_stereo_to_device_channels_u16(stereo_in: &[f32], out: &mut [u16], channels: usize) {
    let frames = stereo_in.len() / 2;
    for f in 0..frames {
        let l = ((stereo_in[f * 2].clamp(-1.0, 1.0) + 1.0) * 32767.5) as u16;
        let r = ((stereo_in[f * 2 + 1].clamp(-1.0, 1.0) + 1.0) * 32767.5) as u16;
        if channels == 1 {
            out[f] = ((l as u32 + r as u32) / 2) as u16;
        } else if channels >= 2 {
            out[f * channels] = l;
            out[f * channels + 1] = r;
            for c in 2..channels {
                out[f * channels + c] = 32768;
            }
        }
    }
}
