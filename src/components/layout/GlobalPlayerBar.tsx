import React from "react";
import {
  Square,
  Volume2,
  VolumeX,
  Layers,
  Headphones,
  ShieldCheck,
  Sliders,
  AudioWaveform,
  Play,
  Pause,
  RotateCcw,
  Gauge,
  Radio,
} from "lucide-react";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import { AppSettings, SoundRecord } from "@/types/soundpad";
import {
  formatDuration,
  formatGainPercent,
  formatSpeedRatio,
} from "@/utils/format";

interface GlobalPlayerBarProps {
  settings: AppSettings;
  sounds?: SoundRecord[];
  onUpdateSettings: (next: AppSettings) => void;
  onStopAll: () => void;
  onPlayToggle?: (sound: SoundRecord) => void;
  onChangeGainAndSpeed?: (
    soundId: string,
    gain?: number,
    speed?: number
  ) => void;
}

export const GlobalPlayerBar: React.FC<GlobalPlayerBarProps> = ({
  settings,
  sounds = [],
  onUpdateSettings,
  onStopAll,
  onPlayToggle,
  onChangeGainAndSpeed,
}) => {
  const {
    activeVoices,
    selectedSoundId,
    activeOutputDevice,
    openInEditor,
    setActiveTab,
  } = useSoundpadStore();

  const voiceList = Object.values(activeVoices);
  const playingCount = voiceList.filter((v) => !v.is_paused).length;

  const inspectedSound =
    sounds.find((s) => s.id === selectedSoundId) ||
    (voiceList[0] && sounds.find((s) => s.id === voiceList[0].sound_id)) ||
    sounds[0] ||
    null;

  const inspectedVoice = inspectedSound
    ? activeVoices[inspectedSound.id]
    : undefined;

  const handleMasterVolumeChange = (val: number) => {
    onUpdateSettings({
      ...settings,
      master_volume: Math.max(0, Math.min(2.0, val)),
    });
  };

  const masterFillPct = Math.min(100, (settings.master_volume / 2.0) * 100);
  const padGainPct = inspectedSound
    ? Math.min(100, (inspectedSound.volume_gain / 3.0) * 100)
    : 33.3;
  const padSpeedPct = inspectedSound
    ? Math.min(100, ((inspectedSound.speed_ratio - 0.5) / 1.5) * 100)
    : 33.3;

  return (
    <aside className="w-[308px] h-full bg-app-surface/95 border-l border-app-border flex flex-col justify-between p-4 gap-4 shrink-0 z-20 select-none overflow-y-auto">
      {/* Top Section: Active Pad Channel Strip Inspector */}
      <div className="space-y-3.5">
        <div className="flex items-center justify-between border-b border-app-border pb-2.5">
          <span className="text-[10px] font-black uppercase tracking-[0.16em] text-cyan-400 flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5" />
            Channel Strip DSP
          </span>
          {inspectedSound && (
            <span className="px-2 py-0.5 rounded-md bg-app-card border border-app-border text-[10px] font-mono text-app-muted">
              {inspectedSound.sample_rate} Hz
            </span>
          )}
        </div>

        {inspectedSound ? (
          <div className="p-3.5 rounded-2xl bg-app-card border border-app-border-strong shadow-pad space-y-3.5">
            <div className="flex items-center gap-3">
              <button
                onClick={() => onPlayToggle?.(inspectedSound)}
                className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-all ${
                  inspectedVoice && !inspectedVoice.is_paused
                    ? "bg-gradient-to-br from-cyan-400 to-violet-500 text-black shadow-cyan"
                    : "bg-app-surface hover:bg-app-hover text-cyan-400 border border-app-border-strong"
                }`}
              >
                {inspectedVoice && !inspectedVoice.is_paused ? (
                  <Pause className="w-4 h-4 fill-current" />
                ) : (
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                )}
              </button>

              <div className="min-w-0 flex-1">
                <div className="text-xs font-extrabold text-app-text truncate">
                  {inspectedSound.title}
                </div>
                <div className="text-[11px] font-mono text-app-muted mt-0.5">
                  {formatDuration(
                    inspectedSound.duration_ms / inspectedSound.speed_ratio
                  )}{" "}
                  • {inspectedSound.play_count} plays
                </div>
              </div>
            </div>

            {/* Individual Pad Gain Fader (0% - 300%) */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-app-muted flex items-center gap-1">
                  <Volume2 className="w-3.5 h-3.5 text-cyan-400" /> Ganho do Pad
                </span>
                <div className="flex items-center gap-1">
                  <span className="font-mono font-bold text-cyan-300">
                    {formatGainPercent(inspectedSound.volume_gain)}
                  </span>
                  <button
                    onClick={() =>
                      onChangeGainAndSpeed?.(inspectedSound.id, 1.0, undefined)
                    }
                    title="Resetar para 100%"
                    className="p-0.5 text-app-subtle hover:text-app-text"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="relative flex items-center h-5">
                <div className="absolute inset-x-0 h-2 rounded-full bg-app-bg border border-app-border overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-cyan-500 to-violet-500"
                    style={{ width: `${padGainPct}%` }}
                  />
                </div>
                <div
                  className="pointer-events-none absolute top-0.5 bottom-0.5 w-[1.5px] bg-white/35"
                  style={{ left: "33.33%" }}
                />
                <input
                  type="range"
                  min={0}
                  max={3.0}
                  step={0.02}
                  value={inspectedSound.volume_gain}
                  onChange={(e) =>
                    onChangeGainAndSpeed?.(
                      inspectedSound.id,
                      parseFloat(e.target.value),
                      undefined
                    )
                  }
                  onDoubleClick={() =>
                    onChangeGainAndSpeed?.(inspectedSound.id, 1.0, undefined)
                  }
                  className="relative w-full daw-fader z-10"
                />
              </div>
            </div>

            {/* Individual Pad Speed Fader (0.50x - 2.00x) */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-app-muted flex items-center gap-1">
                  <Gauge className="w-3.5 h-3.5 text-violet-400" /> Velocidade
                  WSOLA
                </span>
                <div className="flex items-center gap-1">
                  <span className="font-mono font-bold text-violet-300">
                    {formatSpeedRatio(inspectedSound.speed_ratio)}
                  </span>
                  <button
                    onClick={() =>
                      onChangeGainAndSpeed?.(inspectedSound.id, undefined, 1.0)
                    }
                    title="Resetar para 1.00x"
                    className="p-0.5 text-app-subtle hover:text-app-text"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="relative flex items-center h-5">
                <div className="absolute inset-x-0 h-2 rounded-full bg-app-bg border border-app-border overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-violet-500 to-cyan-400"
                    style={{ width: `${padSpeedPct}%` }}
                  />
                </div>
                <div
                  className="pointer-events-none absolute top-0.5 bottom-0.5 w-[1.5px] bg-white/35"
                  style={{ left: "33.33%" }}
                />
                <input
                  type="range"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  value={inspectedSound.speed_ratio}
                  onChange={(e) =>
                    onChangeGainAndSpeed?.(
                      inspectedSound.id,
                      undefined,
                      parseFloat(e.target.value)
                    )
                  }
                  onDoubleClick={() =>
                    onChangeGainAndSpeed?.(inspectedSound.id, undefined, 1.0)
                  }
                  className="relative w-full daw-fader z-10"
                />
              </div>
            </div>

            <button
              onClick={() => openInEditor(inspectedSound.id)}
              className="w-full h-8 rounded-xl bg-app-surface hover:bg-app-hover border border-app-border text-xs font-bold text-cyan-300 flex items-center justify-center gap-2 transition-colors"
            >
              <AudioWaveform className="w-3.5 h-3.5" />
              <span>Cortar na Timeline (Tecla S)</span>
            </button>
          </div>
        ) : (
          <div className="p-4 rounded-2xl bg-app-card/50 border border-dashed border-app-border text-center text-xs text-app-muted">
            Selecione um Pad para ajustar seu ganho e velocidade
          </div>
        )}

        {/* Middle Section: Live Voice Monitor & Emergency Panic Stop */}
        <div className="p-3.5 rounded-2xl bg-app-card border border-app-border space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="flex items-end gap-[2px] h-3.5 w-3.5">
                <span
                  className={`w-[3px] rounded-full ${
                    playingCount > 0
                      ? "bg-cyan-400 animate-eq-1"
                      : "h-1 bg-app-border-strong"
                  }`}
                />
                <span
                  className={`w-[3px] rounded-full ${
                    playingCount > 0
                      ? "bg-violet-400 animate-eq-2"
                      : "h-1 bg-app-border-strong"
                  }`}
                />
                <span
                  className={`w-[3px] rounded-full ${
                    playingCount > 0
                      ? "bg-emerald-400 animate-eq-3"
                      : "h-1 bg-app-border-strong"
                  }`}
                />
              </div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-app-text">
                Mixer Ao Vivo
              </span>
            </div>

            <span className="px-2 py-0.5 rounded-md bg-app-surface text-[10px] font-mono text-cyan-400 font-bold">
              {playingCount}/{settings.max_concurrent_voices} vozes
            </span>
          </div>

          <button
            onClick={onStopAll}
            disabled={voiceList.length === 0}
            className={`w-full h-10 rounded-xl text-xs font-black tracking-wider uppercase flex items-center justify-center gap-2 border transition-all ${
              voiceList.length > 0
                ? "bg-rose-500 hover:bg-rose-400 text-white border-rose-400 shadow-lg shadow-rose-500/30 cursor-pointer"
                : "bg-app-surface text-app-subtle border-app-border opacity-50 cursor-not-allowed"
            }`}
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>Parar Tudo ({settings.stop_all_hotkey})</span>
          </button>
        </div>
      </div>

      {/* Bottom Section: Master Bus Fader & Hardware Routing Switches */}
      <div className="p-3.5 rounded-2xl bg-app-card border border-app-border-strong space-y-3.5">
        <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-[0.14em] text-violet-400">
          <span>Master Output Bus</span>
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
        </div>

        {/* Master Volume Slider */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs">
            <button
              onClick={() =>
                handleMasterVolumeChange(settings.master_volume > 0 ? 0 : 1.0)
              }
              className="flex items-center gap-1.5 text-app-muted hover:text-app-text font-semibold"
            >
              {settings.master_volume === 0 ? (
                <VolumeX className="w-3.5 h-3.5 text-rose-400" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 text-cyan-400" />
              )}
              <span>Master</span>
            </button>
            <span className="font-mono font-bold text-app-text tabular-nums">
              {formatGainPercent(settings.master_volume)}
            </span>
          </div>

          <div className="relative flex items-center h-5">
            <div className="absolute inset-x-0 h-2 rounded-full bg-app-bg border border-app-border overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-cyan-400 via-indigo-500 to-violet-500"
                style={{ width: `${masterFillPct}%` }}
              />
            </div>
            <div
              className="pointer-events-none absolute top-0.5 bottom-0.5 w-[1.5px] bg-white/35"
              style={{ left: "50%" }}
            />
            <input
              type="range"
              min={0}
              max={2.0}
              step={0.01}
              value={settings.master_volume}
              onChange={(e) =>
                handleMasterVolumeChange(parseFloat(e.target.value))
              }
              onDoubleClick={() => handleMasterVolumeChange(1.0)}
              className="relative w-full daw-fader z-10"
            />
          </div>
        </div>

        {/* Studio Switches: Concurrent & Monitor */}
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() =>
              onUpdateSettings({
                ...settings,
                allow_concurrent_playback: !settings.allow_concurrent_playback,
              })
            }
            className={`p-2 rounded-xl border text-left transition-all ${
              settings.allow_concurrent_playback
                ? "bg-cyan-500/15 border-cyan-400/50 text-cyan-300"
                : "bg-app-surface border-app-border text-app-muted"
            }`}
          >
            <Layers className="w-3.5 h-3.5 mb-1" />
            <div className="text-[10px] font-bold leading-tight">
              {settings.allow_concurrent_playback ? "Simultâneo" : "Exclusivo"}
            </div>
          </button>

          <button
            onClick={() =>
              onUpdateSettings({
                ...settings,
                enable_local_monitoring: !settings.enable_local_monitoring,
              })
            }
            className={`p-2 rounded-xl border text-left transition-all ${
              settings.enable_local_monitoring
                ? "bg-violet-500/15 border-violet-400/50 text-violet-300"
                : "bg-app-surface border-app-border text-app-muted"
            }`}
          >
            <Headphones className="w-3.5 h-3.5 mb-1" />
            <div className="text-[10px] font-bold leading-tight">
              {settings.enable_local_monitoring ? "Monitor ON" : "Monitor OFF"}
            </div>
          </button>
        </div>

        {/* VB-CABLE Endpoint Footer */}
        <button
          onClick={() => setActiveTab("settings")}
          className="w-full p-2.5 rounded-xl bg-app-bg/80 hover:bg-app-bg border border-app-border flex items-center justify-between text-left transition-colors"
        >
          <div className="min-w-0">
            <span className="text-[9px] font-mono uppercase text-emerald-400 block">
              ● ROTEAMENTO ATIVO
            </span>
            <span className="text-[11px] font-semibold text-app-text truncate block">
              {activeOutputDevice}
            </span>
          </div>
          <Radio className="w-3.5 h-3.5 text-app-subtle shrink-0" />
        </button>
      </div>
    </aside>
  );
};
