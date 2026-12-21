use std::path::{Path, PathBuf};
use serde::{Deserialize, Serialize};

use crate::audio::apo_bridge::{ApoRuntimeTelemetry, ApoSharedBusWriter, VORTEX_APO_CLSID};
use crate::errors::{AppError, AppResult};

pub const VORTEX_APO_INSTALL_DIR: &str = r"C:\ProgramData\VortexSoundpad";
pub const VORTEX_APO_INSTALLED_DLL: &str = r"C:\ProgramData\VortexSoundpad\vortex_capture_apo.dll";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApoMicEndpoint {
    pub endpoint_id: String,
    pub endpoint_guid: String,
    pub name: String,
    pub is_default: bool,
    pub apo_installed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApoSystemStatus {
    pub dll_bundled: bool,
    pub dll_installed: bool,
    pub com_registered: bool,
    pub endpoints: Vec<ApoMicEndpoint>,
    pub runtime: ApoRuntimeTelemetry,
}

/// Locates the compiled `vortex_capture_apo.dll` bundled next to the executable (or in dev resources).
pub fn resolve_bundled_apo_dll_path() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("resources").join("bin").join("vortex_capture_apo.dll"));
            candidates.push(dir.join("vortex_capture_apo.dll"));
            // Dev mode: target/debug/vortex-soundpad.exe -> ../../resources/bin/
            if let Some(p2) = dir.parent().and_then(|p| p.parent()) {
                candidates.push(p2.join("resources").join("bin").join("vortex_capture_apo.dll"));
            }
        }
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("bin")
            .join("vortex_capture_apo.dll"),
    );

    candidates.into_iter().find(|p| p.is_file())
}

pub fn inspect_apo_status() -> AppResult<ApoSystemStatus> {
    let dll_bundled = resolve_bundled_apo_dll_path().is_some();
    let dll_installed = Path::new(VORTEX_APO_INSTALLED_DLL).is_file();

    #[cfg(target_os = "windows")]
    let (com_registered, endpoints) = win_apo::inspect_registry_and_endpoints();
    #[cfg(not(target_os = "windows"))]
    let (com_registered, endpoints) = (false, Vec::new());

    let mut writer = ApoSharedBusWriter::new();
    let runtime = writer.telemetry();

    Ok(ApoSystemStatus {
        dll_bundled,
        dll_installed,
        com_registered,
        endpoints,
        runtime,
    })
}

/// Spawns an elevated (UAC) child instance of `vortex-soundpad.exe` with `--apo-install`
/// to install & register the Capture APO on `endpoint_guid` and restart `Audiosrv`.
pub fn request_elevated_apo_install(endpoint_guid: &str) -> AppResult<ApoSystemStatus> {
    let dll_src = resolve_bundled_apo_dll_path().ok_or_else(|| {
        AppError::AudioDevice(
            crate::i18n::tr(
                "DLL do Capture APO (vortex_capture_apo.dll) não encontrada nos recursos do app.",
                "Capture APO DLL (vortex_capture_apo.dll) was not found in the app resources.",
            )
            .into(),
        )
    })?;
    run_elevated_helper("install", endpoint_guid, Some(&dll_src))?;
    inspect_apo_status()
}

/// Spawns an elevated (UAC) child instance of `vortex-soundpad.exe` with `--apo-uninstall`
/// to cleanly restore original `FxProperties` on `endpoint_guid` and restart `Audiosrv`.
pub fn request_elevated_apo_uninstall(endpoint_guid: &str) -> AppResult<ApoSystemStatus> {
    run_elevated_helper("uninstall", endpoint_guid, None)?;
    inspect_apo_status()
}

/// Entry point called at the very top of `main()` before Tauri initializes when invoked via UAC.
/// Returns `Some(exit_code)` if this invocation was an elevated APO admin command.
pub fn maybe_handle_cli_admin_command() -> Option<i32> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 4 {
        return None;
    }

    match args[1].as_str() {
        "--apo-install" if args.len() >= 5 => {
            if let Some(lang) = args.get(5) {
                crate::i18n::set_language(lang);
            }
            let endpoint_guid = &args[2];
            let dll_src = Path::new(&args[3]);
            let result_file = Path::new(&args[4]);
            #[cfg(target_os = "windows")]
            let res = win_apo::install_apo_as_admin(endpoint_guid, dll_src);
            #[cfg(not(target_os = "windows"))]
            let res: Result<(), String> = {
                let _ = (endpoint_guid, dll_src);
                Err("Windows required".into())
            };
            match res {
                Ok(()) => {
                    let _ = std::fs::write(result_file, "OK");
                    Some(0)
                }
                Err(msg) => {
                    let _ = std::fs::write(result_file, format!("ERR:{msg}"));
                    Some(1)
                }
            }
        }
        "--apo-uninstall" if args.len() >= 4 => {
            if let Some(lang) = args.get(4) {
                crate::i18n::set_language(lang);
            }
            let endpoint_guid = &args[2];
            let result_file = Path::new(&args[3]);
            #[cfg(target_os = "windows")]
            let res = win_apo::uninstall_apo_as_admin(endpoint_guid);
            #[cfg(not(target_os = "windows"))]
            let res: Result<(), String> = {
                let _ = endpoint_guid;
                Err("Windows required".into())
            };
            match res {
                Ok(()) => {
                    let _ = std::fs::write(result_file, "OK");
                    Some(0)
                }
                Err(msg) => {
                    let _ = std::fs::write(result_file, format!("ERR:{msg}"));
                    Some(1)
                }
            }
        }
        _ => None,
    }
}

