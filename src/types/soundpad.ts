export type ThemeMode = "dark" | "light" | "system";
export type ClippingPolicy = "soft_limiter" | "hard_clamp" | "auto_normalize";
export type AudioRoutingMode = "vb_cable" | "capture_apo";

export type SortMode =
  | "custom_order"
  | "name_asc"
  | "name_desc"
  | "newest"
  | "oldest"
  | "duration_asc"
  | "duration_desc"
  | "most_played";

export type ViewMode = "grid" | "list";

export type NavigationTab =
  | "all_sounds"
  | "favorites"
  | "collection"
  | "app_bridge"
  | "downloader"
  | "editor"
  | "tutorial"
  | "about"
  | "settings";

export interface RunningAppInfo {
  pid: number;
  name: string;
  exe_name: string;
  window_title: string;
  has_active_audio: boolean;
}

export interface AppCaptureStatus {
  active: boolean;
  pid: number | null;
  app_name: string | null;
  volume: number;
  peak_level: number;
  error: string | null;
}

export interface SoundRecord {
  id: string;
  file_path: string;
  file_hash: string;
  title: string;
  file_name: string;
  format: string;
  duration_ms: number;
  sample_rate: number;
  channels: number;
  file_size_bytes: number;
  is_favorite: boolean;
  volume_gain: number; // 0.0 to 3.0 (default 1.0 = 100%)
  speed_ratio: number; // 0.50 to 2.00 (default 1.00 = 1.00x)
  play_count: number;
  custom_order: number;
  hotkey: string | null;
  is_missing: boolean;
  created_at: string;
  updated_at: string;
  last_played_at: string | null;
}

export interface CollectionRecord {
  id: string;
  name: string;
  icon: string;
  sort_order: number;
  sound_ids: string[];
  created_at: string;
}

export interface AppSettings {
  theme: ThemeMode;
  library_path: string | null;
  start_with_windows: boolean;
  minimize_to_tray: boolean;
  language: string;
  routing_mode?: AudioRoutingMode;
  apo_mic_endpoint_guid?: string | null;
  output_device_name: string | null;
  monitor_device_name: string | null;
  enable_local_monitoring: boolean;
  monitor_volume?: number;
  input_mic_device_name?: string | null;
  enable_mic_passthrough?: boolean;
  mic_volume?: number;
  master_volume: number;
  allow_concurrent_playback: boolean;
  max_concurrent_voices: number;
  clipping_policy: ClippingPolicy;
  persist_individual_volume: boolean;
  persist_individual_speed: boolean;
  stop_all_hotkey: string;
}

export interface AudioDeviceInfo {
  id: string;
  name: string;
  is_default: boolean;
  is_vb_cable: boolean;
  sample_rate: number;
  channels: number;
  status: string;
}

export interface VbCableStatus {
  detected: boolean;
  cable_input_device: AudioDeviceInfo | null;
  default_output_device: AudioDeviceInfo | null;
  diagnostic_message: string;
  windows_listen_conflict?: boolean;
  windows_listen_mic_name?: string | null;
}

export interface ApoMicEndpoint {
  endpoint_id: string;
  endpoint_guid: string;
  name: string;
  is_default: boolean;
  apo_installed: boolean;
}

export interface ApoRuntimeTelemetry {
  bus_connected: boolean;
  apo_active_instances: number;
  apo_sample_rate: number;
  apo_channels: number;
  apo_heartbeat: number;
}

export interface ApoSystemStatus {
  dll_bundled: boolean;
  dll_installed: boolean;
  com_registered: boolean;
  endpoints: ApoMicEndpoint[];
  runtime: ApoRuntimeTelemetry;
}

export interface ApoProbeResult {
  verified: boolean;
  runtime: ApoRuntimeTelemetry;
}

export interface PlaybackVoiceStatus {
  voice_id: string;
  sound_id: string;
  is_paused: boolean;
  progress_ms: number;
  duration_ms: number;
  volume_gain: number;
  speed_ratio: number;
}

export interface EngineSnapshot {
  active_voices: PlaybackVoiceStatus[];
  finished_sound_ids: string[];
  active_output_device: string;
  sample_rate: number;
}

export interface TimelineClip {
  id: string;
  source_start_frame: number;
  source_end_frame: number;
  timeline_start_frame: number;
  gain: number;
  label: string;
}

export interface EditorWaveformPayload {
  sound_id: string;
  title: string;
  file_path: string;
  sample_rate: number;
  total_frames: number;
  duration_ms: number;
  peaks_low: number[];
  peaks_med: number[];
  peaks_high: number[];
  initial_clip: TimelineClip;
}

export interface MediaMetadataPreview {
  url: string;
  platform: string;
  title: string;
  uploader: string;
  duration_seconds: number;
  thumbnail_url: string | null;
  suggested_filename: string;
}

export interface DownloadTaskStatus {
  task_id: string;
  url: string;
  platform: string;
  title: string;
  format: string;
  progress_percent: number;
  status: "fetching" | "downloading" | "converting" | "completed" | "failed" | "cancelled";
  status_detail: string;
  imported_sound: SoundRecord | null;
  error_message: string | null;
}

export interface ExternalToolStatus {
  yt_dlp_available: boolean;
  yt_dlp_path: string | null;
  ffmpeg_available: boolean;
  ffmpeg_path: string | null;
}
