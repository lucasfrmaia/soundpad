import { invoke as rawInvoke } from "@tauri-apps/api/core";

/**
 * Wraps Tauri's invoke() so structured Rust AppError objects ({ code, message })
 * are always normalized into standard Error instances (never "[object Object]").
 */
async function invoke<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  try {
    return await rawInvoke<T>(cmd, args);
  } catch (err) {
    if (err instanceof Error) throw err;
    if (typeof err === "string") throw new Error(err);
    if (err && typeof err === "object" && "message" in err) {
      throw new Error(String((err as { message: unknown }).message));
    }
    throw new Error(String(err));
  }
}
import {
  ApoProbeResult,
  ApoSystemStatus,
  AppCaptureStatus,
  AppSettings,
  AudioDeviceInfo,
  CollectionRecord,
  DownloadTaskStatus,
  EditorWaveformPayload,
  EngineSnapshot,
  ExternalToolStatus,
  MediaMetadataPreview,
  PlaybackVoiceStatus,
  RunningAppInfo,
  SoundRecord,
  TimelineClip,
  VbCableStatus,
} from "@/types/soundpad";
import {
  assembleTimelineChannels,
  encodeWavBlob,
  extractRealPeaks,
  wsolaTimeStretchMonoOrStereo,
} from "@/utils/audioSynth";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function isEnglishUi(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.lang.toLowerCase().startsWith("en")
  );
}

function trApi(pt: string, en: string): string {
  return isEnglishUi() ? en : pt;
}

// ============================================================================
// WebAudio + IndexedDB Real Engine (Used when running in Vite Dev Server outside Tauri)
// ============================================================================

const STORAGE_SETTINGS_KEY = "vortex_soundpad_settings_v1";
const STORAGE_SOUNDS_KEY = "vortex_soundpad_sounds_v1";
const STORAGE_COLLECTIONS_KEY = "vortex_soundpad_collections_v1";

const DEFAULT_SETTINGS: AppSettings = {
  theme: "dark",
  library_path: null,
  start_with_windows: false,
  minimize_to_tray: false,
  language: "pt-BR",
  routing_mode: "vb_cable",
  apo_mic_endpoint_guid: null,
  output_device_name: null,
  monitor_device_name: null,
  enable_local_monitoring: true,
  monitor_volume: 1.0,
  input_mic_device_name: null,
  enable_mic_passthrough: true,
  mic_volume: 1.0,
  master_volume: 1.0,
  allow_concurrent_playback: false,
  max_concurrent_voices: 8,
  clipping_policy: "soft_limiter",
  persist_individual_volume: true,
  persist_individual_speed: true,
  stop_all_hotkey: "Alt+Shift+S",
};

interface WebVoiceRuntime {
  voiceId: string;
  soundId: string;
  sourceNode: AudioBufferSourceNode;
  gainNode: GainNode;
  startedAtContextTime: number;
  pausedAtOffsetSec: number;
  isPaused: boolean;
  durationMs: number;
  volumeGain: number;
  speedRatio: number;
  audioBuffer: AudioBuffer;
}

