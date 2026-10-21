use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum ThemeMode {
    Dark,
    Light,
    System,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum ClippingPolicy {
    SoftLimiter,
    HardClamp,
    AutoNormalize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub theme: ThemeMode,
    pub library_path: Option<String>,
    pub start_with_windows: bool,
    pub minimize_to_tray: bool,
    pub language: String,

    // Audio & VB-CABLE Routing
    pub output_device_name: Option<String>,
    pub monitor_device_name: Option<String>,
    pub enable_local_monitoring: bool,
    pub master_volume: f32,
    pub allow_concurrent_playback: bool,
    pub max_concurrent_voices: usize,
    pub clipping_policy: ClippingPolicy,

    // Independent Persistence Policies (Section 13)
    pub persist_individual_volume: bool,
    pub persist_individual_speed: bool,

    // Global Shortcuts
    pub stop_all_hotkey: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: ThemeMode::Dark,
            library_path: None,
            start_with_windows: false,
            minimize_to_tray: false,
            language: "pt-BR".to_string(),
            output_device_name: None,
            monitor_device_name: None,
            enable_local_monitoring: true,
            master_volume: 1.0,
            allow_concurrent_playback: false,
            max_concurrent_voices: 8,
            clipping_policy: ClippingPolicy::SoftLimiter,
            persist_individual_volume: true,
            persist_individual_speed: true,
            stop_all_hotkey: "Alt+Shift+S".to_string(),
        }
    }
}
