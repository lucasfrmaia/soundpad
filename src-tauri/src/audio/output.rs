use std::collections::VecDeque;
use std::sync::Arc;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Device, SampleFormat, Stream, StreamConfig};
use parking_lot::Mutex;

use crate::audio::mixer::AudioMixer;
use crate::errors::{AppError, AppResult};

pub fn find_output_device_by_name(device_name: Option<&str>) -> AppResult<(Device, String)> {
    let host = cpal::default_host();

    if let Some(target_name) = device_name {
        if !target_name.is_empty() && target_name != "default" {
            if let Ok(devices) = host.output_devices() {
                for dev in devices {
                    if let Ok(name) = dev.name() {
                        if name == target_name
                            || name.to_lowercase().contains(&target_name.to_lowercase())
                        {
                            return Ok((dev, name));
                        }
                    }
                }
            }
        }
    }

    let default_dev = host
        .default_output_device()
        .ok_or_else(|| AppError::AudioDevice("Nenhum dispositivo de saída de áudio encontrado no Windows".into()))?;
    let name = default_dev.name().unwrap_or_else(|_| "Dispositivo Padrão".into());
    Ok((default_dev, name))
}

pub fn build_primary_stream(
    device: &Device,
    mixer: Arc<Mutex<AudioMixer>>,
    monitor_queue: Option<Arc<Mutex<VecDeque<f32>>>>,
) -> AppResult<(Stream, u32)> {
    let supported_cfg = device
        .default_output_config()
        .map_err(|e| AppError::AudioDevice(format!("Configuração de saída inválida: {e}")))?;

    let sample_rate = supported_cfg.sample_rate().0;
    let channels = supported_cfg.channels() as usize;
    let sample_format = supported_cfg.sample_format();
    let config: StreamConfig = supported_cfg.into();

    let err_fn = |err| {
        eprintln!("[Vortex Audio] Aviso no stream de saída principal: {err}");
    };

    let stream = match sample_format {
        SampleFormat::F32 => {
            let mixer_clone = mixer.clone();
            let mon_clone = monitor_queue.clone();
            device
                .build_output_stream(
                    &config,
                    move |data: &mut [f32], _: &cpal::OutputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        let mut stereo_buf = vec![0.0f32; frames * 2];
                        if let Some(mut m) = mixer_clone.try_lock() {
                            m.render_stereo_block(&mut stereo_buf);
                        }
                        if let Some(ref mq) = mon_clone {
                            if let Some(mut q) = mq.try_lock() {
                                if q.len() < sample_rate as usize * 2 {
                                    q.extend(stereo_buf.iter().copied());
                                }
                            }
                        }
                        write_stereo_to_device_channels_f32(&stereo_buf, data, channels);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("Falha ao iniciar stream F32: {e}")))?
        }
        SampleFormat::I16 => {
            let mixer_clone = mixer.clone();
            let mon_clone = monitor_queue.clone();
            device
                .build_output_stream(
                    &config,
                    move |data: &mut [i16], _: &cpal::OutputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        let mut stereo_buf = vec![0.0f32; frames * 2];
                        if let Some(mut m) = mixer_clone.try_lock() {
                            m.render_stereo_block(&mut stereo_buf);
                        }
                        if let Some(ref mq) = mon_clone {
                            if let Some(mut q) = mq.try_lock() {
                                if q.len() < sample_rate as usize * 2 {
                                    q.extend(stereo_buf.iter().copied());
                                }
                            }
                        }
                        for f in 0..frames {
                            let l = (stereo_buf[f * 2].clamp(-1.0, 1.0) * 32767.0) as i16;
                            let r = (stereo_buf[f * 2 + 1].clamp(-1.0, 1.0) * 32767.0) as i16;
                            if channels == 1 {
                                data[f] = ((l as i32 + r as i32) / 2) as i16;
                            } else {
                                data[f * channels] = l;
                                data[f * channels + 1] = r;
                                for c in 2..channels {
                                    data[f * channels + c] = 0;
                                }
                            }
                        }
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| AppError::AudioDevice(format!("Falha ao iniciar stream I16: {e}")))?
        }
        _ => {
            return Err(AppError::AudioDevice(
                "Formato de amostra do dispositivo não suportado".into(),
            ))
        }
    };

    stream
        .play()
        .map_err(|e| AppError::AudioDevice(format!("Não foi possível ativar stream: {e}")))?;

    Ok((stream, sample_rate))
}

pub fn build_monitor_stream(
    device: &Device,
    monitor_queue: Arc<Mutex<VecDeque<f32>>>,
) -> AppResult<Stream> {
    let supported_cfg = device
        .default_output_config()
        .map_err(|e| AppError::AudioDevice(format!("Configuração de monitoramento inválida: {e}")))?;

    let channels = supported_cfg.channels() as usize;
    let sample_format = supported_cfg.sample_format();
    let config: StreamConfig = supported_cfg.into();

    let err_fn = |err| {
        eprintln!("[Vortex Audio] Aviso no stream de monitoramento: {err}");
    };

    let stream = match sample_format {
        SampleFormat::F32 => device
            .build_output_stream(
                &config,
                move |data: &mut [f32], _: &cpal::OutputCallbackInfo| {
                    let frames = data.len() / channels.max(1);
                    if let Some(mut q) = monitor_queue.try_lock() {
                        for f in 0..frames {
                            let l = q.pop_front().unwrap_or(0.0);
                            let r = q.pop_front().unwrap_or(0.0);
                            if channels == 1 {
                                data[f] = (l + r) * 0.5;
                            } else {
                                data[f * channels] = l;
                                data[f * channels + 1] = r;
                                for c in 2..channels {
                                    data[f * channels + c] = 0.0;
                                }
                            }
                        }
                    } else {
                        data.fill(0.0);
                    }
                },
                err_fn,
                None,
            )
            .map_err(|e| AppError::AudioDevice(format!("Erro no stream de monitoramento: {e}")))?,
        _ => {
            return Err(AppError::AudioDevice(
                "Monitoramento requer dispositivo F32 compatível".into(),
            ))
        }
    };

    stream
        .play()
        .map_err(|e| AppError::AudioDevice(format!("Erro ao tocar monitoramento: {e}")))?;
    Ok(stream)
}

#[inline]
fn write_stereo_to_device_channels_f32(stereo_in: &[f32], out: &mut [f32], channels: usize) {
    let frames = stereo_in.len() / 2;
    if channels == 2 {
        out.copy_from_slice(stereo_in);
    } else if channels == 1 {
        for f in 0..frames {
            out[f] = (stereo_in[f * 2] + stereo_in[f * 2 + 1]) * 0.5;
        }
    } else if channels > 2 {
        for f in 0..frames {
            out[f * channels] = stereo_in[f * 2];
            out[f * channels + 1] = stereo_in[f * 2 + 1];
            for c in 2..channels {
                out[f * channels + c] = 0.0;
            }
        }
    }
}