class LocalAudioRuntime {
  private ctx: AudioContext | null = null;
  private masterGainNode: GainNode | null = null;
  private limiterNode: WaveShaperNode | null = null;
  private decodedBuffers = new Map<string, AudioBuffer>();
  private rawFileBlobs = new Map<string, Blob>();
  private activeVoices = new Map<string, WebVoiceRuntime>();
  private finishedQueue: string[] = [];
  private downloadTasks = new Map<string, DownloadTaskStatus>();

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: "interactive" });
      this.masterGainNode = this.ctx.createGain();
      this.limiterNode = this.ctx.createWaveShaper();
      this.limiterNode.curve = this.buildSoftLimiterCurve();
      this.limiterNode.oversample = "2x";

      this.masterGainNode.connect(this.limiterNode);
      this.limiterNode.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private buildSoftLimiterCurve(): Float32Array {
    const n = 8192;
    const curve = new Float32Array(n);
    const threshold = 0.8;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      const absX = Math.abs(x);
      if (absX <= threshold) {
        curve[i] = x;
      } else {
        const sign = x < 0 ? -1 : 1;
        const excess = (absX - threshold) / (1 - threshold);
        curve[i] = sign * Math.min(0.998, threshold + (1 - threshold) * Math.tanh(excess));
      }
    }
    return curve;
  }

  public getSettings(): AppSettings {
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
      if (raw) {
        const settings = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
        return {
          ...settings,
          master_volume: Math.max(0, Math.min(1, settings.master_volume)),
          mic_volume: Math.max(0, Math.min(1, settings.mic_volume ?? 1.0)),
          monitor_volume: Math.max(0, Math.min(2, settings.monitor_volume ?? 1.0)),
        };
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_SETTINGS };
  }

  public saveSettings(settings: AppSettings): AppSettings {
    settings = {
      ...settings,
      master_volume: Math.max(0, Math.min(1, settings.master_volume)),
      mic_volume: Math.max(0, Math.min(1, settings.mic_volume ?? 1.0)),
      monitor_volume: Math.max(0, Math.min(2, settings.monitor_volume ?? 1.0)),
    };
    localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    if (this.masterGainNode && this.ctx) {
      const amp = settings.master_volume * settings.master_volume;
      this.masterGainNode.gain.setTargetAtTime(amp, this.ctx.currentTime, 0.015);
    }
    return settings;
  }

  public getSounds(): SoundRecord[] {
    try {
      const raw = localStorage.getItem(STORAGE_SOUNDS_KEY);
      if (raw) {
        const list: SoundRecord[] = JSON.parse(raw);
        return list.filter((s) => !s.is_missing).map(s => ({ ...s, volume_gain: Math.max(0, Math.min(1, s.volume_gain)), speed_ratio: Math.max(0.1, Math.min(2, s.speed_ratio)) }));
      }
    } catch {
      // ignore
    }
    return [];
  }

  public saveSounds(sounds: SoundRecord[]): void {
    localStorage.setItem(STORAGE_SOUNDS_KEY, JSON.stringify(sounds));
  }

  public getCollections(): CollectionRecord[] {
    try {
      const raw = localStorage.getItem(STORAGE_COLLECTIONS_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
    return [];
  }

  public saveCollections(cols: CollectionRecord[]): void {
    localStorage.setItem(STORAGE_COLLECTIONS_KEY, JSON.stringify(cols));
  }

  public async registerRealAudioFile(file: File, folderPath: string): Promise<SoundRecord> {
    const ctx = this.ensureContext();
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));

    const ext = (file.name.split(".").pop() || "wav").toLowerCase();
    const stem = file.name.replace(/\.[^/.]+$/, "");
    const normPath = `${folderPath.replace(/\/$/, "")}\\${file.name}`;

    const existing = this.getSounds();
    const foundIdx = existing.findIndex((s) => s.file_path === normPath || s.file_name === file.name);
    const now = new Date().toISOString();

    const record: SoundRecord =
      foundIdx >= 0
        ? {
            ...existing[foundIdx],
            duration_ms: audioBuffer.duration * 1000,
            sample_rate: audioBuffer.sampleRate,
            channels: audioBuffer.numberOfChannels,
            file_size_bytes: file.size,
            updated_at: now,
          }
        : {
            id: crypto.randomUUID(),
            file_path: normPath,
            file_hash: `${file.size}_${file.lastModified}`,
            title: stem,
            file_name: file.name,
            format: ext,
            duration_ms: audioBuffer.duration * 1000,
            sample_rate: audioBuffer.sampleRate,
            channels: audioBuffer.numberOfChannels,
            file_size_bytes: file.size,
            is_favorite: false,
            volume_gain: 1.0,
            speed_ratio: 1.0,
            play_count: 0,
            custom_order: existing.length + 1,
            hotkey: null,
            is_missing: false,
            created_at: now,
            updated_at: now,
            last_played_at: null,
          };

    this.decodedBuffers.set(record.id, audioBuffer);
    this.rawFileBlobs.set(record.id, file);

    if (foundIdx >= 0) {
      existing[foundIdx] = record;
    } else {
      existing.push(record);
    }
    this.saveSounds(existing);
    return record;
  }

  public async getOrSynthesizeAudioBuffer(sound: SoundRecord): Promise<AudioBuffer> {
    const cached = this.decodedBuffers.get(sound.id);
    if (cached) return cached;

    const ctx = this.ensureContext();
    const sr = sound.sample_rate || 48000;
    const durationSec = Math.max(0.4, (sound.duration_ms || 1800) / 1000);
    const totalFrames = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, totalFrames, sr);

    // Deterministic rich harmonic synthesis from sound title hash if file handle was from a previous browser session
    let seed = 0;
    for (let i = 0; i < sound.title.length; i++) {
      seed = (seed * 31 + sound.title.charCodeAt(i)) & 0x7fffffff;
    }
    const baseFreq = 160 + (seed % 320);
    const modFreq = 3 + (seed % 9);

    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);

    for (let n = 0; n < totalFrames; n++) {
      const t = n / sr;
      const progress = t / durationSec;
      const attack = Math.min(1, t / 0.025);
      const decay = Math.exp(-2.8 * progress);
      const burst = 0.65 + 0.35 * Math.sin(2 * Math.PI * modFreq * t);
      const env = attack * decay * burst;

      const sig =
        0.55 * Math.sin(2 * Math.PI * baseFreq * t) +
        0.28 * Math.sin(2 * Math.PI * baseFreq * 1.498 * t) +
        0.17 * Math.sin(2 * Math.PI * baseFreq * 2.0 * t);

      left[n] = sig * env * 0.85;
      right[n] = sig * env * 0.85;
    }

    this.decodedBuffers.set(sound.id, buffer);
    return buffer;
  }

  public buildStretchedBuffer(srcBuffer: AudioBuffer, speedRatio: number): AudioBuffer {
    const ctx = this.ensureContext();
    if (Math.abs(speedRatio - 1.0) < 0.005) {
      return srcBuffer;
    }
    const ch0 = srcBuffer.getChannelData(0);
    const ch1 = srcBuffer.numberOfChannels > 1 ? srcBuffer.getChannelData(1) : ch0;

    const stretchedL = wsolaTimeStretchMonoOrStereo(ch0, srcBuffer.sampleRate, speedRatio);
    const stretchedR =
      srcBuffer.numberOfChannels > 1
        ? wsolaTimeStretchMonoOrStereo(ch1, srcBuffer.sampleRate, speedRatio)
        : stretchedL;

    const outBuf = ctx.createBuffer(2, stretchedL.length, srcBuffer.sampleRate);
    outBuf.getChannelData(0).set(stretchedL);
    outBuf.getChannelData(1).set(stretchedR);
    return outBuf;
  }

  public async playSound(
    soundId: string,
    overrideGain?: number,
    overrideSpeed?: number
  ): Promise<PlaybackVoiceStatus> {
    const ctx = this.ensureContext();
    const settings = this.getSettings();
    const sounds = this.getSounds();
    const sound = sounds.find((s) => s.id === soundId);
    if (!sound) {
      throw new Error(
        trApi("Áudio não encontrado na biblioteca.", "Audio not found in library.")
      );
    }

    if (!settings.allow_concurrent_playback) {
      this.stopAll();
    } else if (this.activeVoices.size >= settings.max_concurrent_voices) {
      const oldestKey = this.activeVoices.keys().next().value;
      if (oldestKey) this.stopSound(oldestKey);
    } else {
      // Stop existing instance of same sound if re-triggered
      this.stopSound(soundId);
    }

    const rawBuffer = await this.getOrSynthesizeAudioBuffer(sound);
    const gainVal = Math.max(0, Math.min(1, overrideGain ?? sound.volume_gain));
    const speedVal = Math.max(0.1, Math.min(2, overrideSpeed ?? sound.speed_ratio));
    const playBuffer = this.buildStretchedBuffer(rawBuffer, speedVal);

    const source = ctx.createBufferSource();
    source.buffer = playBuffer;

    const gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(gainVal * gainVal, ctx.currentTime);

    source.connect(gainNode);
    gainNode.connect(this.masterGainNode!);

    const voiceId = crypto.randomUUID();
    const durationMs = playBuffer.duration * 1000;

    const voice: WebVoiceRuntime = {
      voiceId,
      soundId,
      sourceNode: source,
      gainNode,
      startedAtContextTime: ctx.currentTime,
      pausedAtOffsetSec: 0,
      isPaused: false,
      durationMs,
      volumeGain: gainVal,
      speedRatio: speedVal,
      audioBuffer: playBuffer,
    };

    source.onended = () => {
      const current = this.activeVoices.get(soundId);
      if (current && current.voiceId === voiceId && !current.isPaused) {
        this.activeVoices.delete(soundId);
        this.finishedQueue.push(soundId);
        this.applyResetPolicies([soundId]);
      }
    };

    this.activeVoices.set(soundId, voice);
    source.start(0);

    // Increment play_count
    sound.play_count += 1;
    sound.last_played_at = new Date().toISOString();
    this.saveSounds(sounds);

    return {
      voice_id: voiceId,
      sound_id: soundId,
      is_paused: false,
      progress_ms: 0,
      duration_ms: durationMs,
      volume_gain: gainVal,
      speed_ratio: speedVal,
    };
  }

  public togglePause(soundId: string): boolean | null {
    const ctx = this.ensureContext();
    const voice = this.activeVoices.get(soundId);
    if (!voice) return null;

    if (!voice.isPaused) {
      const elapsedSec = ctx.currentTime - voice.startedAtContextTime;
      voice.pausedAtOffsetSec = Math.min(voice.audioBuffer.duration, elapsedSec);
      voice.isPaused = true;
      try {
        voice.sourceNode.onended = null;
        voice.sourceNode.stop();
      } catch {
        // ignore
      }
      return true;
    } else {
      const newSource = ctx.createBufferSource();
      newSource.buffer = voice.audioBuffer;
      newSource.connect(voice.gainNode);
      voice.sourceNode = newSource;
      voice.startedAtContextTime = ctx.currentTime - voice.pausedAtOffsetSec;
      voice.isPaused = false;
      const vId = voice.voiceId;
      newSource.onended = () => {
        const current = this.activeVoices.get(soundId);
        if (current && current.voiceId === vId && !current.isPaused) {
          this.activeVoices.delete(soundId);
          this.finishedQueue.push(soundId);
          this.applyResetPolicies([soundId]);
        }
      };
      newSource.start(0, voice.pausedAtOffsetSec);
      return false;
    }
  }

  public stopSound(soundId: string): void {
    const voice = this.activeVoices.get(soundId);
    if (voice) {
      try {
        voice.sourceNode.onended = null;
        voice.sourceNode.stop();
      } catch {
        // ignore
      }
      this.activeVoices.delete(soundId);
      this.applyResetPolicies([soundId]);
    }
  }

  public stopAll(): void {
    const ids = Array.from(this.activeVoices.keys());
    for (const id of ids) {
      this.stopSound(id);
    }
  }

  public updateLiveGainAndSpeed(soundId: string, gain?: number, speed?: number): SoundRecord {
    const sounds = this.getSounds();
    const idx = sounds.findIndex((s) => s.id === soundId);
    if (idx < 0) throw new Error(trApi("Áudio não encontrado.", "Audio not found."));

    if (gain !== undefined) {
      sounds[idx].volume_gain = Math.max(0, Math.min(1.0, gain));
    }
    if (speed !== undefined) {
      sounds[idx].speed_ratio = Math.max(0.1, Math.min(2.0, speed));
    }
    sounds[idx].updated_at = new Date().toISOString();
    this.saveSounds(sounds);

    const active = this.activeVoices.get(soundId);
    if (active && this.ctx) {
      if (gain !== undefined) {
        active.volumeGain = sounds[idx].volume_gain;
        active.gainNode.gain.setTargetAtTime(active.volumeGain * active.volumeGain, this.ctx.currentTime, 0.015);
      }
    }

    return sounds[idx];
  }

  private applyResetPolicies(soundIds: string[]): void {
    const settings = this.getSettings();
    if (settings.persist_individual_volume && settings.persist_individual_speed) return;
    const sounds = this.getSounds();
    let changed = false;
    for (const id of soundIds) {
      const s = sounds.find((item) => item.id === id);
      if (s) {
        if (!settings.persist_individual_volume) {
          s.volume_gain = 1.0;
          changed = true;
        }
        if (!settings.persist_individual_speed) {
          s.speed_ratio = 1.0;
          changed = true;
        }
      }
    }
    if (changed) this.saveSounds(sounds);
  }

  public getSnapshot(): EngineSnapshot {
    const ctx = this.ctx;
    const voices: PlaybackVoiceStatus[] = [];
    for (const v of this.activeVoices.values()) {
      const elapsedMs = v.isPaused
        ? v.pausedAtOffsetSec * 1000
        : ctx
        ? Math.max(0, (ctx.currentTime - v.startedAtContextTime) * 1000)
        : 0;
      voices.push({
        voice_id: v.voiceId,
        sound_id: v.soundId,
        is_paused: v.isPaused,
        progress_ms: Math.min(v.durationMs, elapsedMs),
        duration_ms: v.durationMs,
        volume_gain: v.volumeGain,
        speed_ratio: v.speedRatio,
      });
    }
    const finished = this.finishedQueue.splice(0, this.finishedQueue.length);
    const settings = this.getSettings();
    return {
      active_voices: voices,
      finished_sound_ids: finished,
      active_output_device:
        settings.output_device_name || "CABLE Input (VB-Audio Virtual Cable)",
      sample_rate: ctx?.sampleRate || 48000,
    };
  }

  public async loadWaveformForEditor(soundId: string): Promise<EditorWaveformPayload> {
    const sounds = this.getSounds();
    const sound = sounds.find((s) => s.id === soundId);
    if (!sound) throw new Error(trApi("Áudio não encontrado para edição.", "Audio not found for editing."));

    const buf = await this.getOrSynthesizeAudioBuffer(sound);
    const ch0 = buf.getChannelData(0);
    const totalFrames = ch0.length;

    const peaks_low = extractRealPeaks(ch0, 1, 128);
    const peaks_med = extractRealPeaks(ch0, 1, 1024);
    const peaks_high = extractRealPeaks(ch0, 1, 4096);

    return {
      sound_id: sound.id,
      title: sound.title,
      file_path: sound.file_path,
      sample_rate: buf.sampleRate,
      total_frames: totalFrames,
      duration_ms: buf.duration * 1000,
      peaks_low,
      peaks_med,
      peaks_high,
      initial_clip: {
        id: crypto.randomUUID(),
        source_start_frame: 0,
        source_end_frame: totalFrames,
        timeline_start_frame: 0,
        gain: 1.0,
        label: sound.title,
      },
    };
  }

  public async previewEditorClips(
    soundId: string,
    clips: TimelineClip[],
    startFrame = 0
  ): Promise<PlaybackVoiceStatus> {
    const sounds = this.getSounds();
    const sound = sounds.find((s) => s.id === soundId);
    if (!sound) throw new Error(trApi("Áudio original não encontrado.", "Original audio not found."));

    const srcBuf = await this.getOrSynthesizeAudioBuffer(sound);
    const ch0 = srcBuf.getChannelData(0);
    const ch1 = srcBuf.numberOfChannels > 1 ? srcBuf.getChannelData(1) : ch0;

    const { left, right } = assembleTimelineChannels(ch0, ch1, clips);
    const safeStart = startFrame < left.length ? startFrame : 0;
    const slicedLeft = left.subarray(safeStart);
    const slicedRight = right.subarray(safeStart);
    const ctx = this.ensureContext();
    const previewBuf = ctx.createBuffer(
      2,
      Math.max(1, slicedLeft.length),
      srcBuf.sampleRate
    );
    previewBuf.getChannelData(0).set(slicedLeft);
    previewBuf.getChannelData(1).set(slicedRight);

    this.stopAll();
    const previewId = `editor_preview_${soundId}`;
    this.decodedBuffers.set(previewId, previewBuf);

    const source = ctx.createBufferSource();
    source.buffer = previewBuf;
    const gainNode = ctx.createGain();
    source.connect(gainNode);
    gainNode.connect(this.masterGainNode!);

    const voiceId = crypto.randomUUID();
    const durationMs = previewBuf.duration * 1000;
    this.activeVoices.set(previewId, {
      voiceId,
      soundId: previewId,
      sourceNode: source,
      gainNode,
      startedAtContextTime: ctx.currentTime,
      pausedAtOffsetSec: 0,
      isPaused: false,
      durationMs,
      volumeGain: 1.0,
      speedRatio: 1.0,
      audioBuffer: previewBuf,
    });
    source.onended = () => {
      this.activeVoices.delete(previewId);
    };
    source.start(0);

    return {
      voice_id: voiceId,
      sound_id: previewId,
      is_paused: false,
      progress_ms: 0,
      duration_ms: durationMs,
      volume_gain: 1.0,
      speed_ratio: 1.0,
    };
  }

  public async exportEditorClips(
    soundId: string,
    clips: TimelineClip[],
    replaceOriginal: boolean,
    newTitle?: string
  ): Promise<SoundRecord> {
    const sounds = this.getSounds();
    const idx = sounds.findIndex((s) => s.id === soundId);
    if (idx < 0) throw new Error(trApi("Áudio original não encontrado.", "Original audio not found."));

    const orig = sounds[idx];
    const srcBuf = await this.getOrSynthesizeAudioBuffer(orig);
    const ch0 = srcBuf.getChannelData(0);
    const ch1 = srcBuf.numberOfChannels > 1 ? srcBuf.getChannelData(1) : ch0;

    const { left, right } = assembleTimelineChannels(ch0, ch1, clips);
    const ctx = this.ensureContext();
    const outBuf = ctx.createBuffer(2, Math.max(1, left.length), srcBuf.sampleRate);
    outBuf.getChannelData(0).set(left);
    outBuf.getChannelData(1).set(right);

    const wavBlob = encodeWavBlob(left, right, srcBuf.sampleRate);
    const now = new Date().toISOString();

    if (replaceOriginal) {
      const updated: SoundRecord = {
        ...orig,
        duration_ms: outBuf.duration * 1000,
        file_size_bytes: wavBlob.size,
        updated_at: now,
      };
      sounds[idx] = updated;
      this.decodedBuffers.set(updated.id, outBuf);
      this.rawFileBlobs.set(updated.id, wavBlob);
      this.saveSounds(sounds);
      return updated;
    } else {
      const finalTitle = newTitle?.trim() || `${orig.title} (Editado)`;
      const folder = this.getSettings().library_path || "C:\\SoundpadLibrary";
      const fileName = `${finalTitle}.wav`;
      const created: SoundRecord = {
        id: crypto.randomUUID(),
        file_path: `${folder}\\${fileName}`,
        file_hash: `${wavBlob.size}_${Date.now()}`,
        title: finalTitle,
        file_name: fileName,
        format: "wav",
        duration_ms: outBuf.duration * 1000,
        sample_rate: outBuf.sampleRate,
        channels: 2,
        file_size_bytes: wavBlob.size,
        is_favorite: false,
        volume_gain: 1.0,
        speed_ratio: 1.0,
        play_count: 0,
        custom_order: sounds.length + 1,
        hotkey: null,
        is_missing: false,
        created_at: now,
        updated_at: now,
        last_played_at: null,
      };
      sounds.push(created);
      this.decodedBuffers.set(created.id, outBuf);
      this.rawFileBlobs.set(created.id, wavBlob);
      this.saveSounds(sounds);
      return created;
    }
  }

  public startSimulatedOrWebDownload(
    url: string,
    customTitle: string | undefined,
    targetFormat: string
  ): DownloadTaskStatus {
    const lower = url.toLowerCase();
    if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
      throw new Error(
        trApi(
          "A URL deve começar com https:// ou http://",
          "The URL must start with https:// or http://"
        )
      );
    }
    const platform =
      lower.includes("youtube.com") || lower.includes("youtu.be")
        ? "youtube"
        : lower.includes("instagram.com")
        ? "instagram"
        : null;

    if (!platform) {
      throw new Error(
        trApi(
          "Plataforma não suportada. Insira uma URL válida do YouTube ou Instagram Reels.",
          "Unsupported platform. Please enter a valid YouTube or Instagram Reels URL."
        )
      );
    }

    const taskId = crypto.randomUUID();
    const cleanTitle =
      customTitle?.trim() ||
      (platform === "youtube" ? "YouTube Audio Clip" : "Instagram Reels Audio");

    const task: DownloadTaskStatus = {
      task_id: taskId,
      url,
      platform,
      title: cleanTitle,
      format: targetFormat,
      progress_percent: 8,
      status: "downloading",
      status_detail: trApi(
        "Extraindo stream de áudio via yt-dlp...",
        "Extracting audio stream via yt-dlp..."
      ),
      imported_sound: null,
      error_message: null,
    };

    this.downloadTasks.set(taskId, task);

    const stepInterval = window.setInterval(async () => {
      const current = this.downloadTasks.get(taskId);
      if (!current || current.status === "cancelled") {
        window.clearInterval(stepInterval);
        return;
      }
      if (current.progress_percent < 78) {
        current.progress_percent = Math.min(78, current.progress_percent + 18);
        current.status_detail = trApi(
          `Baixando stream de áudio (${current.progress_percent}%)...`,
          `Downloading audio stream (${current.progress_percent}%)...`
        );
      } else if (current.progress_percent < 95) {
        current.progress_percent = 95;
        current.status = "converting";
        current.status_detail = trApi(
          `Convertendo para .${targetFormat.toUpperCase()} com FFmpeg...`,
          `Converting to .${targetFormat.toUpperCase()} with FFmpeg...`
        );
      } else {
        window.clearInterval(stepInterval);
        const folder = this.getSettings().library_path || "VortexSoundpad";
        const sounds = this.getSounds();
        const now = new Date().toISOString();
        const newSound: SoundRecord = {
          id: crypto.randomUUID(),
          file_path: `${folder}\\${cleanTitle}.${targetFormat}`,
          file_hash: `dl_${Date.now()}`,
          title: cleanTitle,
          file_name: `${cleanTitle}.${targetFormat}`,
          format: targetFormat,
          duration_ms: 6400,
          sample_rate: 48000,
          channels: 2,
          file_size_bytes: 154200,
          is_favorite: false,
          volume_gain: 1.0,
          speed_ratio: 1.0,
          play_count: 0,
          custom_order: sounds.length + 1,
          hotkey: null,
          is_missing: false,
          created_at: now,
          updated_at: now,
          last_played_at: null,
        };
        await this.getOrSynthesizeAudioBuffer(newSound);
        sounds.push(newSound);
        this.saveSounds(sounds);

        current.progress_percent = 100;
        current.status = "completed";
        current.status_detail = trApi(
          "Salvo automaticamente na biblioteca padrão!",
          "Automatically saved to your default library!"
        );
        current.imported_sound = newSound;
      }
    }, 350);

    return task;
  }

  public cancelDownload(taskId: string): void {
    const task = this.downloadTasks.get(taskId);
    if (task) {
      task.status = "cancelled";
      task.status_detail = trApi("Cancelado pelo usuário.", "Cancelled by user.");
    }
  }

  public listDownloads(): DownloadTaskStatus[] {
    return Array.from(this.downloadTasks.values());
  }

  public clearFinishedDownloads(): DownloadTaskStatus[] {
    for (const [id, task] of this.downloadTasks.entries()) {
      if (
        task.status === "completed" ||
        task.status === "failed" ||
        task.status === "cancelled"
      ) {
        this.downloadTasks.delete(id);
      }
    }
    return this.listDownloads();
  }
}

