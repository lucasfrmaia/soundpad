use cpal::traits::{DeviceTrait, HostTrait};
use serde::{Deserialize, Serialize};

use crate::errors::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    pub is_vb_cable: bool,
    pub sample_rate: u32,
    pub channels: u16,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VbCableStatus {
    pub detected: bool,
    pub cable_input_device: Option<AudioDeviceInfo>,
    pub default_output_device: Option<AudioDeviceInfo>,
    pub diagnostic_message: String,
}

pub fn is_vb_cable_device_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.contains("cable input")
        || lower.contains("cable output")
        || lower.contains("vb-audio")
        || lower.contains("vb-cable")
}

pub fn enumerate_output_devices() -> AppResult<Vec<AudioDeviceInfo>> {
    let host = cpal::default_host();
    let default_name = host
        .default_output_device()
        .and_then(|d| d.name().ok());

    let devices_iter = host
        .output_devices()
        .map_err(|e| AppError::AudioDevice(format!("Falha ao enumerar dispositivos de saída: {e}")))?;

    let mut result = Vec::new();
    for dev in devices_iter {
        if let Ok(name) = dev.name() {
            let is_vb_cable = is_vb_cable_device_name(&name);
            let is_default = default_name.as_deref() == Some(name.as_str());

            let (sample_rate, channels, status) = match dev.default_output_config() {
                Ok(cfg) => (cfg.sample_rate().0, cfg.channels(), "ready".to_string()),
                Err(err) => (48000, 2, format!("warning: {err}")),
            };

            result.push(AudioDeviceInfo {
                id: name.clone(),
                name,
                is_default,
                is_vb_cable,
                sample_rate,
                channels,
                status,
            });
        }
    }

    // Sort: VB-CABLE first, then default, then alphabetical
    result.sort_by(|a, b| {
        b.is_vb_cable
            .cmp(&a.is_vb_cable)
            .then_with(|| b.is_default.cmp(&a.is_default))
            .then_with(|| a.name.cmp(&b.name))
    });

    Ok(result)
}

pub fn enumerate_input_devices() -> AppResult<Vec<AudioDeviceInfo>> {
    let host = cpal::default_host();
    let default_name = host
        .default_input_device()
        .and_then(|d| d.name().ok());

    let devices_iter = host
        .input_devices()
        .map_err(|e| AppError::AudioDevice(format!("Falha ao enumerar microfones de entrada: {e}")))?;

    let mut result = Vec::new();
    for dev in devices_iter {
        if let Ok(name) = dev.name() {
            let is_vb_cable = is_vb_cable_device_name(&name);
            let is_default = default_name.as_deref() == Some(name.as_str());

            let (sample_rate, channels, status) = match dev.default_input_config() {
                Ok(cfg) => (cfg.sample_rate().0, cfg.channels(), "ready".to_string()),
                Err(err) => (48000, 1, format!("warning: {err}")),
            };

            result.push(AudioDeviceInfo {
                id: name.clone(),
                name,
                is_default,
                is_vb_cable,
                sample_rate,
                channels,
                status,
            });
        }
    }

    // Sort: non-VB-CABLE physical mics first (default physical mic first), VB-CABLE last
    result.sort_by(|a, b| {
        a.is_vb_cable
            .cmp(&b.is_vb_cable)
            .then_with(|| b.is_default.cmp(&a.is_default))
            .then_with(|| a.name.cmp(&b.name))
    });

    Ok(result)
}

pub fn inspect_vb_cable_status() -> AppResult<VbCableStatus> {
    let devices = enumerate_output_devices()?;
    let cable_input = devices.iter().find(|d| d.is_vb_cable).cloned();
    let default_output = devices.iter().find(|d| d.is_default).cloned();

    let (detected, diagnostic_message) = if let Some(ref cable) = cable_input {
        (
            true,
            format!(
                "VB-CABLE detectado ({} @ {} Hz). Selecione 'CABLE Input' abaixo e configure o Windows/Discord/Gravador para usar 'CABLE Output (VB-Audio Virtual Cable)' como Microfone.",
                cable.name, cable.sample_rate
            ),
        )
    } else {
        (
            false,
            "Driver VB-CABLE (CABLE Input) não encontrado no sistema. Você pode reproduzir no dispositivo padrão ou instalar o VB-CABLE para rotear o áudio para o microfone virtual.".to_string(),
        )
    };

    Ok(VbCableStatus {
        detected,
        cable_input_device: cable_input,
        default_output_device: default_output,
        diagnostic_message,
    })
}
