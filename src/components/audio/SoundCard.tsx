import React, { useState, useRef, useEffect, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Play,
  Square,
  Star,
  MoreVertical,
  Volume2,
  Gauge,
  AudioWaveform,
  Edit3,
  FolderOpen,
  Trash2,
  XCircle,
  Check,
  Info,
  FolderPlus,
  Clock,
  Keyboard,
} from "lucide-react";
import { useI18n } from "@/i18n";
import {
  CollectionRecord,
  PlaybackVoiceStatus,
  SoundRecord,
  ViewMode,
} from "@/types/soundpad";
import { formatDuration } from "@/utils/format";
import { formatHotkeyCompact } from "@/utils/hotkey";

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
  onRequestHotkey: (sound: SoundRecord) => void;
  onRequestRename: (sound: SoundRecord) => void;
  onShowInfo: (sound: SoundRecord) => void;
  onRemoveFromLibrary: (sound: SoundRecord) => void;
  onDeletePermanently: (sound: SoundRecord) => void;
  onOpenLocation: (soundId: string) => void;
  onToggleCollection: (collectionId: string, soundId: string) => void;
}

function speedToSliderPos(speed: number): number {
  const clamped = Math.max(0.5, Math.min(2.0, speed));
  if (clamped <= 1.0) {
    return Math.round(((clamped - 0.5) / 0.5) * 50);
  }
  return Math.round(50 + ((clamped - 1.0) / 1.0) * 50);
}

function sliderPosToSpeed(pos: number): number {
  const clamped = Math.max(0, Math.min(100, pos));
  if (clamped <= 50) {
    return Number((0.5 + (clamped / 50) * 0.5).toFixed(2));
  }
  return Number((1.0 + ((clamped - 50) / 50) * 1.0).toFixed(2));
}

