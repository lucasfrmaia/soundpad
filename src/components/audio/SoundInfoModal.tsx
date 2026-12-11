import React, { useEffect, useState } from "react";
import {
  Info,
  X,
  Copy,
  Check,
  FolderOpen,
  FileAudio,
  Clock,
  HardDrive,
  Activity,
  Sliders,
  Play,
  Folder,
  Calendar,
  Keyboard,
} from "lucide-react";
import { useI18n } from "@/i18n";
import { CollectionRecord, SoundRecord } from "@/types/soundpad";
import {
  formatBytes,
  formatDuration,
  formatGainPercent,
  formatSpeedRatio,
} from "@/utils/format";
import { formatHotkeyCompact } from "@/utils/hotkey";

interface SoundInfoModalProps {
  sound: SoundRecord | null;
  collections: CollectionRecord[];
  onOpenLocation: (soundId: string) => void;
  onClose: () => void;
}

export const SoundInfoModal: React.FC<SoundInfoModalProps> = ({
  sound,
  collections,
  onOpenLocation,
  onClose,
}) => {
  const { t, locale } = useI18n();
  const [copiedPath, setCopiedPath] = useState(false);

  useEffect(() => {
    setCopiedPath(false);
  }, [sound?.id]);

  useEffect(() => {
    if (!sound) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sound, onClose]);

  if (!sound) return null;

  const memberCollections = collections.filter((c) =>
    c.sound_ids.includes(sound.id)
  );

  const channelLabel =
    sound.channels === 1
      ? t("info.mono")
      : sound.channels === 2
        ? t("info.stereo")
        : t("info.channelsUnit", { count: sound.channels });

  const formatDateTime = (iso: string | null) => {
    if (!iso) return t("info.neverPlayed");
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "short",
      timeStyle: "short",
    }).format(date);
  };

  const handleCopyPath = async () => {
    try {
      await navigator.clipboard.writeText(sound.file_path);
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sound-info-dialog-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl bg-app-card border border-app-border-strong shadow-popover p-6 max-h-[90vh] overflow-y-auto"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-app-border">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-app-accent/14 border border-app-accent/35 text-app-accent flex items-center justify-center shrink-0">
              <Info className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-app-accent">
                {t("info.title")}
              </div>
              <h3
                id="sound-info-dialog-title"
                title={sound.title}
                className="text-sm font-bold text-app-text truncate mt-0.5"
              >
                {sound.title}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t("info.close")}
            className="p-1.5 rounded-lg text-app-muted hover:text-app-text hover:bg-app-hover transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* File & Path Section */}
        <div className="mt-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="p-3 rounded-xl bg-app-inset border border-app-border">
              <span className="text-[10px] font-bold uppercase tracking-wider text-app-subtle block">
                {t("info.name")}
              </span>
              <p
                title={sound.title}
                className="text-xs font-semibold text-app-text mt-1 break-words select-text"
              >
                {sound.title}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-app-inset border border-app-border">
              <span className="text-[10px] font-bold uppercase tracking-wider text-app-subtle block">
                {t("info.fileName")}
              </span>
              <p
                title={sound.file_name}
                className="text-xs font-mono text-app-muted mt-1 break-all select-text"
              >
                {sound.file_name}
              </p>
            </div>
          </div>

          {/* Full Path with Copy Button */}
          <div className="p-3 rounded-xl bg-app-inset border border-app-border">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-app-subtle">
                {t("info.path")}
              </span>
              <button
                type="button"
                onClick={handleCopyPath}
                className={`h-6 px-2 rounded-md border text-[10px] font-semibold flex items-center gap-1 transition-colors ${
                  copiedPath
                    ? "bg-app-accent/15 border-app-accent/45 text-app-accent"
                    : "bg-app-card border-app-border hover:border-app-border-strong text-app-muted hover:text-app-text"
                }`}
              >
                {copiedPath ? (
                  <>
                    <Check className="w-3 h-3" />
                    <span>{t("info.copied")}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>{t("info.copyPath")}</span>
                  </>
                )}
              </button>
            </div>
            <p className="text-[11px] font-mono text-app-text/90 break-all leading-relaxed select-text">
              {sound.file_path}
            </p>
          </div>

          {/* Technical Audio Specs Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div className="p-3 rounded-xl bg-app-inset border border-app-border">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-app-subtle">
                <FileAudio className="w-3 h-3 text-app-accent" />
                <span>{t("info.format")}</span>
              </div>
              <div className="text-xs font-mono font-bold text-app-text uppercase mt-1">
                {sound.format || "—"}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-app-inset border border-app-border">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-app-subtle">
                <Clock className="w-3 h-3 text-app-accent" />
                <span>{t("info.duration")}</span>
              </div>
              <div className="text-xs font-mono font-bold text-app-text tabular-nums mt-1">
                {formatDuration(sound.duration_ms, true)}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-app-inset border border-app-border">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-app-subtle">
                <HardDrive className="w-3 h-3 text-app-accent" />
                <span>{t("info.size")}</span>
              </div>
              <div className="text-xs font-mono font-bold text-app-text tabular-nums mt-1">
                {formatBytes(sound.file_size_bytes)}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-app-inset border border-app-border">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-app-subtle">
                <Activity className="w-3 h-3 text-app-accent" />
                <span>{t("info.audioSpec")}</span>
              </div>
              <div className="text-xs font-mono font-semibold text-app-text mt-1">
                {sound.sample_rate > 0 ? `${sound.sample_rate} Hz` : "—"} •{" "}
                {channelLabel}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-app-inset border border-app-border">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-app-subtle">
                <Sliders className="w-3 h-3 text-app-accent" />
                <span>{t("info.playbackConfig")}</span>
              </div>
              <div className="text-xs font-mono font-semibold text-app-text tabular-nums mt-1">
                {formatGainPercent(sound.volume_gain)} •{" "}
                {formatSpeedRatio(sound.speed_ratio)}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-app-inset border border-app-border">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-app-subtle">
                <Play className="w-3 h-3 text-app-accent" />
                <span>{t("info.plays")}</span>
              </div>
              <div className="text-xs font-mono font-bold text-app-text tabular-nums mt-1">
                {sound.play_count}
              </div>
            </div>
          </div>

          {/* Collections & Dates */}
          <div className="p-3 rounded-xl bg-app-inset border border-app-border flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-app-subtle">
              <Keyboard className="w-3.5 h-3.5 text-app-accent" />
              <span>{t("info.hotkey")}</span>
            </div>
            {sound.hotkey ? (
              <kbd className="px-2 py-0.5 rounded-md bg-app-accent/14 border border-app-accent/35 text-xs font-mono font-bold text-app-accent">
                {formatHotkeyCompact(sound.hotkey)}
              </kbd>
            ) : (
              <span className="text-[11px] text-app-muted">
                {t("info.noHotkey")}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="p-3 rounded-xl bg-app-inset border border-app-border">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-app-subtle">
                <Folder className="w-3 h-3 text-app-accent" />
                <span>{t("info.collections")}</span>
              </div>
              {memberCollections.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {memberCollections.map((c) => (
                    <span
                      key={c.id}
                      className="px-2 py-0.5 rounded-md bg-app-accent/12 border border-app-accent/35 text-[10px] font-semibold text-app-accent"
                    >
                      {c.name}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-app-muted mt-1">
                  {t("info.noCollections")}
                </p>
              )}
            </div>

            <div className="p-3 rounded-xl bg-app-inset border border-app-border space-y-1.5">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-app-subtle">
                <Calendar className="w-3 h-3 text-app-accent" />
                <span>{t("info.addedAt")}</span>
              </div>
              <div className="text-[11px] font-mono text-app-text tabular-nums">
                {formatDateTime(sound.created_at)}
              </div>
              <div className="text-[10px] text-app-subtle pt-0.5">
                {t("info.lastPlayed")}:{" "}
                <span className="font-mono text-app-muted">
                  {formatDateTime(sound.last_played_at)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="mt-5 pt-4 border-t border-app-border flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => onOpenLocation(sound.id)}
            className="h-9 px-3.5 rounded-xl bg-app-inset hover:bg-app-hover border border-app-border hover:border-app-border-strong text-xs font-semibold text-app-text flex items-center gap-2 transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5 text-app-accent" />
            <span>{t("info.openFolder")}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-xl bg-app-accent-bright hover:brightness-105 text-[#090c05] font-extrabold text-xs shadow-lime transition-all"
          >
            {t("info.close")}
          </button>
        </div>
      </div>
    </div>
  );
};
