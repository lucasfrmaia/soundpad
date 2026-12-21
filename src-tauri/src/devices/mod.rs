use cpal::traits::{DeviceTrait, HostTrait};
use serde::{Deserialize, Serialize};

use crate::errors::{AppError, AppResult};
use crate::i18n::{is_en, tr};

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
    #[serde(default)]
    pub windows_listen_conflict: bool,
    #[serde(default)]
    pub windows_listen_mic_name: Option<String>,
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

    let devices_iter = host.output_devices().map_err(|e| {
        AppError::AudioDevice(if is_en() {
            format!("Failed to list output devices: {e}")
        } else {
            format!("Falha ao enumerar dispositivos de saída: {e}")
        })
    })?;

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

    let devices_iter = host.input_devices().map_err(|e| {
        AppError::AudioDevice(if is_en() {
            format!("Failed to list input microphones: {e}")
        } else {
            format!("Falha ao enumerar microfones de entrada: {e}")
        })
    })?;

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
    let windows_listen_mic_name = if cable_input.is_some() {
        detect_windows_listen_to_vb_cable()
    } else {
        None
    };
    let windows_listen_conflict = windows_listen_mic_name.is_some();

    let (detected, diagnostic_message) = if let Some(ref cable) = cable_input {
        (
            true,
            if is_en() {
                format!(
                    "VB-CABLE detected ({} @ {} Hz). Select 'CABLE Input' below and set Windows/Discord/Recorder to use 'CABLE Output (VB-Audio Virtual Cable)' as your Microphone.",
                    cable.name, cable.sample_rate
                )
            } else {
                format!(
                    "VB-CABLE detectado ({} @ {} Hz). Selecione 'CABLE Input' abaixo e configure o Windows/Discord/Gravador para usar 'CABLE Output (VB-Audio Virtual Cable)' como Microfone.",
                    cable.name, cable.sample_rate
                )
            },
        )
    } else {
        (
            false,
            tr(
                "Driver VB-CABLE (CABLE Input) não encontrado no sistema. Você pode reproduzir no dispositivo padrão ou instalar o VB-CABLE para rotear o áudio para o microfone virtual.",
                "VB-CABLE driver (CABLE Input) was not found on this system. You can play on your default device or install VB-CABLE to route audio into the virtual microphone.",
            )
            .to_string(),
        )
    };

    Ok(VbCableStatus {
        detected,
        cable_input_device: cable_input,
        default_output_device: default_output,
        diagnostic_message,
        windows_listen_conflict,
        windows_listen_mic_name,
    })
}

/// Checks via Windows Core Audio (WASAPI `IPropertyStore`) whether any active physical
/// recording device currently has Windows "Listen to this device" ("Escutar o dispositivo")
/// enabled and pointing to a VB-CABLE render endpoint (`CABLE Input`).
///
/// When true, Vortex Soundpad automatically suppresses its internal microphone passthrough
/// so the user's voice is never sent twice into `CABLE Input`.
pub fn detect_windows_listen_to_vb_cable() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        win_listen::detect_listen_conflict()
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