fn run_elevated_helper(action: &str, endpoint_guid: &str, dll_src: Option<&Path>) -> AppResult<()> {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (action, endpoint_guid, dll_src);
        return Err(AppError::AudioDevice(
            crate::i18n::tr(
                "Capture APO requer Windows 10/11.",
                "Capture APO requires Windows 10/11.",
            )
            .into(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
        use windows::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject};
        use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
        use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;

        let exe_path = std::env::current_exe().map_err(|e| {
            AppError::Io(format!(
                "{}: {e}",
                crate::i18n::tr(
                    "Falha ao localizar executável atual",
                    "Failed to locate current executable",
                )
            ))
        })?;

        let result_file = std::env::temp_dir().join(format!(
            "vortex_apo_{}_{}.txt",
            action,
            uuid::Uuid::new_v4()
        ));

        let lang_arg = if crate::i18n::is_en() { "en-US" } else { "pt-BR" };
        let params = if action == "install" {
            let dll = dll_src.ok_or_else(|| {
                AppError::Validation(crate::i18n::tr("DLL ausente", "Missing DLL").into())
            })?;
            format!(
                "--apo-install \"{}\" \"{}\" \"{}\" \"{}\"",
                endpoint_guid,
                dll.display(),
                result_file.display(),
                lang_arg
            )
        } else {
            format!(
                "--apo-uninstall \"{}\" \"{}\" \"{}\"",
                endpoint_guid,
                result_file.display(),
                lang_arg
            )
        };

        let verb_w: Vec<u16> = "runas\0".encode_utf16().collect();
        let file_w: Vec<u16> = exe_path
            .to_string_lossy()
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let params_w: Vec<u16> = params.encode_utf16().chain(std::iter::once(0)).collect();

        let mut sei = SHELLEXECUTEINFOW {
            cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOCLOSEPROCESS,
            lpVerb: PCWSTR(verb_w.as_ptr()),
            lpFile: PCWSTR(file_w.as_ptr()),
            lpParameters: PCWSTR(params_w.as_ptr()),
            nShow: SW_HIDE.0,
            ..Default::default()
        };

        unsafe {
            ShellExecuteExW(&mut sei).map_err(|e| {
                AppError::AudioDevice(if crate::i18n::is_en() {
                    format!("Administrator permission is required to configure Capture APO ({e}).")
                } else {
                    format!("Permissão de Administrador necessária para configurar o Capture APO ({e}).")
                })
            })?;

            if sei.hProcess.0 != 0 {
                let wait = WaitForSingleObject(sei.hProcess, 30_000);
                let mut exit_code = 1u32;
                let _ = GetExitCodeProcess(sei.hProcess, &mut exit_code);
                let _ = CloseHandle(sei.hProcess);

                let feedback = std::fs::read_to_string(&result_file).unwrap_or_default();
                let _ = std::fs::remove_file(&result_file);

                if wait != WAIT_OBJECT_0 {
                    return Err(AppError::AudioDevice(
                        crate::i18n::tr(
                            "Tempo esgotado aguardando instalação do Capture APO.",
                            "Timed out waiting for Capture APO installation.",
                        )
                        .into(),
                    ));
                }
                if exit_code != 0 || feedback.starts_with("ERR:") {
                    let detail = feedback.strip_prefix("ERR:").unwrap_or(&feedback).trim();
                    return Err(AppError::AudioDevice(if detail.is_empty() {
                        if crate::i18n::is_en() {
                            format!("Capture APO operation failed (code {exit_code}).")
                        } else {
                            format!("Falha na operação de Capture APO (código {exit_code}).")
                        }
                    } else {
                        detail.to_string()
                    }));
                }
            }
        }
        Ok(())
    }
}

#[cfg(target_os = "windows")]
mod win_apo {
    use super::*;
    use crate::devices::is_vb_cable_device_name;
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    use std::time::{Duration, Instant};
    use windows::core::{GUID, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, ERROR_SUCCESS, HLOCAL, LUID, PSID};
    use windows::Win32::Media::Audio::{
        eCapture, eConsole, IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
    };
    use windows::Win32::Security::Authorization::{
        SetEntriesInAclW, SetNamedSecurityInfoW, EXPLICIT_ACCESS_W, GRANT_ACCESS,
        NO_MULTIPLE_TRUSTEE, SE_REGISTRY_KEY, TRUSTEE_IS_SID, TRUSTEE_IS_WELL_KNOWN_GROUP,
        TRUSTEE_W,
    };
    use windows::Win32::Security::{
        AdjustTokenPrivileges, AllocateAndInitializeSid, FreeSid, LookupPrivilegeValueW,
        DACL_SECURITY_INFORMATION, LUID_AND_ATTRIBUTES, OWNER_SECURITY_INFORMATION,
        SECURITY_NT_AUTHORITY, SE_PRIVILEGE_ENABLED, SUB_CONTAINERS_AND_OBJECTS_INHERIT,
        TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED, STGM_READ,
    };
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegDeleteKeyW, RegDeleteValueW, RegOpenKeyExW,
        RegQueryValueExW, RegSetValueExW, HKEY, HKEY_LOCAL_MACHINE, KEY_ALL_ACCESS, KEY_READ,
        KEY_WRITE, REG_DWORD, REG_MULTI_SZ, REG_OPTION_NON_VOLATILE, REG_SZ, REG_VALUE_TYPE,
    };
    use windows::Win32::System::Services::{
        CloseServiceHandle, ControlService, OpenSCManagerW, OpenServiceW, QueryServiceStatus,
        StartServiceW, SC_MANAGER_CONNECT, SERVICE_CONTROL_STOP, SERVICE_QUERY_STATUS,
        SERVICE_RUNNING, SERVICE_START, SERVICE_STATUS, SERVICE_STOP, SERVICE_STOPPED,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    use windows::Win32::System::Variant::VT_LPWSTR;
    use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, PROPERTYKEY};

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const SECURITY_BUILTIN_DOMAIN_RID_VAL: u32 = 0x0000_0020;
    const DOMAIN_ALIAS_RID_ADMINS: u32 = 0x0000_0220;

    // PKEY_Device_FriendlyName
    const PKEY_DEVICE_FRIENDLY_NAME: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0),
        pid: 14,
    };

    const FX_ASSOC_VAL: &str = "{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},0";
    const FX_FRIENDLY_NAME_VAL: &str = "{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},4";
    const FX_SFX_CLSID_VAL: &str = "{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},5";
    const FX_SFX_MODES_VAL: &str = "{d3993a3f-99c2-4402-b5ec-a92a0367664b},5";
    const FX_DISABLE_SYSFX_VAL: &str = "{1da5d803-d492-4edd-8c23-e0c0ffee7f0e},5";

    const IID_IAUDIO_PROCESSING_OBJECT: &str = "{FD7F2B29-24D0-4B5C-B177-592C39F9CA10}";

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn extract_guid_from_endpoint_id(endpoint_id: &str) -> String {
        if let Some(pos) = endpoint_id.rfind('{') {
            endpoint_id[pos..].to_string()
        } else {
            endpoint_id.to_string()
        }
    }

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

    unsafe fn reg_read_sz(root: HKEY, subkey: &str, value_name: &str) -> Option<String> {
        let sub_w = to_wide(subkey);
        let val_w = to_wide(value_name);
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(root, PCWSTR(sub_w.as_ptr()), 0, KEY_READ, &mut hkey) != ERROR_SUCCESS {
            return None;
        }
        let mut ty = REG_VALUE_TYPE(0);
        let mut bytes = 0u32;
        let q1 = RegQueryValueExW(
            hkey,
            PCWSTR(val_w.as_ptr()),
            None,
            Some(&mut ty),
            None,
            Some(&mut bytes),
        );
        if q1 != ERROR_SUCCESS || bytes < 2 {
            let _ = RegCloseKey(hkey);
            return None;
        }
        let mut buf = vec![0u16; (bytes as usize + 1) / 2];
        let q2 = RegQueryValueExW(
            hkey,
            PCWSTR(val_w.as_ptr()),
            None,
            Some(&mut ty),
            Some(buf.as_mut_ptr() as *mut u8),
            Some(&mut bytes),
        );
        let _ = RegCloseKey(hkey);
        if q2 != ERROR_SUCCESS {
            return None;
        }
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..end]))
    }

    unsafe fn reg_read_raw(root: HKEY, subkey: &str, value_name: &str) -> Option<(u32, Vec<u8>)> {
        let sub_w = to_wide(subkey);
        let val_w = to_wide(value_name);
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(root, PCWSTR(sub_w.as_ptr()), 0, KEY_READ, &mut hkey) != ERROR_SUCCESS {
            return None;
        }
        let mut ty = REG_VALUE_TYPE(0);
        let mut bytes = 0u32;
        if RegQueryValueExW(
            hkey,
            PCWSTR(val_w.as_ptr()),
            None,
            Some(&mut ty),
            None,
            Some(&mut bytes),
        ) != ERROR_SUCCESS
        {
            let _ = RegCloseKey(hkey);
            return None;
        }
        let mut data = vec![0u8; bytes as usize];
        let ok = RegQueryValueExW(
            hkey,
            PCWSTR(val_w.as_ptr()),
            None,
            Some(&mut ty),
            Some(data.as_mut_ptr()),
            Some(&mut bytes),
        ) == ERROR_SUCCESS;
        let _ = RegCloseKey(hkey);
        if ok {
            data.truncate(bytes as usize);
            Some((ty.0, data))
        } else {
            None
        }
    }

    unsafe fn reg_set_sz(hkey: HKEY, value_name: Option<&str>, val: &str) -> Result<(), String> {
        let name_w = value_name.map(to_wide);
        let data_w = to_wide(val);
        let bytes = std::slice::from_raw_parts(data_w.as_ptr() as *const u8, data_w.len() * 2);
        let st = RegSetValueExW(
            hkey,
            name_w
                .as_ref()
                .map(|w| PCWSTR(w.as_ptr()))
                .unwrap_or(PCWSTR::null()),
            0,
            REG_SZ,
            Some(bytes),
        );
        if st != ERROR_SUCCESS {
            return Err(format!(
                "{}: {st:?}",
                crate::i18n::tr("RegSetValueExW(SZ) falhou", "RegSetValueExW(SZ) failed")
            ));
        }
        Ok(())
    }

    unsafe fn reg_set_dword(hkey: HKEY, value_name: &str, val: u32) -> Result<(), String> {
        let name_w = to_wide(value_name);
        let bytes = val.to_le_bytes();
        let st = RegSetValueExW(
            hkey,
            PCWSTR(name_w.as_ptr()),
            0,
            REG_DWORD,
            Some(&bytes),
        );
        if st != ERROR_SUCCESS {
            return Err(format!(
                "{}: {st:?}",
                crate::i18n::tr("RegSetValueExW(DWORD) falhou", "RegSetValueExW(DWORD) failed")
            ));
        }
        Ok(())
    }

    unsafe fn reg_set_multi_sz(hkey: HKEY, value_name: &str, items: &[&str]) -> Result<(), String> {
        let name_w = to_wide(value_name);
        let mut buf: Vec<u16> = Vec::new();
        for item in items {
            buf.extend(item.encode_utf16());
            buf.push(0);
        }
        buf.push(0);
        let bytes = std::slice::from_raw_parts(buf.as_ptr() as *const u8, buf.len() * 2);
        let st = RegSetValueExW(
            hkey,
            PCWSTR(name_w.as_ptr()),
            0,
            REG_MULTI_SZ,
            Some(bytes),
        );
        if st != ERROR_SUCCESS {
            return Err(format!(
                "{}: {st:?}",
                crate::i18n::tr("RegSetValueExW(MULTI_SZ) falhou", "RegSetValueExW(MULTI_SZ) failed")
            ));
        }
        Ok(())
    }

    unsafe fn reg_create_open_write(subkey: &str) -> Result<HKEY, String> {
        let sub_w = to_wide(subkey);
        let mut hkey = HKEY::default();
        let st = RegCreateKeyExW(
            HKEY_LOCAL_MACHINE,
            PCWSTR(sub_w.as_ptr()),
            0,
            PCWSTR::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE | KEY_READ,
            None,
            &mut hkey,
            None,
        );
        if st != ERROR_SUCCESS {
            return Err(if crate::i18n::is_en() {
                format!("RegCreateKeyExW('{subkey}') failed: {st:?}")
            } else {
                format!("RegCreateKeyExW('{subkey}') falhou: {st:?}")
            });
        }
        Ok(hkey)
    }

    pub fn inspect_registry_and_endpoints() -> (bool, Vec<ApoMicEndpoint>) {
        unsafe {
            let com_path = format!("SOFTWARE\\Classes\\CLSID\\{VORTEX_APO_CLSID}\\InprocServer32");
            let com_registered = reg_read_sz(HKEY_LOCAL_MACHINE, &com_path, "").is_some();

            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let did_init = hr.is_ok();
            let mut endpoints = Vec::new();

            if let Ok(enumerator) =
                CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
            {
                let default_id = enumerator
                    .GetDefaultAudioEndpoint(eCapture, eConsole)
                    .ok()
                    .and_then(|d| get_device_id(&d))
                    .map(|s| s.to_lowercase());

                if let Ok(coll) = enumerator.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE) {
                    let count = coll.GetCount().unwrap_or(0);
                    for i in 0..count {
                        let Ok(dev) = coll.Item(i) else { continue };
                        let Some(endpoint_id) = get_device_id(&dev) else {
                            continue;
                        };
                        let name = dev
                            .OpenPropertyStore(STGM_READ)
                            .ok()
                            .and_then(|st| read_prop_string(&st, &PKEY_DEVICE_FRIENDLY_NAME))
                            .unwrap_or_else(|| "Microfone".to_string());

                        // Only list real physical microphones (exclude VB-CABLE Output)
                        if is_vb_cable_device_name(&name) {
                            continue;
                        }

                        let endpoint_guid = extract_guid_from_endpoint_id(&endpoint_id);
                        let fx_key = format!(
                            "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Capture\\{endpoint_guid}\\FxProperties"
                        );
                        let apo_installed = reg_read_sz(HKEY_LOCAL_MACHINE, &fx_key, FX_SFX_CLSID_VAL)
                            .map(|v| v.eq_ignore_ascii_case(VORTEX_APO_CLSID))
                            .unwrap_or(false);
                        let is_default = default_id
                            .as_deref()
                            .map(|d| d == endpoint_id.to_lowercase())
                            .unwrap_or(false);

                        endpoints.push(ApoMicEndpoint {
                            endpoint_id,
                            endpoint_guid,
                            name,
                            is_default,
                            apo_installed,
                        });
                    }
                }
            }

            if did_init {
                CoUninitialize();
            }

            endpoints.sort_by(|a, b| {
                b.apo_installed
                    .cmp(&a.apo_installed)
                    .then_with(|| b.is_default.cmp(&a.is_default))
                    .then_with(|| a.name.cmp(&b.name))
            });

            (com_registered, endpoints)
        }
    }

    unsafe fn enable_privilege(priv_name: &str) -> Result<(), String> {
        let mut token = windows::Win32::Foundation::HANDLE(0);
        OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
            &mut token,
        )
        .map_err(|e| format!("{}: {e}", crate::i18n::tr("OpenProcessToken falhou", "OpenProcessToken failed")))?;

        let name_w = to_wide(priv_name);
        let mut luid = LUID::default();
        let lookup_res = LookupPrivilegeValueW(PCWSTR::null(), PCWSTR(name_w.as_ptr()), &mut luid);
        if let Err(e) = lookup_res {
            let _ = CloseHandle(token);
            return Err(if crate::i18n::is_en() {
                format!("LookupPrivilegeValueW('{priv_name}') failed: {e}")
            } else {
                format!("LookupPrivilegeValueW('{priv_name}') falhou: {e}")
            });
        }

        let tp = TOKEN_PRIVILEGES {
            PrivilegeCount: 1,
            Privileges: [LUID_AND_ATTRIBUTES {
                Luid: luid,
                Attributes: SE_PRIVILEGE_ENABLED,
            }],
        };
        let adj_res = AdjustTokenPrivileges(token, false, Some(&tp), 0, None, None);
        let _ = CloseHandle(token);
        adj_res.map_err(|e| {
            if crate::i18n::is_en() {
                format!("AdjustTokenPrivileges('{priv_name}') failed: {e}")
            } else {
                format!("AdjustTokenPrivileges('{priv_name}') falhou: {e}")
            }
        })
    }

    /// Takes ownership of a TrustedInstaller-owned MMDevices FxProperties registry key
    /// and grants Builtin\Administrators Full Control while keeping existing ACEs intact.
    unsafe fn grant_admin_access_to_reg_key(machine_subkey: &str) -> Result<(), String> {
        let _ = enable_privilege("SeTakeOwnershipPrivilege");
        let _ = enable_privilege("SeRestorePrivilege");
        let _ = enable_privilege("SeBackupPrivilege");

        let mut admin_sid = PSID::default();
        AllocateAndInitializeSid(
            &SECURITY_NT_AUTHORITY,
            2,
            SECURITY_BUILTIN_DOMAIN_RID_VAL,
            DOMAIN_ALIAS_RID_ADMINS,
            0,
            0,
            0,
            0,
            0,
            0,
            &mut admin_sid,
        )
        .map_err(|e| format!("{}: {e}", crate::i18n::tr("AllocateAndInitializeSid falhou", "AllocateAndInitializeSid failed")))?;

        let full_obj = format!("MACHINE\\{machine_subkey}");
        let mut obj_w = to_wide(&full_obj);

        // 1. Set Administrators as owner so we can modify DACL
        let owner_res = SetNamedSecurityInfoW(
            PCWSTR(obj_w.as_ptr()),
            SE_REGISTRY_KEY,
            OWNER_SECURITY_INFORMATION,
            admin_sid,
            PSID::default(),
            None,
            None,
        );

        // 2. Read existing DACL via GetNamedSecurityInfoW and merge Admin Full Control
        let mut existing_dacl = std::ptr::null_mut();
        let mut sd = windows::Win32::Security::PSECURITY_DESCRIPTOR::default();
        let _ = windows::Win32::Security::Authorization::GetNamedSecurityInfoW(
            PCWSTR(obj_w.as_ptr()),
            SE_REGISTRY_KEY,
            DACL_SECURITY_INFORMATION,
            None,
            None,
            Some(&mut existing_dacl),
            None,
            &mut sd,
        );

        let ea = EXPLICIT_ACCESS_W {
            grfAccessPermissions: KEY_ALL_ACCESS.0,
            grfAccessMode: GRANT_ACCESS,
            grfInheritance: SUB_CONTAINERS_AND_OBJECTS_INHERIT,
            Trustee: TRUSTEE_W {
                pMultipleTrustee: std::ptr::null_mut(),
                MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
                TrusteeForm: TRUSTEE_IS_SID,
                TrusteeType: TRUSTEE_IS_WELL_KNOWN_GROUP,
                ptstrName: PWSTR(admin_sid.0 as *mut u16),
            },
        };

        let mut new_dacl = std::ptr::null_mut();
        let acl_err = SetEntriesInAclW(Some(&[ea]), Some(existing_dacl), &mut new_dacl);
        if acl_err == ERROR_SUCCESS && !new_dacl.is_null() {
            let dacl_res = SetNamedSecurityInfoW(
                PCWSTR(obj_w.as_ptr()),
                SE_REGISTRY_KEY,
                DACL_SECURITY_INFORMATION,
                PSID::default(),
                PSID::default(),
                Some(new_dacl),
                None,
            );
            let _ = windows::Win32::Foundation::LocalFree(HLOCAL(
                new_dacl as *mut std::ffi::c_void,
            ));
            if dacl_res != ERROR_SUCCESS && owner_res != ERROR_SUCCESS {
                if !sd.0.is_null() {
                    let _ = windows::Win32::Foundation::LocalFree(HLOCAL(sd.0));
                }
                FreeSid(admin_sid);
                return Err(if crate::i18n::is_en() {
                    format!("Failed to grant write permission on {machine_subkey}: {dacl_res:?}")
                } else {
                    format!("Falha ao obter permissão de escrita em {machine_subkey}: {dacl_res:?}")
                });
            }
        }

        if !sd.0.is_null() {
            let _ = windows::Win32::Foundation::LocalFree(HLOCAL(sd.0));
        }
        FreeSid(admin_sid);
        obj_w.clear();
        Ok(())
    }

    unsafe fn restart_windows_audio_service() -> Result<(), String> {
        let scm = OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_CONNECT)
            .map_err(|e| format!("{}: {e}", crate::i18n::tr("OpenSCManagerW falhou", "OpenSCManagerW failed")))?;
        let svc_name = to_wide("Audiosrv");
        let svc = OpenServiceW(
            scm,
            PCWSTR(svc_name.as_ptr()),
            SERVICE_STOP | SERVICE_START | SERVICE_QUERY_STATUS,
        )
        .map_err(|e| {
            let _ = CloseServiceHandle(scm);
            format!("{}: {e}", crate::i18n::tr("OpenServiceW(Audiosrv) falhou", "OpenServiceW(Audiosrv) failed"))
        })?;

        let mut status = SERVICE_STATUS::default();
        let _ = ControlService(svc, SERVICE_CONTROL_STOP, &mut status);

        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            if QueryServiceStatus(svc, &mut status).is_ok()
                && status.dwCurrentState == SERVICE_STOPPED
            {
                break;
            }
            std::thread::sleep(Duration::from_millis(150));
        }

        let start_res = StartServiceW(svc, None);
        if start_res.is_ok() {
            let start_deadline = Instant::now() + Duration::from_secs(10);
            while Instant::now() < start_deadline {
                if QueryServiceStatus(svc, &mut status).is_ok()
                    && status.dwCurrentState == SERVICE_RUNNING
                {
                    break;
                }
                std::thread::sleep(Duration::from_millis(150));
            }
        }

        let _ = CloseServiceHandle(svc);
        let _ = CloseServiceHandle(scm);

        // Give Windows Audio Endpoint Builder a brief moment to settle
        std::thread::sleep(Duration::from_millis(450));
        start_res.map_err(|e| {
            format!(
                "{}: {e}",
                crate::i18n::tr("Falha ao reiniciar serviço Audiosrv", "Failed to restart Audiosrv service")
            )
        })
    }

    pub fn install_apo_as_admin(endpoint_guid: &str, dll_src: &Path) -> Result<(), String> {
        if !dll_src.is_file() {
            return Err(if crate::i18n::is_en() {
                format!("Source DLL not found: {}", dll_src.display())
            } else {
                format!("DLL de origem não encontrada: {}", dll_src.display())
            });
        }

        // 1. Copy DLL to ProgramData (readable by NT AUTHORITY\LOCAL SERVICE / audiodg.exe!)
        std::fs::create_dir_all(VORTEX_APO_INSTALL_DIR).map_err(|e| {
            if crate::i18n::is_en() {
                format!("Failed to create {VORTEX_APO_INSTALL_DIR}: {e}")
            } else {
                format!("Falha ao criar {VORTEX_APO_INSTALL_DIR}: {e}")
            }
        })?;

        // If audiodg.exe currently holds a lock on an older DLL, rename it aside first
        let dst = Path::new(VORTEX_APO_INSTALLED_DLL);
        if dst.exists() {
            if std::fs::copy(dll_src, dst).is_err() {
                let backup_old = Path::new(VORTEX_APO_INSTALL_DIR)
                    .join(format!("vortex_capture_apo.old_{}.dll", std::process::id()));
                let _ = std::fs::rename(dst, &backup_old);
                std::fs::copy(dll_src, dst).map_err(|e| {
                    format!(
                        "{}: {e}",
                        crate::i18n::tr("Falha ao copiar DLL para ProgramData", "Failed to copy DLL to ProgramData")
                    )
                })?;
            }
        } else {
            std::fs::copy(dll_src, dst).map_err(|e| {
                format!(
                    "{}: {e}",
                    crate::i18n::tr("Falha ao copiar DLL para ProgramData", "Failed to copy DLL to ProgramData")
                )
            })?;
        }

        // Ensure audiodg.exe (LOCAL SERVICE) & Users have Read+Execute ACL on the folder & DLL
        let _ = Command::new("icacls")
            .args([
                VORTEX_APO_INSTALL_DIR,
                "/grant",
                "*S-1-5-19:(OI)(CI)(RX)", // NT AUTHORITY\LOCAL SERVICE
                "/grant",
                "*S-1-5-32-545:(OI)(CI)(RX)", // BUILTIN\Users
                "/T",
                "/Q",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        unsafe {
            // 2. Register COM CLSID
            let clsid_key_path = format!("SOFTWARE\\Classes\\CLSID\\{VORTEX_APO_CLSID}");
            let h_clsid = reg_create_open_write(&clsid_key_path)?;
            let r1 = reg_set_sz(h_clsid, None, "Vortex Soundpad Capture APO");
            let _ = RegCloseKey(h_clsid);
            r1?;

            let inproc_path = format!("{clsid_key_path}\\InprocServer32");
            let h_inproc = reg_create_open_write(&inproc_path)?;
            let r2 = reg_set_sz(h_inproc, None, VORTEX_APO_INSTALLED_DLL)
                .and_then(|_| reg_set_sz(h_inproc, Some("ThreadingModel"), "Both"));
            let _ = RegCloseKey(h_inproc);
            r2?;

            // 3. Register AudioEngine APO metadata
            let apo_reg_path =
                format!("SOFTWARE\\Classes\\AudioEngine\\AudioProcessingObjects\\{VORTEX_APO_CLSID}");
            let h_apo = reg_create_open_write(&apo_reg_path)?;
            let r3 = reg_set_sz(h_apo, Some("FriendlyName"), "Vortex Soundpad Capture APO")
                .and_then(|_| reg_set_sz(h_apo, Some("Copyright"), "Vortex Soundpad (GPL-3.0)"))
                .and_then(|_| reg_set_dword(h_apo, "MajorVersion", 1))
                .and_then(|_| reg_set_dword(h_apo, "MinorVersion", 0))
                .and_then(|_| reg_set_dword(h_apo, "Flags", 15))
                .and_then(|_| reg_set_dword(h_apo, "MinInputConnections", 1))
                .and_then(|_| reg_set_dword(h_apo, "MaxInputConnections", 1))
                .and_then(|_| reg_set_dword(h_apo, "MinOutputConnections", 1))
                .and_then(|_| reg_set_dword(h_apo, "MaxOutputConnections", 1))
                .and_then(|_| reg_set_dword(h_apo, "MaxInstances", 0xFFFF_FFFF))
                .and_then(|_| reg_set_dword(h_apo, "NumAPOInterfaces", 1))
                .and_then(|_| reg_set_sz(h_apo, Some("APOInterface0"), IID_IAUDIO_PROCESSING_OBJECT));
            let _ = RegCloseKey(h_apo);
            r3?;

            // 4. Take ownership of target Capture endpoint FxProperties & back up original values
            let ep_base = format!(
                "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Capture\\{endpoint_guid}"
            );
            let fx_path = format!("{ep_base}\\FxProperties");
            let _ = grant_admin_access_to_reg_key(&ep_base);
            let _ = grant_admin_access_to_reg_key(&fx_path);

            let backup_path = format!("SOFTWARE\\VortexSoundpad\\ApoBackup\\{endpoint_guid}");
            let already_backed_up =
                reg_read_sz(HKEY_LOCAL_MACHINE, &backup_path, "BackedUp").is_some();
            if !already_backed_up {
                if let Ok(h_bak) = reg_create_open_write(&backup_path) {
                    let _ = reg_set_sz(h_bak, Some("BackedUp"), "1");
                    for val_name in [
                        FX_ASSOC_VAL,
                        FX_SFX_CLSID_VAL,
                        FX_SFX_MODES_VAL,
                        FX_DISABLE_SYSFX_VAL,
                    ] {
                        if let Some((ty, data)) = reg_read_raw(HKEY_LOCAL_MACHINE, &fx_path, val_name)
                        {
                            let w_name = to_wide(val_name);
                            let _ = RegSetValueExW(
                                h_bak,
                                PCWSTR(w_name.as_ptr()),
                                0,
                                REG_VALUE_TYPE(ty),
                                Some(&data),
                            );
                        }
                    }
                    let _ = RegCloseKey(h_bak);
                }
            }

            // 5. Attach Vortex Capture APO to the endpoint's FxProperties
            // NOTE: Never include AUDIO_SIGNALPROCESSINGMODE_RAW in PKEY_SFX_ProcessingModes —
            // Windows rejects APOs that declare RAW mode!
            let h_fx = reg_create_open_write(&fx_path)?;
            let r4 = reg_set_sz(
                h_fx,
                Some(FX_ASSOC_VAL),
                "{00000000-0000-0000-0000-000000000000}",
            )
            .and_then(|_| reg_set_sz(h_fx, Some(FX_FRIENDLY_NAME_VAL), "Vortex Soundpad Capture APO"))
            .and_then(|_| reg_set_sz(h_fx, Some(FX_SFX_CLSID_VAL), VORTEX_APO_CLSID))
            .and_then(|_| {
                reg_set_multi_sz(
                    h_fx,
                    FX_SFX_MODES_VAL,
                    &[
                        "{C18E2F7E-933D-4965-B7D1-1EEF228D2AF3}", // DEFAULT
                        "{98951333-B9CD-48B1-A0A3-FF40682D73F7}", // COMMUNICATIONS (Discord!)
                        "{FC1CFC9B-B9D6-4CFA-B5E0-4BB2166878B2}", // SPEECH
                        "{4780004E-7133-41D8-8C74-660DADD2C0EE}", // MEDIA
                    ],
                )
            })
            .and_then(|_| reg_set_dword(h_fx, FX_DISABLE_SYSFX_VAL, 0));
            let _ = RegCloseKey(h_fx);
            r4?;

            // 6. Restart Windows Audio Service so audiodg.exe loads our APO immediately!
            restart_windows_audio_service()?;
        }

        Ok(())
    }

    pub fn uninstall_apo_as_admin(endpoint_guid: &str) -> Result<(), String> {
        unsafe {
            let ep_base = format!(
                "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Capture\\{endpoint_guid}"
            );
            let fx_path = format!("{ep_base}\\FxProperties");
            let backup_path = format!("SOFTWARE\\VortexSoundpad\\ApoBackup\\{endpoint_guid}");

            let _ = grant_admin_access_to_reg_key(&ep_base);
            let _ = grant_admin_access_to_reg_key(&fx_path);

            let h_fx = reg_create_open_write(&fx_path)?;
            for val_name in [
                FX_ASSOC_VAL,
                FX_FRIENDLY_NAME_VAL,
                FX_SFX_CLSID_VAL,
                FX_SFX_MODES_VAL,
                FX_DISABLE_SYSFX_VAL,
            ] {
                let w_name = to_wide(val_name);
                if let Some((ty, data)) = reg_read_raw(HKEY_LOCAL_MACHINE, &backup_path, val_name) {
                    let _ = RegSetValueExW(
                        h_fx,
                        PCWSTR(w_name.as_ptr()),
                        0,
                        REG_VALUE_TYPE(ty),
                        Some(&data),
                    );
                } else {
                    let _ = RegDeleteValueW(h_fx, PCWSTR(w_name.as_ptr()));
                }
            }
            let _ = RegCloseKey(h_fx);

            let bak_w = to_wide(&backup_path);
            let _ = RegDeleteKeyW(HKEY_LOCAL_MACHINE, PCWSTR(bak_w.as_ptr()));

            restart_windows_audio_service()?;
        }
        Ok(())
    }
}