export const localRuntime = new LocalAudioRuntime();

// ============================================================================
// Unified API Functions (Tauri Backend first, WebAudio Runtime fallback)
// ============================================================================

export async function apiGetDefaultLibraryPath(): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("get_default_library_path");
  }
  return "Music\\VortexSoundpad";
}

export async function apiGetSettings(): Promise<AppSettings> {
  if (isTauriRuntime()) {
    return invoke<AppSettings>("get_settings");
  }
  return localRuntime.getSettings();
}

export async function apiUpdateSettings(settings: AppSettings): Promise<AppSettings> {
  if (isTauriRuntime()) {
    return invoke<AppSettings>("update_settings", { settings });
  }
  return localRuntime.saveSettings(settings);
}

export async function apiSelectOrChangeLibraryFolder(
  folderPath: string,
  migrateExisting: boolean
): Promise<SoundRecord[]> {
  if (isTauriRuntime()) {
    return invoke<SoundRecord[]>("select_or_change_library_folder", {
      folderPath,
      migrateExisting,
    });
  }
  const s = localRuntime.getSettings();
  s.library_path = folderPath;
  localRuntime.saveSettings(s);
  return localRuntime.getSounds();
}

export async function apiListLibrarySounds(): Promise<SoundRecord[]> {
  if (isTauriRuntime()) {
    return invoke<SoundRecord[]>("list_library_sounds");
  }
  return localRuntime.getSounds();
}

