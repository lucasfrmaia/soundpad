import React, { useState, useRef, useEffect, useMemo } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Play,
  Pause,
  Square,
  Star,
  MoreHorizontal,
  SlidersHorizontal,
  Volume2,
  Gauge,
  RotateCcw,
  AudioWaveform,
  Edit3,
  FolderOpen,
  Trash2,
  XCircle,
  GripVertical,
  Check,
  X,
  FolderPlus,
} from "lucide-react";
import {
  CollectionRecord,
  PlaybackVoiceStatus,
  SoundRecord,
  ViewMode,
} from "@/types/soundpad";
import {
  formatDuration,
  formatGainPercent,
  formatSpeedRatio,
} from "@/utils/format";

interface SoundCardProps {
  index: number;
  sound: SoundRecord;
  viewMode: ViewMode;
  isCustomOrder: boolean;
  isExpanded: boolean;
  isSelected?: boolean;
  activeVoice?: PlaybackVoiceStatus;
  collections: CollectionRecord[];
  onSelect?: (soundId: string) => void;
  onPlayToggle: (sound: SoundRecord) => void;
  onStop: (soundId: string) => void;
  onToggleFavorite: (sound: SoundRecord) => void;
  onToggleExpandControls: (soundId: string) => void;
  onChangeGainAndSpeed: (
    soundId: string,
    gain?: number,
    speed?: number
  ) => void;
  onEditInWaveform: (soundId: string) => void;
  onRename: (soundId: string, newTitle: string) => void;
  onRemoveFromLibrary: (sound: SoundRecord) => void;
  onDeletePermanently: (sound: SoundRecord) => void;
  onOpenLocation: (soundId: string) => void;
  onToggleCollection: (collectionId: string, soundId: string) => void;
}

