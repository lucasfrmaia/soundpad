use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use crate::errors::{AppError, AppResult};
use crate::i18n::{is_en, tr};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunningAppInfo {
    pub pid: u32,
    pub name: String,
    pub exe_name: String,
    pub window_title: String,
    pub has_active_audio: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppCaptureStatus {
    pub active: bool,
    pub pid: Option<u32>,
    pub app_name: Option<String>,
    pub volume: f32,
    pub peak_level: f32,
    pub error: Option<String>,
}

struct ActiveCaptureSession {
    pid: u32,
    app_name: String,
    running: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

pub struct AppAudioCapture {
    session: Mutex<Option<ActiveCaptureSession>>,
    gain_bits: Arc<AtomicU32>,
    peak_bits: Arc<AtomicU32>,
    last_error: Arc<Mutex<Option<String>>>,
}

impl AppAudioCapture {
    pub fn new() -> Self {
        Self {
            session: Mutex::new(None),
            gain_bits: Arc::new(AtomicU32::new(1.0f32.to_bits())),
            peak_bits: Arc::new(AtomicU32::new(0.0f32.to_bits())),
            last_error: Arc::new(Mutex::new(None)),
        }
    }

    pub fn gain_bits(&self) -> Arc<AtomicU32> {
        self.gain_bits.clone()
    }

    pub fn set_volume(&self, volume: f32) {
        let clamped = volume.clamp(0.0, 1.0);
        self.gain_bits.store(clamped.to_bits(), Ordering::Relaxed);
    }

    pub fn stop(&self, queue: &Arc<Mutex<VecDeque<f32>>>) {
        let old = self.session.lock().take();
        if let Some(mut sess) = old {
            sess.running.store(false, Ordering::SeqCst);
            if let Some(handle) = sess.handle.take() {
                let _ = handle.join();
            }
        }
        queue.lock().clear();
        self.peak_bits.store(0.0f32.to_bits(), Ordering::Relaxed);
    }

    pub fn start(
        &self,
        pid: u32,
        app_name: String,
        target_sr: u32,
        queue: Arc<Mutex<VecDeque<f32>>>,
    ) -> AppResult<AppCaptureStatus> {
        self.stop(&queue);
        *self.last_error.lock() = None;

        #[cfg(not(target_os = "windows"))]
        {
            let _ = (pid, app_name, target_sr, queue);
            return Err(AppError::AudioDevice(
                tr(
                    "Captura de áudio por aplicativo requer Windows 10/11.",
                    "Per-application audio capture requires Windows 10/11.",
                )
                .into(),
            ));
        }

        #[cfg(target_os = "windows")]
        {
            let running = Arc::new(AtomicBool::new(true));
            let running_bg = running.clone();
            let peak_bg = self.peak_bits.clone();
            let err_bg = self.last_error.clone();
            let queue_bg = queue.clone();

            // Startup handshake channel so we immediately return real activation errors to UI
            let (ready_tx, ready_rx) = crossbeam_channel::bounded::<Result<(), String>>(1);

            let handle = thread::Builder::new()
                .name("vortex-app-loopback".into())
                .spawn(move || {
                    win_impl::run_process_loopback_thread(
                        pid,
                        target_sr,
                        running_bg,
                        queue_bg,
                        peak_bg,
                        err_bg,
                        ready_tx,
                    );
                })
                .map_err(|e| {
                    AppError::AudioDevice(format!(
                        "{}: {e}",
                        tr("Falha ao iniciar thread de captura", "Failed to start capture thread")
                    ))
                })?;

            match ready_rx.recv_timeout(std::time::Duration::from_secs(5)) {
                Ok(Ok(())) => {
                    *self.session.lock() = Some(ActiveCaptureSession {
                        pid,
                        app_name,
                        running,
                        handle: Some(handle),
                    });
                    Ok(self.status())
                }
                Ok(Err(msg)) => {
                    running.store(false, Ordering::SeqCst);
                    let _ = handle.join();
                    *self.last_error.lock() = Some(msg.clone());
                    Err(AppError::AudioDevice(msg))
                }
                Err(_) => {
                    running.store(false, Ordering::SeqCst);
                    let _ = handle.join();
                    let msg = tr(
                        "Tempo esgotado ao ativar captura WASAPI do processo.",
                        "Timed out activating WASAPI process capture.",
                    )
                    .to_string();
                    *self.last_error.lock() = Some(msg.clone());
                    Err(AppError::AudioDevice(msg))
                }
            }
        }
    }

    pub fn status(&self) -> AppCaptureStatus {
        let mut guard = self.session.lock();
        // If background thread exited (e.g. target app closed), clear session automatically
        if let Some(ref sess) = *guard {
            if !sess.running.load(Ordering::Relaxed) {
                if let Some(mut finished) = guard.take() {
                    if let Some(h) = finished.handle.take() {
                        let _ = h.join();
                    }
                }
                self.peak_bits.store(0.0f32.to_bits(), Ordering::Relaxed);
            }
        }

        let volume = f32::from_bits(self.gain_bits.load(Ordering::Relaxed));
        let peak_level = f32::from_bits(self.peak_bits.load(Ordering::Relaxed));
        let error = self.last_error.lock().clone();

        if let Some(ref sess) = *guard {
            AppCaptureStatus {
                active: true,
                pid: Some(sess.pid),
                app_name: Some(sess.app_name.clone()),
                volume,
                peak_level,
                error,
            }
        } else {
            AppCaptureStatus {
                active: false,
                pid: None,
                app_name: None,
                volume,
                peak_level: 0.0,
                error,
            }
        }
    }
}

impl Drop for AppAudioCapture {
    fn drop(&mut self) {
        let old = self.session.lock().take();
        if let Some(mut sess) = old {
            sess.running.store(false, Ordering::SeqCst);
            if let Some(handle) = sess.handle.take() {
                let _ = handle.join();
            }
        }
    }
}

pub fn list_running_audio_apps() -> AppResult<Vec<RunningAppInfo>> {
    #[cfg(target_os = "windows")]
    {
        win_impl::list_running_apps_windows()
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(Vec::new())
    }
}

#[cfg(target_os = "windows")]
mod win_impl {
    use super::*;
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows::core::{implement, Interface, HRESULT, PCWSTR, PROPVARIANT, PWSTR};
    use windows::Win32::Foundation::{
        CloseHandle, BOOL, HANDLE, HWND, LPARAM, WAIT_OBJECT_0,
    };
    use windows::Win32::Media::Audio::{
        eConsole, eRender, ActivateAudioInterfaceAsync, AudioSessionStateActive,
        IActivateAudioInterfaceAsyncOperation, IActivateAudioInterfaceCompletionHandler,
        IActivateAudioInterfaceCompletionHandler_Impl, IAudioCaptureClient, IAudioClient,
        IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator, MMDeviceEnumerator,
        AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
        AUDCLNT_STREAMFLAGS_LOOPBACK, AUDIOCLIENT_ACTIVATION_PARAMS,
        AUDIOCLIENT_ACTIVATION_PARAMS_0, AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
        AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS, PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
        VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, WAVEFORMATEX,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, IAgileObject, IAgileObject_Impl,
        CLSCTX_ALL, COINIT_MULTITHREADED,
    };
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::Threading::{
        CreateEventW, OpenProcess, QueryFullProcessImageNameW, SetEvent, WaitForSingleObject,
        PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
        IsWindowVisible,
    };

    const WAVE_FORMAT_IEEE_FLOAT_TAG: u16 = 3;
    const VT_BLOB_TAG: u16 = 65;

    /// Stack-allocated VT_BLOB PROPVARIANT layout matching Win32 64-bit PROPVARIANT ABI.
    /// Does NOT call PropVariantClear on Drop (since p_blob_data points to stack memory).
    #[repr(C)]
    struct RawBlobPropVariant {
        vt: u16,
        reserved1: u16,
        reserved2: u16,
        reserved3: u16,
        cb_size: u32,
        #[cfg(target_pointer_width = "64")]
        _pad: u32,
        p_blob_data: *mut u8,
    }

    #[implement(IActivateAudioInterfaceCompletionHandler, IAgileObject)]
    struct ActivationHandler {
        event: isize, // Raw HANDLE value
    }

    impl IAgileObject_Impl for ActivationHandler {}

    impl IActivateAudioInterfaceCompletionHandler_Impl for ActivationHandler {
        fn ActivateCompleted(
            &self,
            _activateoperation: Option<&IActivateAudioInterfaceAsyncOperation>,
        ) -> windows::core::Result<()> {
            unsafe {
                let _ = SetEvent(HANDLE(self.event));
            }
            Ok(())
        }
    }

    fn build_process_tree_map() -> HashMap<u32, (u32, String)> {
        let mut map = HashMap::new();
        unsafe {
            let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
                return map;
            };
            let mut entry = PROCESSENTRY32W {
                dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
                ..Default::default()
            };
            if Process32FirstW(snap, &mut entry).is_ok() {
                loop {
                    let end = entry
                        .szExeFile
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(entry.szExeFile.len());
                    let exe = OsString::from_wide(&entry.szExeFile[..end])
                        .to_string_lossy()
                        .to_string();
                    map.insert(entry.th32ProcessID, (entry.th32ParentProcessID, exe));
                    if Process32NextW(snap, &mut entry).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }
        map
    }

    /// Walks up parent PIDs while the parent shares the same executable name (case-insensitive),
    /// ensuring multi-process browsers (Chrome, Edge, Brave, Opera, Firefox) target their root process tree.
    fn resolve_root_pid(pid: u32, proc_map: &HashMap<u32, (u32, String)>) -> (u32, String) {
        let Some((mut parent, exe)) = proc_map.get(&pid).cloned() else {
            return (pid, query_exe_name_for_pid(pid).unwrap_or_default());
        };
        let exe_lower = exe.to_lowercase();
        let mut current = pid;
        let mut visited = HashSet::new();
        visited.insert(current);

        while parent != 0 && !visited.contains(&parent) {
            visited.insert(parent);
            if let Some((grandparent, parent_exe)) = proc_map.get(&parent) {
                if parent_exe.to_lowercase() == exe_lower {
                    current = parent;
                    parent = *grandparent;
                    continue;
                }
            }
            break;
        }
        (current, exe)
    }

    fn query_exe_name_for_pid(pid: u32) -> Option<String> {
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 1024];
            let mut size = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut size,
            )
            .is_ok();
            let _ = CloseHandle(handle);
            if !ok || size == 0 {
                return None;
            }
            let full = OsString::from_wide(&buf[..size as usize])
                .to_string_lossy()
                .to_string();
            std::path::Path::new(&full)
                .file_name()
                .and_then(|s| s.to_str())
                .map(|s| s.to_string())
        }
    }

    fn friendly_app_name(exe_name: &str, window_title: &str) -> String {
        let lower = exe_name.to_lowercase();
        match lower.as_str() {
            "chrome.exe" => "Google Chrome".to_string(),
            "msedge.exe" => "Microsoft Edge".to_string(),
            "firefox.exe" => "Mozilla Firefox".to_string(),
            "brave.exe" => "Brave Browser".to_string(),
            "opera.exe" | "opera_gx.exe" => "Opera".to_string(),
            "vivaldi.exe" => "Vivaldi".to_string(),
            "spotify.exe" => "Spotify".to_string(),
            "discord.exe" | "discordptb.exe" | "discordcanary.exe" => "Discord".to_string(),
            "vlc.exe" => "VLC Media Player".to_string(),
            "obs64.exe" | "obs32.exe" => "OBS Studio".to_string(),
            "steam.exe" | "steamwebhelper.exe" => "Steam".to_string(),
            "whatsapp.exe" => "WhatsApp".to_string(),
            "telegram.exe" => "Telegram".to_string(),
            "code.exe" => "Visual Studio Code".to_string(),
            _ => {
                let stem = exe_name
                    .strip_suffix(".exe")
                    .or_else(|| exe_name.strip_suffix(".EXE"))
                    .unwrap_or(exe_name);
                if !stem.is_empty() {
                    let mut chars = stem.chars();
                    match chars.next() {
                        Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                        None => window_title.to_string(),
                    }
                } else {
                    window_title.to_string()
                }
            }
        }
    }

    fn is_excluded_system_exe(exe_lower: &str) -> bool {
        matches!(
            exe_lower,
            "" | "explorer.exe"
                | "textinputhost.exe"
                | "shellexperiencehost.exe"
                | "searchhost.exe"
                | "startmenuexperiencehost.exe"
                | "lockapp.exe"
                | "systemsettings.exe"
                | "applicationframehost.exe"
                | "vortex-soundpad.exe"
                | "audiodg.exe"
                | "svchost.exe"
        )
    }

    fn collect_active_audio_root_pids(proc_map: &HashMap<u32, (u32, String)>) -> HashMap<(String, u32), bool> {
        let mut active_map: HashMap<(String, u32), bool> = HashMap::new();
        let my_pid = std::process::id();

        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let did_init = hr.is_ok();

            if let Ok(enumerator) =
                CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
            {
                if let Ok(device) = enumerator.GetDefaultAudioEndpoint(eRender, eConsole) {
                    if let Ok(mgr) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) {
                        if let Ok(session_enum) = mgr.GetSessionEnumerator() {
                            if let Ok(count) = session_enum.GetCount() {
                                for i in 0..count {
                                    if let Ok(ctrl) = session_enum.GetSession(i) {
                                        if let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() {
                                            if let Ok(pid) = ctrl2.GetProcessId() {
                                                if pid == 0 || pid == my_pid {
                                                    continue;
                                                }
                                                let is_active = ctrl2
                                                    .GetState()
                                                    .map(|s| s == AudioSessionStateActive)
                                                    .unwrap_or(false);
                                                let (root_pid, exe) = resolve_root_pid(pid, proc_map);
                                                let exe_lower = exe.to_lowercase();
                                                if is_excluded_system_exe(&exe_lower) {
                                                    continue;
                                                }
                                                let entry = active_map
                                                    .entry((exe_lower, root_pid))
                                                    .or_insert(false);
                                                if is_active {
                                                    *entry = true;
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            if did_init {
                CoUninitialize();
            }
        }

        active_map
    }

    struct EnumState {
        windows: Vec<(u32, String)>,
    }

    unsafe extern "system" fn enum_windows_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return BOOL(1);
        }
        let mut buf = vec![0u16; (len + 1) as usize];
        let copied = GetWindowTextW(hwnd, &mut buf);
        if copied <= 0 {
            return BOOL(1);
        }
        let title = OsString::from_wide(&buf[..copied as usize])
            .to_string_lossy()
            .trim()
            .to_string();
        if title.is_empty() {
            return BOOL(1);
        }

        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid != 0 {
            let state = &mut *(lparam.0 as *mut EnumState);
            state.windows.push((pid, title));
        }
        BOOL(1)
    }

    pub fn list_running_apps_windows() -> AppResult<Vec<RunningAppInfo>> {
        let my_pid = std::process::id();
        let proc_map = build_process_tree_map();
        let audio_sessions = collect_active_audio_root_pids(&proc_map);

        let mut enum_state = EnumState {
            windows: Vec::new(),
        };
        unsafe {
            let _ = EnumWindows(
                Some(enum_windows_proc),
                LPARAM(&mut enum_state as *mut EnumState as isize),
            );
        }

        // Group by (exe_lower, root_pid)
        let mut grouped: HashMap<(String, u32), RunningAppInfo> = HashMap::new();

        for (win_pid, title) in enum_state.windows {
            if win_pid == my_pid {
                continue;
            }
            let (root_pid, exe) = resolve_root_pid(win_pid, &proc_map);
            let exe_lower = exe.to_lowercase();
            if is_excluded_system_exe(&exe_lower) {
                continue;
            }

            let key = (exe_lower.clone(), root_pid);
            let has_audio = audio_sessions.get(&key).copied().unwrap_or(false);

            grouped
                .entry(key)
                .and_modify(|info| {
                    if has_audio {
                        info.has_active_audio = true;
                    }
                    if info.window_title.len() < title.len() {
                        info.window_title = title.clone();
                    }
                })
                .or_insert_with(|| RunningAppInfo {
                    pid: root_pid,
                    name: friendly_app_name(&exe, &title),
                    exe_name: exe.clone(),
                    window_title: title,
                    has_active_audio: has_audio,
                });
        }

        // Also include apps that have active audio sessions even if minimized to tray (e.g., Spotify in tray)
        for ((exe_lower, root_pid), is_active) in audio_sessions {
            let key = (exe_lower.clone(), root_pid);
            grouped.entry(key).or_insert_with(|| {
                let exe = proc_map
                    .get(&root_pid)
                    .map(|(_, e)| e.clone())
                    .unwrap_or_else(|| exe_lower.clone());
                let name = friendly_app_name(&exe, &exe);
                RunningAppInfo {
                    pid: root_pid,
                    name: name.clone(),
                    exe_name: exe,
                    window_title: name,
                    has_active_audio: is_active,
                }
            });
        }

        let mut list: Vec<RunningAppInfo> = grouped.into_values().collect();
        list.sort_by(|a, b| {
            b.has_active_audio
                .cmp(&a.has_active_audio)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(list)
    }

    pub fn run_process_loopback_thread(
        pid: u32,
        target_sr: u32,
        running: Arc<AtomicBool>,
        queue: Arc<Mutex<VecDeque<f32>>>,
        peak_bits: Arc<AtomicU32>,
        last_error: Arc<Mutex<Option<String>>>,
        ready_tx: crossbeam_channel::Sender<Result<(), String>>,
    ) {
        unsafe {
            let hr_com = CoInitializeEx(None, COINIT_MULTITHREADED);
            let did_init = hr_com.is_ok();

            let result = run_loopback_inner(pid, target_sr, &running, &queue, &peak_bits, &ready_tx);
            if let Err(err_msg) = result {
                *last_error.lock() = Some(err_msg.clone());
                let _ = ready_tx.try_send(Err(err_msg));
            }

            running.store(false, Ordering::SeqCst);
            peak_bits.store(0.0f32.to_bits(), Ordering::Relaxed);
            queue.lock().clear();

            if did_init {
                CoUninitialize();
            }
        }
    }

    unsafe fn run_loopback_inner(
        pid: u32,
        target_sr: u32,
        running: &Arc<AtomicBool>,
        queue: &Arc<Mutex<VecDeque<f32>>>,
        peak_bits: &Arc<AtomicU32>,
        ready_tx: &crossbeam_channel::Sender<Result<(), String>>,
    ) -> Result<(), String> {
        let mut activation_params = AUDIOCLIENT_ACTIVATION_PARAMS {
            ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
            Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
                ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                    TargetProcessId: pid,
                    ProcessLoopbackMode: PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
                },
            },
        };

        let raw_pv = RawBlobPropVariant {
            vt: VT_BLOB_TAG,
            reserved1: 0,
            reserved2: 0,
            reserved3: 0,
            cb_size: std::mem::size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>() as u32,
            #[cfg(target_pointer_width = "64")]
            _pad: 0,
            p_blob_data: &mut activation_params as *mut AUDIOCLIENT_ACTIVATION_PARAMS as *mut u8,
        };

        let activate_event = CreateEventW(None, false, false, PCWSTR::null()).map_err(|e| {
            format!(
                "{}: {e}",
                tr("Falha ao criar evento de ativação WASAPI", "Failed to create WASAPI activation event")
            )
        })?;

        let handler: IActivateAudioInterfaceCompletionHandler = ActivationHandler {
            event: activate_event.0,
        }
        .into();

        let pv_ptr = &raw_pv as *const RawBlobPropVariant as *const PROPVARIANT;
        let op = ActivateAudioInterfaceAsync(
            VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
            &IAudioClient::IID,
            Some(pv_ptr),
            &handler,
        )
        .map_err(|e| {
            let _ = CloseHandle(activate_event);
            if is_en() {
                format!("Failed to start WASAPI capture for process (PID {pid}): {e}")
            } else {
                format!("Falha ao iniciar captura WASAPI do processo (PID {pid}): {e}")
            }
        })?;

        let wait_res = WaitForSingleObject(activate_event, 4000);
        let _ = CloseHandle(activate_event);
        if wait_res != WAIT_OBJECT_0 {
            return Err(
                tr(
                    "Tempo esgotado aguardando ActivateAudioInterfaceAsync.",
                    "Timed out waiting for ActivateAudioInterfaceAsync.",
                )
                .into(),
            );
        }

        let mut activate_hr = HRESULT(0);
        let mut activated_unknown = None;
        op.GetActivateResult(&mut activate_hr, &mut activated_unknown).map_err(|e| {
            format!(
                "{}: {e}",
                tr("GetActivateResult falhou", "GetActivateResult failed")
            )
        })?;
        activate_hr.ok().map_err(|e| {
            if is_en() {
                format!("Windows refused capture for process PID {pid}: {e}")
            } else {
                format!("Windows recusou captura do processo PID {pid}: {e}")
            }
        })?;

        let audio_client: IAudioClient = activated_unknown
            .ok_or_else(|| {
                tr(
                    "Interface IAudioClient retornada vazia.",
                    "Returned IAudioClient interface was empty.",
                )
                .to_string()
            })?
            .cast()
            .map_err(|e| {
                format!(
                    "{}: {e}",
                    tr("Falha ao converter para IAudioClient", "Failed to cast to IAudioClient")
                )
            })?;

        // Request stereo 32-bit IEEE Float at the exact target sample rate (matching VB-CABLE)
        let capture_sr = target_sr.max(44100);
        let format_ex = WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_IEEE_FLOAT_TAG,
            nChannels: 2,
            nSamplesPerSec: capture_sr,
            nAvgBytesPerSec: capture_sr * 8,
            nBlockAlign: 8,
            wBitsPerSample: 32,
            cbSize: 0,
        };

        audio_client
            .Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
                0,
                0,
                &format_ex,
                None,
            )
            .map_err(|e| {
                if is_en() {
                    format!("IAudioClient::Initialize failed for PID {pid}: {e}")
                } else {
                    format!("IAudioClient::Initialize falhou para PID {pid}: {e}")
                }
            })?;

        let sample_event = CreateEventW(None, false, false, PCWSTR::null()).map_err(|e| {
            format!(
                "{}: {e}",
                tr("Falha ao criar evento de buffer WASAPI", "Failed to create WASAPI buffer event")
            )
        })?;

        if let Err(e) = audio_client.SetEventHandle(sample_event) {
            let _ = CloseHandle(sample_event);
            return Err(format!("{}: {e}", tr("SetEventHandle falhou", "SetEventHandle failed")));
        }

        let capture_client: IAudioCaptureClient = match audio_client.GetService() {
            Ok(c) => c,
            Err(e) => {
                let _ = CloseHandle(sample_event);
                return Err(format!(
                    "{}: {e}",
                    tr("GetService(IAudioCaptureClient) falhou", "GetService(IAudioCaptureClient) failed")
                ));
            }
        };

        if let Err(e) = audio_client.Start() {
            let _ = CloseHandle(sample_event);
            return Err(format!(
                "{}: {e}",
                tr("IAudioClient::Start falhou", "IAudioClient::Start failed")
            ));
        }

        // Signal caller that capture is live!
        let _ = ready_tx.try_send(Ok(()));

        let max_queue_samples = ((target_sr as usize) * 90 / 1000).max(1024) * 2;
        let mut smoothed_peak = 0.0f32;

        while running.load(Ordering::Relaxed) {
            let _ = WaitForSingleObject(sample_event, 40);
            if !running.load(Ordering::Relaxed) {
                break;
            }

            let mut block_peak = 0.0f32;

            loop {
                let packet_len = match capture_client.GetNextPacketSize() {
                    Ok(n) => n,
                    Err(_) => {
                        running.store(false, Ordering::SeqCst);
                        break;
                    }
                };
                if packet_len == 0 {
                    break;
                }

                let mut data_ptr = std::ptr::null_mut();
                let mut num_frames = 0u32;
                let mut flags = 0u32;

                if capture_client
                    .GetBuffer(&mut data_ptr, &mut num_frames, &mut flags, None, None)
                    .is_err()
                {
                    running.store(false, Ordering::SeqCst);
                    break;
                }

                let n_frames = num_frames as usize;
                let is_silent = (flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)) != 0;

                if n_frames > 0 && !is_silent && !data_ptr.is_null() {
                    let samples = std::slice::from_raw_parts(
                        data_ptr as *const f32,
                        n_frames * 2,
                    );
                    for &s in samples {
                        let a = s.abs();
                        if a > block_peak {
                            block_peak = a;
                        }
                    }

                    if let Some(mut q) = queue.try_lock() {
                        if q.len() > max_queue_samples {
                            let excess = q.len() - max_queue_samples / 2;
                            let drain_even = excess - (excess % 2);
                            q.drain(..drain_even);
                        }
                        if capture_sr == target_sr {
                            q.extend(samples.iter().copied());
                        } else {
                            let out_frames = ((n_frames as f64) * (target_sr as f64)
                                / (capture_sr as f64))
                                .round() as usize;
                            let ratio = (n_frames as f64) / (out_frames.max(1) as f64);
                            for i in 0..out_frames {
                                let pos = (i as f64) * ratio;
                                let idx0 = (pos.floor() as usize).min(n_frames - 1);
                                let idx1 = (idx0 + 1).min(n_frames - 1);
                                let frac = (pos - idx0 as f64) as f32;
                                let l = samples[idx0 * 2] * (1.0 - frac)
                                    + samples[idx1 * 2] * frac;
                                let r = samples[idx0 * 2 + 1] * (1.0 - frac)
                                    + samples[idx1 * 2 + 1] * frac;
                                q.push_back(l);
                                q.push_back(r);
                            }
                        }
                    }
                }

                let _ = capture_client.ReleaseBuffer(num_frames);
            }

            // Smooth live VU level readout
            smoothed_peak = if block_peak > smoothed_peak {
                block_peak
            } else {
                smoothed_peak * 0.78
            };
            if smoothed_peak < 0.002 {
                smoothed_peak = 0.0;
            }
            peak_bits.store(smoothed_peak.clamp(0.0, 1.0).to_bits(), Ordering::Relaxed);
        }

        let _ = audio_client.Stop();
        let _ = CloseHandle(sample_event);
        Ok(())
    }
}