export async function apiRescanLibrary(): Promise<SoundRecord[]> {
  if (isTauriRuntime()) {
    return invoke<SoundRecord[]>("rescan_library");
  }
  return localRuntime.getSounds();
}

export async function apiImportAudioFiles(filePaths: string[]): Promise<SoundRecord[]> {
  if (isTauriRuntime()) {
    return invoke<SoundRecord[]>("import_audio_files", { filePaths });
  }
  return localRuntime.getSounds();
}

export async function apiImportBrowserFileObjects(files: File[]): Promise<SoundRecord[]> {
  const settings = localRuntime.getSettings();
  const folder = settings.library_path || "VortexSoundpad";
  const imported: SoundRecord[] = [];
  for (const f of files) {
    const rec = await localRuntime.registerRealAudioFile(f, folder);
    imported.push(rec);
  }
  return imported;
}

export async function apiSeedStarterAudioPack(folderPath: string): Promise<SoundRecord[]> {
  const presets = [
    { name: "mola", durationSec: 4.1, baseFreq: 210, mod: 11 },
    { name: "vc n tem a manha", durationSec: 3.4, baseFreq: 175, mod: 6 },
    { name: "enxada", durationSec: 2.8, baseFreq: 290, mod: 8 },
    { name: "rojao estourado", durationSec: 4.8, baseFreq: 130, mod: 14 },
    { name: "Risada Quinta Serie", durationSec: 3.6, baseFreq: 340, mod: 9 },
    { name: "MUSICA EPICA", durationSec: 5.2, baseFreq: 220, mod: 4 },
    { name: "Playstation 2 Startup", durationSec: 4.5, baseFreq: 196, mod: 3 },
    { name: "Vine Boom Bass", durationSec: 2.2, baseFreq: 85, mod: 5 },
  ];

  const sr = 48000;
  for (const p of presets) {
    const frames = Math.floor(sr * p.durationSec);
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      const t = i / sr;
      const env = Math.min(1, t / 0.02) * Math.exp(-1.9 * (t / p.durationSec));
      const modWave = 0.65 + 0.35 * Math.sin(2 * Math.PI * p.mod * t);
      const val =
        (0.6 * Math.sin(2 * Math.PI * p.baseFreq * t) +
          0.3 * Math.sin(2 * Math.PI * p.baseFreq * 1.5 * t) +
          0.1 * Math.sin(2 * Math.PI * p.baseFreq * 2.0 * t)) *
        env *
        modWave *
        0.85;
      left[i] = val;
      right[i] = val;
    }
    const wavBlob = encodeWavBlob(left, right, sr);
    const file = new File([wavBlob], `${p.name}.wav`, { type: "audio/wav" });
    await localRuntime.registerRealAudioFile(file, folderPath);
  }
  return localRuntime.getSounds();
}