#[cfg(target_os = "windows")]
mod win_listen {
    use super::is_vb_cable_device_name;
    use std::collections::HashSet;
    use windows::core::{GUID, PWSTR};
    use windows::Win32::Media::Audio::{
        eCapture, eConsole, eRender, IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator,
        DEVICE_STATE_ACTIVE,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED, STGM_READ,
    };
    use windows::Win32::System::Variant::{VT_BOOL, VT_LPWSTR};
    use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, PROPERTYKEY};

    // PKEY_Device_FriendlyName: {a45c254e-df1c-4efd-8020-67d146a850e0}, 14
    const PKEY_DEVICE_FRIENDLY_NAME: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0),
        pid: 14,
    };

    // Windows Audio Endpoint "Listen to this device" target endpoint ID:
    // {24dbb0fc-9311-4b3d-9cf0-18ff155639d4}, 0
    const PKEY_LISTEN_TARGET: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0x24dbb0fc_9311_4b3d_9cf0_18ff155639d4),
        pid: 0,
    };

    // Windows Audio Endpoint "Listen to this device" enabled boolean:
    // {24dbb0fc-9311-4b3d-9cf0-18ff155639d4}, 1
    const PKEY_LISTEN_ENABLED: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0x24dbb0fc_9311_4b3d_9cf0_18ff155639d4),
        pid: 1,
    };

    unsafe fn get_device_id(device: &IMMDevice) -> Option<String> {
        let pwstr = device.GetId().ok()?;
        let s = pwstr.to_string().ok();
        CoTaskMemFree(Some(pwstr.0 as *const std::ffi::c_void));
        s
    }

    unsafe fn read_prop_string(store: &IPropertyStore, key: &PROPERTYKEY) -> Option<String> {
        let pv = store.GetValue(key).ok()?;
        let raw = &*pv.as_raw();
        if raw.Anonymous.Anonymous.vt == VT_LPWSTR.0 {
            let ptr = raw.Anonymous.Anonymous.Anonymous.pwszVal;
            if !ptr.is_null() {
                return PWSTR(ptr).to_string().ok();
            }
        }
        None
    }

    unsafe fn read_prop_bool(store: &IPropertyStore, key: &PROPERTYKEY) -> bool {
        let Ok(pv) = store.GetValue(key) else {
            return false;
        };
        let raw = &*pv.as_raw();
        if raw.Anonymous.Anonymous.vt == VT_BOOL.0 {
            return raw.Anonymous.Anonymous.Anonymous.boolVal != 0;
        }
        false
    }

    pub fn detect_listen_conflict() -> Option<String> {
        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let did_init = hr.is_ok();

            let result = detect_inner();

            if did_init {
                CoUninitialize();
            }
            result
        }
    }

    unsafe fn detect_inner() -> Option<String> {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;

        // 1. Collect all active VB-CABLE render endpoint IDs (e.g., CABLE Input)
        let mut vb_render_ids: HashSet<String> = HashSet::new();
        if let Ok(render_coll) = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) {
            let count = render_coll.GetCount().unwrap_or(0);
            for i in 0..count {
                if let Ok(dev) = render_coll.Item(i) {
                    if let Ok(store) = dev.OpenPropertyStore(STGM_READ) {
                        if let Some(name) = read_prop_string(&store, &PKEY_DEVICE_FRIENDLY_NAME) {
                            if is_vb_cable_device_name(&name) {
                                if let Some(id) = get_device_id(&dev) {
                                    vb_render_ids.insert(id.to_lowercase());
                                }
                            }
                        }
                    }
                }
            }
        }

        if vb_render_ids.is_empty() {
            return None;
        }

        // Check if Windows default playback device itself is VB-CABLE
        let default_render_is_vb = enumerator
            .GetDefaultAudioEndpoint(eRender, eConsole)
            .ok()
            .and_then(|d| get_device_id(&d))
            .map(|id| vb_render_ids.contains(&id.to_lowercase()))
            .unwrap_or(false);

        // 2. Inspect all active Capture endpoints (physical microphones)
        let capture_coll = enumerator
            .EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE)
            .ok()?;
        let cap_count = capture_coll.GetCount().unwrap_or(0);

        for i in 0..cap_count {
            let Ok(dev) = capture_coll.Item(i) else {
                continue;
            };
            let Ok(store) = dev.OpenPropertyStore(STGM_READ) else {
                continue;
            };

            let friendly_name = read_prop_string(&store, &PKEY_DEVICE_FRIENDLY_NAME)
                .unwrap_or_else(|| crate::i18n::tr("Microfone", "Microphone").to_string());

            // Skip CABLE Output itself (we only check physical mics forwarding INTO CABLE Input)
            if is_vb_cable_device_name(&friendly_name) {
                continue;
            }

            if !read_prop_bool(&store, &PKEY_LISTEN_ENABLED) {
                continue;
            }

            let target_id = read_prop_string(&store, &PKEY_LISTEN_TARGET)
                .map(|s| s.trim().to_lowercase())
                .unwrap_or_default();

            let routes_to_vb = if target_id.is_empty() {
                default_render_is_vb
            } else {
                vb_render_ids.contains(&target_id)
            };

            if routes_to_vb {
                return Some(friendly_name);
            }
        }

        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_detect_windows_listen_runs_without_panic() {
        let detected = detect_windows_listen_to_vb_cable();
        println!("Detected Windows Listen -> VB-CABLE mic: {:?}", detected);
    }
}
