use std::sync::atomic::{AtomicI32, AtomicI64, Ordering};
use std::time::{Duration, Instant};
use serde::{Deserialize, Serialize};

pub const VORTEX_APO_CLSID: &str = "{8F4C7B21-6E39-4D8A-9C15-3A2E5B7D9F01}";
pub const VORTEX_APO_MAGIC: u32 = 0x5654_5841; // "VTXA"
pub const VORTEX_APO_VERSION: u32 = 1;
pub const VORTEX_APO_RING_FRAMES: usize = 16384;
pub const VORTEX_APO_RING_MASK: usize = VORTEX_APO_RING_FRAMES - 1;

#[repr(C)]
pub struct VortexApoSharedBus {
    pub magic: u32,
    pub version: u32,
    pub apo_sample_rate: AtomicI32,
    pub apo_channels: AtomicI32,
    pub apo_heartbeat: AtomicI64,
    pub apo_active_instances: AtomicI32,
    pub producer_sample_rate: AtomicI32,
    pub producer_write_pos: AtomicI64,
    pub producer_heartbeat: AtomicI64,
    pub producer_active: AtomicI32,
    pub reserved: AtomicI32,
    pub ring_samples: [f32; VORTEX_APO_RING_FRAMES * 2],
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ApoRuntimeTelemetry {
    pub bus_connected: bool,
    pub apo_active_instances: u32,
    pub apo_sample_rate: u32,
    pub apo_channels: u32,
    pub apo_heartbeat: u64,
}

#[cfg(target_os = "windows")]
pub struct ApoSharedBusWriter {
    handle: windows::Win32::Foundation::HANDLE,
    ptr: *mut VortexApoSharedBus,
    last_connect_attempt: Option<Instant>,
}

#[cfg(target_os = "windows")]
unsafe impl Send for ApoSharedBusWriter {}

#[cfg(target_os = "windows")]
impl ApoSharedBusWriter {
    pub fn new() -> Self {
        let mut s = Self {
            handle: windows::Win32::Foundation::HANDLE(0),
            ptr: std::ptr::null_mut(),
            last_connect_attempt: None,
        };
        s.try_connect();
        s
    }

    pub fn is_connected(&self) -> bool {
        if self.ptr.is_null() {
            return false;
        }
        unsafe { (*self.ptr).magic == VORTEX_APO_MAGIC && (*self.ptr).version == VORTEX_APO_VERSION }
    }

    pub fn try_connect(&mut self) -> bool {
        if self.is_connected() {
            return true;
        }
        if let Some(last) = self.last_connect_attempt {
            if last.elapsed() < Duration::from_millis(300) {
                return false;
            }
        }
        self.last_connect_attempt = Some(Instant::now());
        self.close();

        use windows::core::PCWSTR;
        use windows::Win32::System::Memory::{
            MapViewOfFile, OpenFileMappingW, FILE_MAP_ALL_ACCESS,
        };

        let wide: Vec<u16> = "Global\\VortexSoundpadApoBusV1\0".encode_utf16().collect();
        unsafe {
            let Ok(h_map) = OpenFileMappingW(FILE_MAP_ALL_ACCESS.0, false, PCWSTR(wide.as_ptr()))
            else {
                return false;
            };
            let view = MapViewOfFile(
                h_map,
                FILE_MAP_ALL_ACCESS,
                0,
                0,
                std::mem::size_of::<VortexApoSharedBus>(),
            );
            if view.Value.is_null() {
                let _ = windows::Win32::Foundation::CloseHandle(h_map);
                return false;
            }
            let ptr = view.Value as *mut VortexApoSharedBus;
            if (*ptr).magic != VORTEX_APO_MAGIC || (*ptr).version != VORTEX_APO_VERSION {
                let _ = windows::Win32::System::Memory::UnmapViewOfFile(view);
                let _ = windows::Win32::Foundation::CloseHandle(h_map);
                return false;
            }
            self.handle = h_map;
            self.ptr = ptr;
            true
        }
    }

    pub fn push_stereo_block(&mut self, stereo_samples: &[f32], sample_rate: u32) {
        if !self.is_connected() && !self.try_connect() {
            return;
        }
        let frames = stereo_samples.len() / 2;
        if frames == 0 {
            return;
        }

        unsafe {
            let bus = &mut *self.ptr;
            bus.producer_sample_rate
                .store(sample_rate as i32, Ordering::Relaxed);
            let mut pos = bus.producer_write_pos.load(Ordering::Relaxed);
            for f in 0..frames {
                let idx = (pos as usize) & VORTEX_APO_RING_MASK;
                bus.ring_samples[idx * 2] = stereo_samples[f * 2];
                bus.ring_samples[idx * 2 + 1] = stereo_samples[f * 2 + 1];
                pos += 1;
            }
            bus.producer_active.store(1, Ordering::Relaxed);
            bus.producer_write_pos.store(pos, Ordering::Release);
            bus.producer_heartbeat.fetch_add(1, Ordering::Relaxed);
        }
    }

    pub fn set_idle(&self) {
        if !self.is_connected() {
            return;
        }
        unsafe {
            (*self.ptr).producer_active.store(0, Ordering::Release);
        }
    }