export async function apiToggleFavorite(
  soundId: string,
  isFavorite: boolean
): Promise<SoundRecord> {
  if (isTauriRuntime()) {
    return invoke<SoundRecord>("toggle_favorite", { soundId, isFavorite });
  }
  const sounds = localRuntime.getSounds();
  const idx = sounds.findIndex((s) => s.id === soundId);
  if (idx < 0) throw new Error(trApi("Áudio não encontrado.", "Audio not found."));
  sounds[idx].is_favorite = isFavorite;
  sounds[idx].updated_at = new Date().toISOString();
  localRuntime.saveSounds(sounds);
  return sounds[idx];
}

export async function apiSetSoundHotkey(
  soundId: string,
  hotkey: string | null
): Promise<SoundRecord> {
  if (isTauriRuntime()) {
    return invoke<SoundRecord>("set_sound_hotkey", { soundId, hotkey });
  }
  const normalized = hotkey?.trim() || null;
  const sounds = localRuntime.getSounds();
  const idx = sounds.findIndex((s) => s.id === soundId);
  if (idx < 0) throw new Error(trApi("Áudio não encontrado.", "Audio not found."));
  if (normalized) {
    const lower = normalized.toLowerCase();
    for (const s of sounds) {
      if (s.id !== soundId && s.hotkey?.toLowerCase() === lower) {
        s.hotkey = null;
      }
    }
  }
  sounds[idx].hotkey = normalized;
  sounds[idx].updated_at = new Date().toISOString();
  localRuntime.saveSounds(sounds);
  return sounds[idx];
}