export const SoundCard: React.FC<SoundCardProps> = ({
  index,
  sound,
  viewMode,
  isCustomOrder,
  isExpanded,
  isSelected = false,
  activeVoice,
  collections,
  onSelect,
  onPlayToggle,
  onStop,
  onToggleFavorite,
  onToggleExpandControls,
  onChangeGainAndSpeed,
  onEditInWaveform,
  onRename,
  onRemoveFromLibrary,
  onDeletePermanently,
  onOpenLocation,
  onToggleCollection,
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: sound.id,
    disabled: !isCustomOrder,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.45 : 1,
    zIndex: isDragging ? 30 : undefined,
  };

  const [menuOpen, setMenuOpen] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(sound.title);
  const [localGain, setLocalGain] = useState(sound.volume_gain);
  const [localSpeed, setLocalSpeed] = useState(sound.speed_ratio);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setLocalGain(sound.volume_gain);
  }, [sound.volume_gain]);

  useEffect(() => {
    setLocalSpeed(sound.speed_ratio);
  }, [sound.speed_ratio]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, [menuOpen]);

  const isPlaying = Boolean(activeVoice && !activeVoice.is_paused);
  const isPaused = Boolean(activeVoice && activeVoice.is_paused);
  const progressPct = activeVoice
    ? Math.min(
        100,
        Math.max(
          0,
          (activeVoice.progress_ms / Math.max(1, activeVoice.duration_ms)) * 100
        )
      )
    : 0;

  const isModifiedDsp =
    Math.abs(localGain - 1.0) > 0.01 || Math.abs(localSpeed - 1.0) > 0.01;

  // Deterministic 28-bar waveform visualization for each pad
  const waveBars = useMemo(() => {
    const key = `${sound.file_hash}_${sound.title}`;
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const bars: number[] = [];
    for (let b = 0; b < 28; b++) {
      h ^= b * 113;
      h = Math.imul(h, 16777619);
      const env = Math.sin((b / 27) * Math.PI);
      const v = 0.2 + ((Math.abs(h) % 100) / 100) * 0.8 * env;
      bars.push(Math.min(1, Math.max(0.16, v)));
    }
    return bars;
  }, [sound.file_hash, sound.title]);

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (renameValue.trim()) {
      onRename(sound.id, renameValue.trim());
    }
    setIsRenaming(false);
  };

  const handleGainSlide = (val: number) => {
    const clamped = Math.max(0, Math.min(3.0, val));
    setLocalGain(clamped);
    onChangeGainAndSpeed(sound.id, clamped, undefined);
  };

  const handleSpeedSlide = (val: number) => {
    const clamped = Math.max(0.5, Math.min(2.0, val));
    setLocalSpeed(clamped);
    onChangeGainAndSpeed(sound.id, undefined, clamped);
  };

  const padNumber = String(index + 1).padStart(2, "0");
  const gainFillPct = Math.min(100, (localGain / 3.0) * 100);
  const speedFillPct = Math.min(100, ((localSpeed - 0.5) / 1.5) * 100);

  return (
    <div
      ref={setNodeRef}
      style={style}
      onClick={() => onSelect?.(sound.id)}
      className={`group relative rounded-2xl bg-app-card border transition-all duration-150 select-none overflow-hidden cursor-pointer ${
        isPlaying
          ? "border-cyan-400 shadow-pad-playing bg-gradient-to-br from-cyan-500/[0.12] via-app-card to-violet-500/[0.08]"
          : isSelected
          ? "border-violet-400/70 shadow-pad bg-app-elevated/80"
          : "border-app-border hover:border-app-border-strong shadow-pad hover:bg-app-elevated/50"
      }`}
    >
      {/* Top Illuminated LED Strip */}
      <div
        className={`h-1 w-full transition-all ${
          isPlaying
            ? "bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-500"
            : sound.is_favorite
            ? "bg-gradient-to-r from-violet-500/70 to-fuchsia-500/70"
            : isSelected
            ? "bg-cyan-500/60"
            : "bg-transparent group-hover:bg-white/10"
        }`}
      />

      <div className={viewMode === "list" ? "px-4 py-3" : "p-4"}>
        {/* Pad Header: PAD Slot + Format + Quick Icons */}
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-1.5">
            {isCustomOrder && (
              <button
                {...attributes}
                {...listeners}
                onClick={(e) => e.stopPropagation()}
                title="Arrastar pad"
                className="p-0.5 -ml-1 text-app-subtle hover:text-app-text cursor-grab active:cursor-grabbing"
              >
                <GripVertical className="w-3.5 h-3.5" />
              </button>
            )}
            <span
              className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-extrabold tracking-wider ${
                isPlaying
                  ? "bg-cyan-400 text-black"
                  : "bg-app-surface text-app-muted border border-app-border"
              }`}
            >
              PAD {padNumber}
            </span>
            <span className="text-[10px] font-mono uppercase text-app-subtle">
              .{sound.format}
            </span>
          </div>

          <div
            className="flex items-center gap-1"
            onClick={(e) => e.stopPropagation()}
          >
            {activeVoice && (
              <button
                onClick={() => onStop(sound.id)}
                title="Cortar som"
                className="w-6 h-6 rounded-lg bg-rose-500/20 text-rose-400 hover:bg-rose-500 hover:text-white flex items-center justify-center transition-colors"
              >
                <Square className="w-3 h-3 fill-current" />
              </button>
            )}

            <button
              onClick={() => onToggleExpandControls(sound.id)}
              title="Abrir Faders Individuais (Ganho 0-300% & Velocidade 0.5x-2.0x)"
              className={`w-6 h-6 rounded-lg flex items-center justify-center transition-colors ${
                isExpanded || isModifiedDsp
                  ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                  : "text-app-subtle hover:text-app-text hover:bg-app-hover"
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => onToggleFavorite(sound)}
              title={
                sound.is_favorite ? "Remover favorito" : "Marcar favorito"
              }
              className={`w-6 h-6 rounded-lg flex items-center justify-center transition-colors ${
                sound.is_favorite
                  ? "text-violet-400"
                  : "text-app-subtle hover:text-app-text"
              }`}
            >
              <Star
                className={`w-3.5 h-3.5 ${
                  sound.is_favorite ? "fill-violet-400" : ""
                }`}
              />
            </button>

            <div className="relative" ref={menuRef}>
              <button
                onClick={() => setMenuOpen((v) => !v)}
                className="w-6 h-6 rounded-lg text-app-subtle hover:text-app-text hover:bg-app-hover flex items-center justify-center"
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
              </button>
              {menuOpen && renderContextMenu()}
            </div>
          </div>
        </div>

        {/* Center Pad Stage: Title + Trigger + Live Waveform Box */}
        <div className="flex items-center gap-3.5">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onSelect?.(sound.id);
              onPlayToggle(sound);
            }}
            className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 transition-all ${
              isPlaying
                ? "bg-gradient-to-br from-cyan-400 to-violet-500 text-black shadow-cyan scale-105"
                : isPaused
                ? "bg-cyan-500/20 text-cyan-300 border border-cyan-400/50"
                : "bg-app-surface hover:bg-gradient-to-br hover:from-cyan-500/20 hover:to-violet-500/20 text-app-text border border-app-border-strong group-hover:border-cyan-400/50"
            }`}
          >
            {isPlaying ? (
              <Pause className="w-5 h-5 fill-current" />
            ) : (
              <Play className="w-5 h-5 fill-current ml-0.5" />
            )}
          </button>

          <div className="min-w-0 flex-1">
            {isRenaming ? (
              <form
                onSubmit={handleRenameSubmit}
                onClick={(e) => e.stopPropagation()}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  autoFocus
                  className="w-full px-2 py-1 rounded-lg bg-app-bg border border-cyan-400 text-xs font-bold text-app-text focus:outline-none"
                />
                <button
                  type="submit"
                  className="p-1 rounded bg-cyan-400 text-black"
                >
                  <Check className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsRenaming(false);
                    setRenameValue(sound.title);
                  }}
                  className="p-1 rounded bg-app-surface text-app-muted"
                >
                  <X className="w-3 h-3" />
                </button>
              </form>
            ) : (
              <div
                title={sound.title}
                onDoubleClick={() => onPlayToggle(sound)}
                className="text-sm font-extrabold text-app-text truncate"
              >
                {sound.title}
              </div>
            )}

            <div className="mt-1 flex items-center justify-between text-[11px] font-mono text-app-muted tabular-nums">
              <span>
                {activeVoice
                  ? `${formatDuration(activeVoice.progress_ms)} / ${formatDuration(
                      activeVoice.duration_ms
                    )}`
                  : formatDuration(sound.duration_ms / localSpeed)}
              </span>

              <span className="text-[10px] text-cyan-400 font-semibold">
                {Math.round(localGain * 100)}% • {localSpeed.toFixed(2)}x
              </span>
            </div>
          </div>
        </div>

        {/* Embedded Waveform Visualizer Strip inside each Pad */}
        {viewMode === "grid" && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              onSelect?.(sound.id);
              onPlayToggle(sound);
            }}
            className="mt-3.5 h-8 px-2.5 rounded-xl bg-app-bg/70 border border-app-border/70 flex items-center justify-between gap-[2px]"
          >
            {waveBars.map((amp, i) => {
              const barPct = (i / waveBars.length) * 100;
              const activeBar = activeVoice && barPct <= progressPct;
              return (
                <span
                  key={i}
                  style={{ height: `${Math.round(amp * 75)}%` }}
                  className={`flex-1 rounded-full transition-colors ${
                    activeBar
                      ? "bg-gradient-to-t from-cyan-400 to-violet-400 shadow-[0_0_6px_#06B6D4]"
                      : isPlaying
                      ? "bg-cyan-500/30"
                      : "bg-app-border-strong group-hover:bg-slate-600"
                  }`}
                />
              );
            })}
          </div>
        )}

        {/* Expandable Individual Faders */}
        {isExpanded && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="mt-3.5 pt-3 border-t border-app-border space-y-2.5"
          >
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className="flex items-center gap-1 font-bold text-app-muted uppercase">
                  <Volume2 className="w-3 h-3 text-cyan-400" /> Volume (Até 300%)
                </span>
                <div className="flex items-center gap-1">
                  <span className="font-mono font-bold text-cyan-300">
                    {formatGainPercent(localGain)}
                  </span>
                  <button
                    onClick={() => handleGainSlide(1.0)}
                    className="p-0.5 text-app-subtle hover:text-app-text"
                    title="Resetar 100%"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                  </button>
                </div>
              </div>
              <div className="relative flex items-center h-4">
                <div className="absolute inset-x-0 h-1.5 rounded-full bg-app-bg border border-app-border overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-cyan-500 to-violet-500"
                    style={{ width: `${gainFillPct}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={3.0}
                  step={0.02}
                  value={localGain}
                  onChange={(e) => handleGainSlide(parseFloat(e.target.value))}
                  className="relative w-full daw-fader z-10"
                />
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className="flex items-center gap-1 font-bold text-app-muted uppercase">
                  <Gauge className="w-3 h-3 text-violet-400" /> Velocidade WSOLA
                </span>
                <div className="flex items-center gap-1">
                  <span className="font-mono font-bold text-violet-300">
                    {formatSpeedRatio(localSpeed)}
                  </span>
                  <button
                    onClick={() => handleSpeedSlide(1.0)}
                    className="p-0.5 text-app-subtle hover:text-app-text"
                    title="Resetar 1.00x"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                  </button>
                </div>
              </div>
              <div className="relative flex items-center h-4">
                <div className="absolute inset-x-0 h-1.5 rounded-full bg-app-bg border border-app-border overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-violet-500 to-cyan-400"
                    style={{ width: `${speedFillPct}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  value={localSpeed}
                  onChange={(e) => handleSpeedSlide(parseFloat(e.target.value))}
                  className="relative w-full daw-fader z-10"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  function renderContextMenu() {
    return (
      <div className="absolute right-0 top-7 w-56 rounded-2xl bg-app-card border border-app-border-strong shadow-glass py-1.5 z-50 text-xs">
        <button
          onClick={() => {
            setMenuOpen(false);
            onEditInWaveform(sound.id);
          }}
          className="w-full px-3.5 py-2 flex items-center gap-2.5 text-app-text hover:bg-app-hover"
        >
          <AudioWaveform className="w-3.5 h-3.5 text-cyan-400" />
          <span>Editar na Timeline (DAW)</span>
        </button>

        <button
          onClick={() => {
            setMenuOpen(false);
            setRenameValue(sound.title);
            setIsRenaming(true);
          }}
          className="w-full px-3.5 py-2 flex items-center gap-2.5 text-app-text hover:bg-app-hover"
        >
          <Edit3 className="w-3.5 h-3.5 text-app-muted" />
          <span>Renomear</span>
        </button>

        <button
          onClick={() => {
            setMenuOpen(false);
            onToggleFavorite(sound);
          }}
          className="w-full px-3.5 py-2 flex items-center gap-2.5 text-app-text hover:bg-app-hover"
        >
          <Star
            className={`w-3.5 h-3.5 ${
              sound.is_favorite ? "text-violet-400 fill-violet-400" : "text-app-muted"
            }`}
          />
          <span>
            {sound.is_favorite ? "Remover Favorito" : "Adicionar Favorito"}
          </span>
        </button>

        {collections.length > 0 && (
          <div className="my-1 pt-1 border-t border-app-border">
            <div className="px-3.5 py-0.5 text-[10px] font-bold uppercase text-app-subtle flex items-center gap-1">
              <FolderPlus className="w-3 h-3" /> Coleções
            </div>
            {collections.map((col) => {
              const inCol = col.sound_ids.includes(sound.id);
              return (
                <button
                  key={col.id}
                  onClick={() => {
                    onToggleCollection(col.id, sound.id);
                    setMenuOpen(false);
                  }}
                  className="w-full px-3.5 py-1.5 flex items-center justify-between text-app-text hover:bg-app-hover"
                >
                  <span className="truncate">{col.name}</span>
                  {inCol && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                </button>
              );
            })}
          </div>
        )}

        <button
          onClick={() => {
            setMenuOpen(false);
            onOpenLocation(sound.id);
          }}
          className="w-full px-3.5 py-2 flex items-center gap-2.5 text-app-text hover:bg-app-hover"
        >
          <FolderOpen className="w-3.5 h-3.5 text-app-muted" />
          <span>Abrir Localização</span>
        </button>

        <div className="my-1 border-t border-app-border" />

        <button
          onClick={() => {
            setMenuOpen(false);
            onRemoveFromLibrary(sound);
          }}
          className="w-full px-3.5 py-2 flex items-center gap-2.5 text-amber-400 hover:bg-amber-500/10"
        >
          <XCircle className="w-3.5 h-3.5" />
          <span>Remover da Biblioteca</span>
        </button>

        <button
          onClick={() => {
            setMenuOpen(false);
            onDeletePermanently(sound);
          }}
          className="w-full px-3.5 py-2 flex items-center gap-2.5 text-rose-400 hover:bg-rose-500/10"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Excluir p/ Lixeira</span>
        </button>
      </div>
    );
  }
};