    pub fn telemetry(&mut self) -> ApoRuntimeTelemetry {
        if !self.is_connected() {
            self.last_connect_attempt = None;
            self.try_connect();
        }
        if !self.is_connected() {
            return ApoRuntimeTelemetry::default();
        }
        unsafe {
            let bus = &*self.ptr;
            ApoRuntimeTelemetry {
                bus_connected: true,
                apo_active_instances: bus.apo_active_instances.load(Ordering::Acquire).max(0) as u32,
                apo_sample_rate: bus.apo_sample_rate.load(Ordering::Acquire).max(0) as u32,
                apo_channels: bus.apo_channels.load(Ordering::Acquire).max(0) as u32,
                apo_heartbeat: bus.apo_heartbeat.load(Ordering::Acquire).max(0) as u64,
            }
        }
    }

    fn close(&mut self) {
        unsafe {
            if !self.ptr.is_null() {
                let _ = windows::Win32::System::Memory::UnmapViewOfFile(
                    windows::Win32::System::Memory::MEMORY_MAPPED_VIEW_ADDRESS {
                        Value: self.ptr as *mut std::ffi::c_void,
                    },
                );
                self.ptr = std::ptr::null_mut();
            }
            if self.handle.0 != 0 {
                let _ = windows::Win32::Foundation::CloseHandle(self.handle);
                self.handle = windows::Win32::Foundation::HANDLE(0);
            }
        }
    }
}

#[cfg(target_os = "windows")]
impl Drop for ApoSharedBusWriter {
    fn drop(&mut self) {
        self.set_idle();
        self.close();
    }
}

#[cfg(not(target_os = "windows"))]
pub struct ApoSharedBusWriter;

#[cfg(not(target_os = "windows"))]
impl ApoSharedBusWriter {
    pub fn new() -> Self {
        Self
    }
    pub fn push_stereo_block(&mut self, _stereo_samples: &[f32], _sample_rate: u32) {}
    pub fn set_idle(&self) {}
    pub fn telemetry(&mut self) -> ApoRuntimeTelemetry {
        ApoRuntimeTelemetry::default()
    }
}

/// Briefly opens a shared-mode WASAPI capture stream on `endpoint_id` (350ms) to wake
/// `audiodg.exe` and verify end-to-end that `vortex_capture_apo.dll` is loaded and
/// executing `APOProcess()` on that exact microphone.
pub fn probe_apo_on_endpoint(endpoint_id: &str) -> Result<(bool, ApoRuntimeTelemetry), String> {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = endpoint_id;
        return Err(crate::i18n::tr(
            "Capture APO requer Windows 10/11.",
            "Capture APO requires Windows 10/11.",
        )
        .into());
    }

    #[cfg(target_os = "windows")]
    {
        use windows::core::PCWSTR;
        use windows::Win32::Media::Audio::{
            IAudioClient, IMMDeviceEnumerator, MMDeviceEnumerator, AUDCLNT_SHAREMODE_SHARED,
        };
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
            COINIT_MULTITHREADED,
        };

        let mut writer = ApoSharedBusWriter::new();
        let before = writer.telemetry();

        let wide_id: Vec<u16> = endpoint_id
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();

        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let did_init = hr.is_ok();

            let probe_res: Result<(), String> = (|| {
                let enumerator: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| {
                        format!(
                            "{}: {e}",
                            crate::i18n::tr(
                                "Falha ao criar IMMDeviceEnumerator",
                                "Failed to create IMMDeviceEnumerator",
                            )
                        )
                    })?;
                let device = enumerator
                    .GetDevice(PCWSTR(wide_id.as_ptr()))
                    .map_err(|e| {
                        format!(
                            "{}: {e}",
                            crate::i18n::tr(
                                "Microfone não encontrado no Windows",
                                "Microphone not found in Windows",
                            )
                        )
                    })?;
                let client: IAudioClient = device
                    .Activate(CLSCTX_ALL, None)
                    .map_err(|e| {
                        format!(
                            "{}: {e}",
                            crate::i18n::tr(
                                "Falha ao ativar IAudioClient do microfone",
                                "Failed to activate microphone IAudioClient",
                            )
                        )
                    })?;
                let mix_fmt = client
                    .GetMixFormat()
                    .map_err(|e| {
                        format!(
                            "{}: {e}",
                            crate::i18n::tr("GetMixFormat falhou", "GetMixFormat failed")
                        )
                    })?;
                let init_res = client.Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    0,
                    500_000, // 50ms
                    0,
                    mix_fmt,
                    None,
                );
                CoTaskMemFree(Some(mix_fmt as *const std::ffi::c_void));
                init_res.map_err(|e| {
                    format!(
                        "{}: {e}",
                        crate::i18n::tr(
                            "IAudioClient::Initialize falhou",
                            "IAudioClient::Initialize failed",
                        )
                    )
                })?;

                client.Start().map_err(|e| {
                    format!(
                        "{}: {e}",
                        crate::i18n::tr(
                            "IAudioClient::Start falhou",
                            "IAudioClient::Start failed",
                        )
                    )
                })?;

                std::thread::sleep(Duration::from_millis(380));
                let _ = client.Stop();
                Ok(())
            })();

            if did_init {
                CoUninitialize();
            }

            probe_res?;
        }

        let after = writer.telemetry();
        let verified = after.bus_connected && after.apo_heartbeat > before.apo_heartbeat;
        Ok((verified, after))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_shared_bus_abi_offsets_match_cpp() {
        // Must match #pragma pack(push, 8) layout in src-tauri/apo/vortex_capture_apo.cpp
        let expected_size = 56 + (VORTEX_APO_RING_FRAMES * 2 * std::mem::size_of::<f32>());
        assert_eq!(std::mem::size_of::<VortexApoSharedBus>(), expected_size);
    }
}