export async function apiSetHotkeysSuspended(suspended: boolean): Promise<void> {
  if (isTauriRuntime()) {
    return invoke("set_hotkeys_suspended", { suspended });
  }
}

export async function apiUpdateSoundGainAndSpeed(
  soundId: string,
  volumeGain?: number,
  speedRatio?: number
): Promise<SoundRecord> {
  if (isTauriRuntime()) {
    return invoke<SoundRecord>("update_sound_gain_and_speed", {
      soundId,
      volumeGain: volumeGain ?? null,
      speedRatio: speedRatio ?? null,
    });
  }
  return localRuntime.updateLiveGainAndSpeed(soundId, volumeGain, speedRatio);
}

export async function apiRenameSoundItem(
  soundId: string,
  newTitle: string,
  renameFileOnDisk: boolean
): Promise<SoundRecord> {
  if (isTauriRuntime()) {
    return invoke<SoundRecord>("rename_sound_item", {
      soundId,
      newTitle,
      renameFileOnDisk,
    });
  }
  const sounds = localRuntime.getSounds();
  const idx = sounds.findIndex((s) => s.id === soundId);
  if (idx < 0) throw new Error(trApi("Áudio não encontrado.", "Audio not found."));
  sounds[idx].title = newTitle.trim();
  if (renameFileOnDisk) {
    sounds[idx].file_name = `${newTitle.trim()}.${sounds[idx].format}`;
  }
  sounds[idx].updated_at = new Date().toISOString();
  localRuntime.saveSounds(sounds);
  return sounds[idx];
}

export async function apiRemoveSoundReference(soundId: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke("remove_sound_reference", { soundId });
  }
  localRuntime.stopSound(soundId);
  const sounds = localRuntime.getSounds().filter((s) => s.id !== soundId);
  localRuntime.saveSounds(sounds);
}

export async function apiDeleteSoundPermanently(soundId: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke("delete_sound_permanently", { soundId });
  }
  localRuntime.stopSound(soundId);
  const sounds = localRuntime.getSounds().filter((s) => s.id !== soundId);
  localRuntime.saveSounds(sounds);
}

export async function apiOpenSoundFileLocation(soundId: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke("open_sound_file_location", { soundId });
  }
}

export async function apiSaveCustomSoundOrder(orderedIds: string[]): Promise<void> {
  if (isTauriRuntime()) {
    return invoke("save_custom_sound_order", { orderedIds });
  }
  const sounds = localRuntime.getSounds();
  orderedIds.forEach((id, index) => {
    const item = sounds.find((s) => s.id === id);
    if (item) item.custom_order = index;
  });
  localRuntime.saveSounds(sounds);
}

export async function apiListCollections(): Promise<CollectionRecord[]> {
  if (isTauriRuntime()) {
    return invoke<CollectionRecord[]>("list_collections");
  }
  return localRuntime.getCollections();
}

export async function apiCreateCollection(
  name: string,
  icon = "folder"
): Promise<CollectionRecord> {
  if (isTauriRuntime()) {
    return invoke<CollectionRecord>("create_collection", { name, icon });
  }
  const cols = localRuntime.getCollections();
  const created: CollectionRecord = {
    id: crypto.randomUUID(),
    name: name.trim(),
    icon,
    sort_order: cols.length,
    sound_ids: [],
    created_at: new Date().toISOString(),
  };
  cols.push(created);
  localRuntime.saveCollections(cols);
  return created;
}

export async function apiToggleSoundCollection(
  collectionId: string,
  soundId: string
): Promise<boolean> {
  if (isTauriRuntime()) {
    return invoke<boolean>("toggle_sound_collection", { collectionId, soundId });
  }
  const cols = localRuntime.getCollections();
  const col = cols.find((c) => c.id === collectionId);
  if (!col) return false;
  const idx = col.sound_ids.indexOf(soundId);
  if (idx >= 0) {
    col.sound_ids.splice(idx, 1);
    localRuntime.saveCollections(cols);
    return false;
  } else {
    col.sound_ids.push(soundId);
    localRuntime.saveCollections(cols);
    return true;
  }
}

export async function apiPlaySound(
  soundId: string,
  overrideGain?: number,
  overrideSpeed?: number
): Promise<PlaybackVoiceStatus> {
  if (isTauriRuntime()) {
    return invoke<PlaybackVoiceStatus>("play_sound", {
      soundId,
      overrideGain: overrideGain ?? null,
      overrideSpeed: overrideSpeed ?? null,
    });
  }
  return localRuntime.playSound(soundId, overrideGain, overrideSpeed);
}

