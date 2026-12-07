use cpal::traits::{DeviceTrait, HostTrait};
use serde::{Deserialize, Serialize};

use crate::errors::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    pub sample_rate: u32,
    pub channels: u16,
    pub status: String,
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
            let is_default = default_name.as_deref() == Some(name.as_str());

            let (sample_rate, channels, status) = match dev.default_output_config() {
                Ok(cfg) => (cfg.sample_rate().0, cfg.channels(), "ready".to_string()),
                Err(err) => (48000, 2, format!("warning: {err}")),
            };

            result.push(AudioDeviceInfo {
                id: name.clone(),
                name,
                is_default,
                sample_rate,
                channels,
                status,
            });
        }
    }

    // Sort: Windows default output device first, then alphabetical
    result.sort_by(|a, b| {
        b.is_default
            .cmp(&a.is_default)
            .then_with(|| a.name.cmp(&b.name))
    });

    Ok(result)
}
