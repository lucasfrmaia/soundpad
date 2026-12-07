use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Device, SampleFormat, Stream, StreamConfig};
use parking_lot::Mutex;

use crate::audio::apo_bridge::ApoSharedBusWriter;
use crate::audio::mixer::AudioMixer;
use crate::errors::{AppError, AppResult};

/// Finds local headphone/speaker playback device for monitoring and clocking the Capture APO host.
pub fn find_headphone_output_device(device_name: Option<&str>) -> AppResult<(Device, String)> {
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

    let default_dev = host.default_output_device().ok_or_else(|| {
        AppError::AudioDevice(
            "Nenhum dispositivo de saída de áudio encontrado no Windows".into(),
        )
    })?;
    let name = default_dev
        .name()
        .unwrap_or_else(|_| "Dispositivo Padrão".into());
    Ok((default_dev, name))
}

/// Renders one block in native Capture APO Plug-and-Play mode:
/// - Pushes Soundpad + App Mic audio into Global\VortexSoundpadApoBusV1 (injected into real physical mic)
/// - Writes ONLY Soundpad audio scaled by `monitor_gain` to local headphones (or silence if monitoring off).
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
    soundpad_buf: &mut Vec<f32>,
    apo_buf: &mut Vec<f32>,
) {
    soundpad_buf.resize(frames * 2, 0.0);
    soundpad_buf.fill(0.0);

    if let Some(mut m) = mixer.try_lock() {
        m.render_stereo_block(soundpad_buf);
    }

    apo_buf.clear();
    apo_buf.extend_from_slice(soundpad_buf);

    // Mix live captured App Mic audio (e.g. Opera/Spotify) into APO bus ONLY (never into headphones!)
    if let Some(ref aq) = app_queue {
        let app_gain = f32::from_bits(app_gain_bits.load(Ordering::Relaxed)).clamp(0.0, 2.0);
        if app_gain > 0.001 {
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

    // Apply local headphone monitoring toggle & independent monitor volume (Soundpad audio only)
    if !monitor_enabled.load(Ordering::Relaxed) {
        soundpad_buf.fill(0.0);
    } else {
        let gain = f32::from_bits(monitor_gain_bits.load(Ordering::Relaxed)).clamp(0.0, 2.0);
        if gain <= 0.001 {
            soundpad_buf.fill(0.0);
        } else if (gain - 1.0).abs() > 0.001 {
            for s in soundpad_buf.iter_mut() {
                let scaled = *s * gain;
                *s = if scaled.abs() > 0.95 {
                    scaled.tanh()
                } else {
                    scaled
                };
            }
        }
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
    let supported_cfg = device
        .default_output_config()
        .map_err(|e| AppError::AudioDevice(format!("Configuração de saída de áudio inválida: {e}")))?;

    let sample_rate = supported_cfg.sample_rate().0;
    let channels = supported_cfg.channels() as usize;
    let sample_format = supported_cfg.sample_format();
    let config: StreamConfig = supported_cfg.into();

    let err_fn = |err| {
        eprintln!("[Vortex APO] Aviso no stream de áudio: {err}");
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
                .map_err(|e| AppError::AudioDevice(format!("Falha ao iniciar stream F32: {e}")))?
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
                .map_err(|e| AppError::AudioDevice(format!("Falha ao iniciar stream I16: {e}")))?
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
                .map_err(|e| AppError::AudioDevice(format!("Falha ao iniciar stream I32: {e}")))?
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
                .map_err(|e| AppError::AudioDevice(format!("Falha ao iniciar stream U16: {e}")))?
        }
        other => {
            return Err(AppError::AudioDevice(format!(
                "Formato de saída não suportado: {other:?}"
            )))
        }
    };

    stream
        .play()
        .map_err(|e| AppError::AudioDevice(format!("Não foi possível ativar stream: {e}")))?;

    Ok((stream, sample_rate))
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