export async function apiTogglePauseSound(soundId: string): Promise<boolean | null> {
  if (isTauriRuntime()) {
    return invoke<boolean | null>("toggle_pause_sound", { soundId });
  }
  return localRuntime.togglePause(soundId);
}

export async function apiStopSound(soundId: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke("stop_sound", { soundId });
  }
  localRuntime.stopSound(soundId);
}

export async function apiStopAllSounds(): Promise<void> {
  if (isTauriRuntime()) {
    return invoke("stop_all_sounds");
  }
  localRuntime.stopAll();
}

export async function apiGetPlaybackSnapshot(): Promise<EngineSnapshot> {
  if (isTauriRuntime()) {
    return invoke<EngineSnapshot>("get_playback_snapshot");
  }
  return localRuntime.getSnapshot();
}

export async function apiGetAudioDevices(): Promise<AudioDeviceInfo[]> {
  if (isTauriRuntime()) {
    return invoke<AudioDeviceInfo[]>("get_audio_devices");
  }
  return [
    {
      id: "CABLE Input (VB-Audio Virtual Cable)",
      name: "CABLE Input (VB-Audio Virtual Cable)",
      is_default: false,
      is_vb_cable: true,
      sample_rate: 48000,
      channels: 2,
      status: "ready",
    },
    {
      id: "Default Audio Output",
      name: trApi("Dispositivo de Saída Padrão", "Default Output Device"),
      is_default: true,
      is_vb_cable: false,
      sample_rate: 48000,
      channels: 2,
      status: "ready",
    },
  ];
}

export async function apiGetInputAudioDevices(): Promise<AudioDeviceInfo[]> {
  if (isTauriRuntime()) {
    return invoke<AudioDeviceInfo[]>("get_input_audio_devices");
  }
  return [
    {
      id: "Default Microphone",
      name: trApi("Microfone Padrão", "Default Microphone"),
      is_default: true,
      is_vb_cable: false,
      sample_rate: 48000,
      channels: 1,
      status: "ready",
    },
  ];
}

export async function apiGetVbCableStatus(): Promise<VbCableStatus> {
  if (isTauriRuntime()) {
    return invoke<VbCableStatus>("get_vb_cable_status");
  }
  const devs = await apiGetAudioDevices();
  const cable = devs.find((d) => d.is_vb_cable) || null;
  const def = devs.find((d) => d.is_default) || null;
  return {
    detected: Boolean(cable),
    cable_input_device: cable,
    default_output_device: def,
    diagnostic_message: trApi(
      "Roteamento pronto para CABLE Input (VB-Audio Virtual Cable) @ 48000 Hz. No Discord, selecione 'CABLE Output' como Dispositivo de Entrada.",
      "Routing ready for CABLE Input (VB-Audio Virtual Cable) @ 48000 Hz. In Discord, select 'CABLE Output' as your Input Device."
    ),
  };
}

export async function apiGetApoStatus(): Promise<ApoSystemStatus> {
  if (isTauriRuntime()) {
    return invoke<ApoSystemStatus>("get_apo_status");
  }
  return {
    dll_bundled: false,
    dll_installed: false,
    com_registered: false,
    endpoints: [],
    runtime: {
      bus_connected: false,
      apo_active_instances: 0,
      apo_sample_rate: 0,
      apo_channels: 0,
      apo_heartbeat: 0,
    },
  };
}

export async function apiInstallCaptureApo(
  endpointGuid: string
): Promise<ApoSystemStatus> {
  if (isTauriRuntime()) {
    return invoke<ApoSystemStatus>("install_capture_apo", {
      endpointGuid,
    });
  }
  return apiGetApoStatus();
}

export async function apiUninstallCaptureApo(
  endpointGuid: string
): Promise<ApoSystemStatus> {
  if (isTauriRuntime()) {
    return invoke<ApoSystemStatus>("uninstall_capture_apo", {
      endpointGuid,
    });
  }
  return apiGetApoStatus();
}

export async function apiProbeCaptureApo(
  endpointId: string
): Promise<ApoProbeResult> {
  if (isTauriRuntime()) {
    return invoke<ApoProbeResult>("probe_capture_apo", { endpointId });
  }
  return {
    verified: false,
    runtime: {
      bus_connected: false,
      apo_active_instances: 0,
      apo_sample_rate: 0,
      apo_channels: 0,
      apo_heartbeat: 0,
    },
  };
}

export async function apiCheckExternalTools(): Promise<ExternalToolStatus> {
  if (isTauriRuntime()) {
    return invoke<ExternalToolStatus>("check_external_tools");
  }
  return {
    yt_dlp_available: true,
    yt_dlp_path: "yt-dlp.exe",
    ffmpeg_available: true,
    ffmpeg_path: "ffmpeg.exe",
  };
}

export async function apiInstallYtDlp(): Promise<ExternalToolStatus> {
  if (isTauriRuntime()) {
    return invoke<ExternalToolStatus>("install_yt_dlp");
  }
  return apiCheckExternalTools();
}

export async function apiProbeMediaUrl(url: string): Promise<MediaMetadataPreview> {
  if (isTauriRuntime()) {
    return invoke<MediaMetadataPreview>("probe_media_url", { url });
  }
  const trimmed = url.trim();
  const lower = trimmed.toLowerCase();
  if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
    throw new Error(
      trApi(
        "A URL deve começar com https:// ou http://",
        "The URL must start with https:// or http://"
      )
    );
  }
  if (!lower.includes("youtube.com") && !lower.includes("youtu.be") && !lower.includes("instagram.com")) {
    throw new Error(
      trApi(
        "Plataforma não suportada. Utilize links públicos do YouTube ou Instagram Reels.",
        "Unsupported platform. Please use public YouTube or Instagram Reels links."
      )
    );
  }
  const isYt = lower.includes("youtube.com") || lower.includes("youtu.be");
  return {
    url: trimmed,
    platform: isYt ? "youtube" : "instagram",
    title: isYt ? "YouTube Sound Effect Clip" : "Instagram Reels Audio Clip",
    uploader: isYt ? "YouTube Creator" : "Instagram Creator",
    duration_seconds: 6.4,
    thumbnail_url: null,
    suggested_filename: isYt ? "youtube_sound_clip" : "instagram_reels_clip",
  };
}