export const SoundCard: React.FC<SoundCardProps> = React.memo(({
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
  onToggleFavorite,
  onToggleExpandControls,
  onChangeGainAndSpeed,
  onEditInWaveform,
  onRequestHotkey,
  onRequestRename,
  onShowInfo,
  onRemoveFromLibrary,
  onDeletePermanently,
  onOpenLocation,
  onToggleCollection,
}) => {
  const { t } = useI18n();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: sound.id, disabled: !isCustomOrder });

  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState<React.CSSProperties>({
    visibility: "hidden",
  });
  const [localGain, setLocalGain] = useState(Math.min(2, sound.volume_gain));
  const [localSpeed, setLocalSpeed] = useState(Math.min(2, sound.speed_ratio));

  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const speedTimerRef = useRef<number | null>(null);
  const gainTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (speedTimerRef.current !== null) window.clearTimeout(speedTimerRef.current);
      if (gainTimerRef.current !== null) window.clearTimeout(gainTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setLocalGain(Math.min(2, sound.volume_gain));
  }, [sound.volume_gain]);

  useEffect(() => {
    setLocalSpeed(Math.min(2, sound.speed_ratio));
  }, [sound.speed_ratio]);

  useLayoutEffect(() => {
    if (!menuOpen || !menuButtonRef.current || !menuRef.current) return;
    const anchor = menuButtonRef.current.getBoundingClientRect();
    const height = Math.min(menuRef.current.scrollHeight, window.innerHeight - 24);
    const top =
      anchor.bottom + 8 + height <= window.innerHeight - 12
        ? anchor.bottom + 8
        : Math.max(12, anchor.top - height - 8);
    setMenuPosition({
      top,
      left: Math.max(12, Math.min(window.innerWidth - 240, anchor.right - 228)),
      maxHeight: window.innerHeight - 24,
    });
  }, [menuOpen]);

  useLayoutEffect(() => {
    if (menuOpen && menuPosition.visibility !== "hidden") {
      menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    }
  }, [menuOpen, menuPosition]);

  useEffect(() => {
    if (!menuOpen) return;
    const outside = (e: MouseEvent) => {
      if (
        !menuRef.current?.contains(e.target as Node) &&
        !menuButtonRef.current?.contains(e.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    const close = (e: Event) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menuOpen]);

  const handleMenuKey = (e: React.KeyboardEvent) => {
    if (e.key === "Tab") {
      setMenuOpen(false);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const buttons = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>("button") || []
    );
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? buttons.length - 1
          : (current + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) %
            buttons.length;
    buttons[next]?.focus();
  };

  const isPlaying = Boolean(activeVoice && !activeVoice.is_paused);
  const modified =
    Math.abs(localGain - 1) > 0.01 || Math.abs(localSpeed - 1) > 0.01;
  const showActionsAlways = isExpanded || menuOpen || isPlaying || modified;

  const changeGain = (value: number) => {
    const pct = Math.max(0, Math.min(200, Math.round(value * 100)));
    const gain = pct / 100;
    setLocalGain(gain);
    if (gainTimerRef.current !== null) {
      window.clearTimeout(gainTimerRef.current);
    }
    gainTimerRef.current = window.setTimeout(() => {
      gainTimerRef.current = null;
      onChangeGainAndSpeed(sound.id, gain, undefined);
    }, 20);
  };

  const changeSpeed = (value: number) => {
    const speed = Number(Math.max(0.5, Math.min(2, value)).toFixed(2));
    setLocalSpeed(speed);
    // Debounce WSOLA recalculation while dragging slider to prevent clicks/pops & CPU spikes
    if (speedTimerRef.current !== null) {
      window.clearTimeout(speedTimerRef.current);
    }
    speedTimerRef.current = window.setTimeout(() => {
      speedTimerRef.current = null;
      onChangeGainAndSpeed(sound.id, undefined, speed);
    }, 85);
  };

  const gainPercent = Math.max(0, Math.min(200, Math.round(localGain * 100)));
  const speedSliderPos = speedToSliderPos(localSpeed);
  const gainPct = `${(gainPercent / 200) * 100}%`;
  const speedPct = `${speedSliderPos}%`;

  const dragProps = isCustomOrder ? { ...attributes, ...listeners } : {};

  return (
    <>
      <article
        ref={setNodeRef}
        {...dragProps}
        style={{
          transform: CSS.Transform.toString(transform),
          transition,
          opacity: isDragging ? 0.5 : 1,
          zIndex: isDragging ? 30 : undefined,
        }}
        onClick={() => onSelect?.(sound.id)}
        className={`group relative min-w-0 rounded-2xl border transition-all ${
          viewMode === "list" ? "px-4 py-3" : "p-4"
        } ${
          isPlaying
            ? "bg-app-card border-app-accent/60 shadow-[0_0_24px_rgba(163,230,53,0.09)]"
            : isSelected
              ? "bg-app-card border-app-border-strong"
              : "bg-app-card border-app-border hover:border-app-border-strong hover:bg-app-hover/40"
        } ${isCustomOrder ? "cursor-grab active:cursor-grabbing" : ""}`}
      >
        {/* Top / Main Horizontal Row */}
        <div className="flex items-center gap-3.5 min-w-0">
          {/* Index badge in List View */}
          {viewMode === "list" && (
            <span className="w-6 text-[11px] font-mono text-app-subtle tabular-nums shrink-0">
              {String(index + 1).padStart(2, "0")}
            </span>
          )}

          {/* Circular Play / Stop Button */}
          <button
            type="button"
            aria-label={
              isPlaying
                ? t("card.stop", { title: sound.title })
                : t("card.play", { title: sound.title })
            }
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onSelect?.(sound.id);
              onPlayToggle(sound);
            }}
            className={`${
              viewMode === "list" ? "w-9 h-9" : "w-11 h-11"
            } rounded-full flex items-center justify-center shrink-0 transition-all ${
              isPlaying
                ? "bg-app-accent text-[#090c05] shadow-lime scale-[1.03]"
                : "bg-app-hover hover:bg-app-border-strong text-app-text"
            }`}
          >
            {isPlaying ? (
              <Square className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>

          {/* Title & Clock Duration */}
          <div className="min-w-0 flex-1">
            <h2
              title={sound.title}
              className="text-[13px] font-bold text-app-text truncate leading-snug"
            >
              {sound.title}
            </h2>

            <div className="mt-1 flex items-center gap-2 text-[11px] font-mono text-app-subtle tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3 opacity-75 shrink-0" />
                <span>{formatDuration(sound.duration_ms / localSpeed)}</span>
              </span>

              {sound.is_favorite && (
                <Star className="w-3 h-3 text-app-accent fill-current shrink-0" />
              )}

              {sound.hotkey && (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequestHotkey(sound);
                  }}
                  title={t("card.hotkeyTooltip", {
                    hotkey: formatHotkeyCompact(sound.hotkey),
                  })}
                  className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-md bg-app-accent/12 hover:bg-app-accent/20 border border-app-accent/35 text-[10px] font-mono font-bold text-app-accent transition-colors max-w-[120px] truncate"
                >
                  <Keyboard className="w-2.5 h-2.5 shrink-0" />
                  <span className="truncate">
                    {formatHotkeyCompact(sound.hotkey)}
                  </span>
                </button>
              )}

              {viewMode === "list" && (
                <span className="px-1.5 py-[1px] rounded bg-app-inset border border-app-border text-[9px] uppercase text-app-subtle">
                  {sound.format}
                </span>
              )}
            </div>
          </div>

          {/* Right Controls: Volume Drawer Toggle + 3-Dot Menu */}
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className={`flex items-center gap-1 shrink-0 transition-opacity duration-150 ${
              showActionsAlways || viewMode === "list"
                ? "opacity-100"
                : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
            }`}
          >
            {viewMode === "list" && (
              <button
                type="button"
                title={
                  sound.is_favorite
                    ? t("card.removeFavorite")
                    : t("card.addFavorite")
                }
                aria-label={
                  sound.is_favorite
                    ? t("card.removeFavorite")
                    : t("card.addFavorite")
                }
                onClick={() => onToggleFavorite(sound)}
                className={`w-8 h-8 rounded-[10px] border flex items-center justify-center transition-colors ${
                  sound.is_favorite
                    ? "bg-app-accent/12 border-app-accent/40 text-app-accent"
                    : "bg-app-inset border-app-border text-app-subtle hover:text-app-text"
                }`}
              >
                <Star
                  className={`w-3.5 h-3.5 ${
                    sound.is_favorite ? "fill-current" : ""
                  }`}
                />
              </button>
            )}

            <button
              type="button"
              aria-expanded={isExpanded}
              title={t("card.volumeSpeedControls")}
              aria-label={t("card.volumeSpeedControls")}
              onClick={() => onToggleExpandControls(sound.id)}
              className={`w-8 h-8 rounded-[10px] border flex items-center justify-center transition-all ${
                isExpanded
                  ? "bg-app-amber/12 border-app-amber/80 text-app-amber shadow-amber"
                  : modified
                    ? "bg-app-accent/12 border-app-accent/45 text-app-accent"
                    : "bg-app-inset border-app-border hover:border-app-border-strong text-app-muted hover:text-app-text"
              }`}
            >
              <Volume2 className="w-4 h-4" />
            </button>

            <button
              ref={menuButtonRef}
              type="button"
              title={t("card.moreOptions", { title: sound.title })}
              aria-label={t("card.moreOptions", { title: sound.title })}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              className="w-6 h-8 rounded-lg flex items-center justify-center text-app-subtle hover:text-app-text hover:bg-app-hover transition-colors"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Expandable Inline Volume & Speed Panel (Matches "mola" card in reference) */}
        <div
          className={`sound-controls-collapse ${isExpanded ? "is-open" : ""}`}
          aria-hidden={!isExpanded}
        >
          <div>
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="mt-3.5 p-3 rounded-xl bg-app-inset border border-app-border space-y-2.5"
            >
              {/* Volume Row (0% - 200%, step 1%, 100% = exact 50% midpoint) */}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  title={t("card.resetVolume")}
                  aria-label={t("card.resetVolume")}
                  onClick={() => changeGain(1)}
                  className="w-4 flex items-center justify-center text-app-subtle hover:text-app-accent transition-colors shrink-0"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                </button>
                <div className="relative flex-1 min-w-0 flex items-center">
                  <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[2px] h-2 rounded-full bg-white/15" />
                  <input
                    id={"gain-" + sound.id}
                    className="soundpad-slider relative z-10 w-full"
                    style={{ "--slider-pct": gainPct } as React.CSSProperties}
                    type="range"
                    min={0}
                    max={200}
                    step={1}
                    value={gainPercent}
                    aria-label={t("card.volume")}
                    aria-valuetext={gainPercent + "%"}
                    onChange={(e) => changeGain(Number(e.target.value) / 100)}
                  />
                </div>
                <span className="w-11 text-right text-[11px] font-mono font-semibold text-app-muted tabular-nums shrink-0">
                  {gainPercent}%
                </span>
              </div>

              {/* Speed Row (0.50x - 2.00x, symmetric around 1.00x = exact 50% midpoint) */}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  title={t("card.resetSpeed")}
                  aria-label={t("card.resetSpeed")}
                  onClick={() => changeSpeed(1)}
                  className="w-4 flex items-center justify-center text-app-subtle hover:text-app-accent transition-colors shrink-0"
                >
                  <Gauge className="w-3.5 h-3.5" />
                </button>
                <div className="relative flex-1 min-w-0 flex items-center">
                  <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[2px] h-2 rounded-full bg-white/15" />
                  <input
                    id={"speed-" + sound.id}
                    className="soundpad-slider relative z-10 w-full"
                    style={{ "--slider-pct": speedPct } as React.CSSProperties}
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={speedSliderPos}
                    aria-label={t("card.speed")}
                    aria-valuetext={localSpeed.toFixed(2) + "x"}
                    onChange={(e) => changeSpeed(sliderPosToSpeed(Number(e.target.value)))}
                  />
                </div>
                <span className="w-11 text-right text-[11px] font-mono font-semibold text-app-muted tabular-nums shrink-0">
                  {localSpeed.toFixed(2)}x
                </span>
              </div>
            </div>
          </div>
        </div>
      </article>

      {menuOpen && createPortal(renderContextMenu(), document.body)}
    </>
  );

  function renderContextMenu() {
    return (
      <div
        ref={menuRef}
        role="menu"
        aria-label={t("card.moreOptions", { title: sound.title })}
        className="sound-context-menu"
        style={menuPosition}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleMenuKey}
      >
        <button
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onShowInfo(sound);
          }}
          className="w-full px-3 py-2 flex items-center gap-2.5 text-app-text hover:bg-app-hover"
        >
          <Info className="w-3.5 h-3.5 text-app-accent" />
          <span>{t("card.menu.info")}</span>
        </button>

        <button
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onEditInWaveform(sound.id);
          }}
          className="w-full px-3 py-2 flex items-center gap-2.5 text-app-text hover:bg-app-hover"
        >
          <AudioWaveform className="w-3.5 h-3.5 text-app-accent" />
          <span>{t("card.menu.editAudio")}</span>
        </button>

        <button
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onRequestHotkey(sound);
          }}
          className="w-full px-3 py-2 flex items-center gap-2.5 text-app-text hover:bg-app-hover"
        >
          <Keyboard className="w-3.5 h-3.5 text-app-accent" />
          <span className="truncate">
            {sound.hotkey
              ? t("card.menu.changeHotkey", {
                  hotkey: formatHotkeyCompact(sound.hotkey),
                })
              : t("card.menu.setHotkey")}
          </span>
        </button>

        <button
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onRequestRename(sound);
          }}
          className="w-full px-3 py-2 flex items-center gap-2.5 text-app-text hover:bg-app-hover"
        >
          <Edit3 className="w-3.5 h-3.5 text-app-muted" />
          <span>{t("card.menu.rename")}</span>
        </button>

        <button
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onToggleFavorite(sound);
          }}
          className="w-full px-3 py-2 flex items-center gap-2.5 text-app-text hover:bg-app-hover"
        >
          <Star
            className={`w-3.5 h-3.5 ${
              sound.is_favorite
                ? "text-app-accent fill-current"
                : "text-app-muted"
            }`}
          />
          <span>
            {sound.is_favorite
              ? t("card.removeFavorite")
              : t("card.addFavorite")}
          </span>
        </button>

        {collections.length > 0 && (
          <div className="my-1 pt-1 border-t border-app-border">
            <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-app-subtle flex items-center gap-1.5">
              <FolderPlus className="w-3 h-3" /> {t("card.menu.collections")}
            </div>
            {collections.map((col) => {
              const inCol = col.sound_ids.includes(sound.id);
              return (
                <button
                  role="menuitem"
                  key={col.id}
                  onClick={() => {
                    onToggleCollection(col.id, sound.id);
                    setMenuOpen(false);
                  }}
                  className="w-full px-3 py-1.5 flex items-center justify-between text-app-text hover:bg-app-hover"
                >
                  <span className="truncate">{col.name}</span>
                  {inCol && <Check className="w-3.5 h-3.5 text-app-accent" />}
                </button>
              );
            })}
          </div>
        )}

        <button
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onOpenLocation(sound.id);
          }}
          className="w-full px-3 py-2 flex items-center gap-2.5 text-app-text hover:bg-app-hover"
        >
          <FolderOpen className="w-3.5 h-3.5 text-app-muted" />
          <span>{t("card.menu.openLocation")}</span>
        </button>

        <div className="my-1 border-t border-app-border" />

        <button
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onRemoveFromLibrary(sound);
          }}
          className="w-full px-3 py-2 flex items-center gap-2.5 text-amber-400 hover:bg-amber-500/10"
        >
          <XCircle className="w-3.5 h-3.5" />
          <span>{t("card.menu.removeFromLibrary")}</span>
        </button>

        <button
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onDeletePermanently(sound);
          }}
          className="w-full px-3 py-2 flex items-center gap-2.5 text-red-400 hover:bg-red-500/10"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>{t("card.menu.moveToTrash")}</span>
        </button>
      </div>
    );
  }
});