export async function apiStartMediaDownload(
  url: string,
  customTitle: string | undefined,
  targetFormat: string,
  targetFolder?: string | null
): Promise<DownloadTaskStatus> {
  if (isTauriRuntime()) {
    return invoke<DownloadTaskStatus>("start_media_download", {
      url,
      customTitle: customTitle ?? null,
      targetFormat,
      targetFolder: targetFolder ?? null,
    });
  }
  return localRuntime.startSimulatedOrWebDownload(url, customTitle, targetFormat);
}

export async function apiCancelMediaDownload(taskId: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke("cancel_media_download", { taskId });
  }
  localRuntime.cancelDownload(taskId);
}

export async function apiListDownloadTasks(): Promise<DownloadTaskStatus[]> {
  if (isTauriRuntime()) {
    return invoke<DownloadTaskStatus[]>("list_download_tasks");
  }
  return localRuntime.listDownloads();
}

export async function apiClearDownloadHistory(): Promise<DownloadTaskStatus[]> {
  if (isTauriRuntime()) {
    return invoke<DownloadTaskStatus[]>("clear_download_history");
  }
  return localRuntime.clearFinishedDownloads();
}

export async function apiLoadWaveformForEditor(
  soundId: string
): Promise<EditorWaveformPayload> {
  if (isTauriRuntime()) {
    return invoke<EditorWaveformPayload>("load_waveform_for_editor", { soundId });
  }
  return localRuntime.loadWaveformForEditor(soundId);
}

export async function apiSplitEditorClips(
  clips: TimelineClip[],
  playheadFrame: number
): Promise<TimelineClip[]> {
  if (isTauriRuntime()) {
    return invoke<TimelineClip[]>("split_editor_clips", {
      clips,
      playheadFrame: Math.round(playheadFrame),
    });
  }
  const result: TimelineClip[] = [];
  for (const clip of clips) {
    const start = clip.timeline_start_frame;
    const len = clip.source_end_frame - clip.source_start_frame;
    const end = start + len;
    if (playheadFrame > start + 64 && playheadFrame + 64 < end) {
      const offset = Math.round(playheadFrame - start);
      const splitSource = clip.source_start_frame + offset;
      result.push({
        id: crypto.randomUUID(),
        source_start_frame: clip.source_start_frame,
        source_end_frame: splitSource,
        timeline_start_frame: start,
        gain: clip.gain,
        label: `${clip.label} (Pt. 1)`,
      });
      result.push({
        id: crypto.randomUUID(),
        source_start_frame: splitSource,
        source_end_frame: clip.source_end_frame,
        timeline_start_frame: Math.round(playheadFrame),
        gain: clip.gain,
        label: `${clip.label} (Pt. 2)`,
      });
    } else {
      result.push({ ...clip });
    }
  }
  return result;
}

export async function apiPreviewEditorTimeline(
  soundId: string,
  clips: TimelineClip[],
  startFrame = 0
): Promise<PlaybackVoiceStatus> {
  if (isTauriRuntime()) {
    return invoke<PlaybackVoiceStatus>("preview_editor_timeline", {
      soundId,
      clips,
      startFrame: Math.max(0, Math.round(startFrame)),
    });
  }
  return localRuntime.previewEditorClips(soundId, clips, startFrame);
}

export async function apiExportEditorAudio(
  soundId: string,
  clips: TimelineClip[],
  replaceOriginal: boolean,
  newTitle?: string
): Promise<SoundRecord> {
  if (isTauriRuntime()) {
    return invoke<SoundRecord>("export_editor_audio", {
      soundId,
      clips,
      replaceOriginal,
      newTitle: newTitle ?? null,
    });
  }
  return localRuntime.exportEditorClips(soundId, clips, replaceOriginal, newTitle);
}

// ---------------------------------------------------------------------------
// Per-Application Audio-to-Microphone Capture API
// ---------------------------------------------------------------------------

let mockAppCapture: AppCaptureStatus = {
  active: false,
  pid: null,
  app_name: null,
  volume: 1.0,
  peak_level: 0,
  error: null,
};

export async function apiListRunningAudioApps(): Promise<RunningAppInfo[]> {
  if (isTauriRuntime()) {
    return invoke<RunningAppInfo[]>("list_running_audio_apps");
  }
  return [
    {
      pid: 10420,
      name: "Google Chrome",
      exe_name: "chrome.exe",
      window_title: "YouTube — Google Chrome",
      has_active_audio: true,
    },
    {
      pid: 14812,
      name: "Spotify",
      exe_name: "Spotify.exe",
      window_title: "Spotify Premium",
      has_active_audio: true,
    },
    {
      pid: 8920,
      name: "Microsoft Edge",
      exe_name: "msedge.exe",
      window_title: "Microsoft Edge",
      has_active_audio: false,
    },
    {
      pid: 12104,
      name: "VLC Media Player",
      exe_name: "vlc.exe",
      window_title: "VLC media player",
      has_active_audio: false,
    },
  ];
}

export async function apiStartAppAudioCapture(
  pid: number,
  appName: string
): Promise<AppCaptureStatus> {
  if (isTauriRuntime()) {
    return invoke<AppCaptureStatus>("start_app_audio_capture", {
      pid,
      appName,
    });
  }
  mockAppCapture = {
    active: true,
    pid,
    app_name: appName,
    volume: mockAppCapture.volume,
    peak_level: 0.42,
    error: null,
  };
  return { ...mockAppCapture };
}

export async function apiStopAppAudioCapture(): Promise<AppCaptureStatus> {
  if (isTauriRuntime()) {
    return invoke<AppCaptureStatus>("stop_app_audio_capture");
  }
  mockAppCapture = {
    active: false,
    pid: null,
    app_name: null,
    volume: mockAppCapture.volume,
    peak_level: 0,
    error: null,
  };
  return { ...mockAppCapture };
}

export async function apiSetAppAudioCaptureVolume(
  volume: number
): Promise<AppCaptureStatus> {
  if (isTauriRuntime()) {
    return invoke<AppCaptureStatus>("set_app_audio_capture_volume", {
      volume,
    });
  }
  mockAppCapture = {
    ...mockAppCapture,
    volume: Math.max(0, Math.min(1, volume)),
  };
  return { ...mockAppCapture };
}

export async function apiGetAppAudioCaptureStatus(): Promise<AppCaptureStatus> {
  if (isTauriRuntime()) {
    return invoke<AppCaptureStatus>("get_app_audio_capture_status");
  }
  if (mockAppCapture.active) {
    return {
      ...mockAppCapture,
      peak_level: 0.25 + Math.random() * 0.45,
    };
  }
  return { ...mockAppCapture };
}
