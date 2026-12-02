import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Scissors,
  Trash2,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  Play,
  Square,
  SkipBack,
  Save,
  CopyPlus,
  RotateCcw,
  AudioWaveform,
  ArrowLeftRight,
  Volume2,
  ChevronDown,
  Check,
} from "lucide-react";
import { WaveformCanvas } from "@/components/waveform/WaveformCanvas";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useI18n } from "@/i18n";
import {
  apiExportEditorAudio,
  apiLoadWaveformForEditor,
  apiPreviewEditorTimeline,
  apiSplitEditorClips,
  apiStopAllSounds,
} from "@/services/soundpadApi";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import {
  EditorWaveformPayload,
  SoundRecord,
  TimelineClip,
} from "@/types/soundpad";
import { formatDuration } from "@/utils/format";

interface WaveformEditorViewProps {
  sounds: SoundRecord[];
  onExportSuccess: (saved: SoundRecord) => void;
}

export const WaveformEditorView: React.FC<WaveformEditorViewProps> = ({
  sounds,
  onExportSuccess,
}) => {
  const { t } = useI18n();
  const {
    editingSoundId,
    openInEditor,
    setActiveTab,
    pushNotification,
  } = useSoundpadStore();

  const [payload, setPayload] = useState<EditorWaveformPayload | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [clips, setClips] = useState<TimelineClip[]>([]);
  const [undoStack, setUndoStack] = useState<TimelineClip[][]>([]);
  const [redoStack, setRedoStack] = useState<TimelineClip[][]>([]);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [playheadFrame, setPlayheadFrame] = useState(0);
  const [zoomLevel, setZoomLevel] = useState(1.0);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [newAudioTitle, setNewAudioTitle] = useState("");
  const [showReplaceConfirm, setShowReplaceConfirm] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [trackDropdownOpen, setTrackDropdownOpen] = useState(false);

  const rafRef = useRef<number | null>(null);
  const playbackTrackerRef = useRef<{
    startFrame: number;
    endFrame: number;
    startedAtMs: number;
    sampleRate: number;
  } | null>(null);

  const activeSoundId = editingSoundId || sounds[0]?.id || null;

  const stopPreviewPlayback = useCallback(async (stopEngine = true) => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    playbackTrackerRef.current = null;
    setIsPreviewPlaying(false);
    if (stopEngine) {
      try {
        await apiStopAllSounds();
      } catch {
        // ignore
      }
    }
  }, []);

  // Ensure preview audio stops cleanly when leaving the Editor view
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      if (playbackTrackerRef.current) {
        apiStopAllSounds().catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    stopPreviewPlayback(true);
    if (!activeSoundId) {
      setPayload(null);
      setClips([]);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    apiLoadWaveformForEditor(activeSoundId)
      .then((data) => {
        if (cancelled) return;
        setPayload(data);
        setClips([data.initial_clip]);
        setUndoStack([]);
        setRedoStack([]);
        setSelectedClipId(data.initial_clip.id);
        setPlayheadFrame(0);
        setNewAudioTitle(`${data.title} (Editado)`);
      })
      .catch((err) => {
        if (!cancelled) {
          pushNotification({
            type: "error",
            title: t("editor.loadError"),
            message: err instanceof Error ? err.message : String(err),
          });
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeSoundId, pushNotification]);

  const commitClipsChange = useCallback(
    (nextClips: TimelineClip[], actionFeedback?: string) => {
      if (playbackTrackerRef.current) {
        stopPreviewPlayback(true);
      }
      setUndoStack((prev) => [...prev.slice(-29), clips]);
      setRedoStack([]);
      setClips(nextClips);
      if (actionFeedback) {
        pushNotification({
          type: "info",
          title: actionFeedback,
        });
      }
    },
    [clips, pushNotification, stopPreviewPlayback]
  );

  const handleSplitAtPlayhead = useCallback(async () => {
    if (!payload || clips.length === 0) return;
    const afterSplit = await apiSplitEditorClips(clips, playheadFrame);
    if (afterSplit.length === clips.length) {
      pushNotification({
        type: "warning",
        title: t("editor.splitWarn"),
      });
      return;
    }
    commitClipsChange(
      afterSplit,
      t("editor.splitFeedback", {
        time: formatDuration(
          (playheadFrame / payload.sample_rate) * 1000,
          true
        ),
      })
    );
  }, [payload, clips, playheadFrame, commitClipsChange, pushNotification, t]);

  const handleDeleteSelectedClip = useCallback(
    (closeGapRipple = false) => {
      if (!selectedClipId) {
        pushNotification({
          type: "warning",
          title: t("editor.deleteWarn"),
        });
        return;
      }
      const target = clips.find((c) => c.id === selectedClipId);
      if (!target) return;

      const targetLen = target.source_end_frame - target.source_start_frame;
      let remaining = clips.filter((c) => c.id !== selectedClipId);

      if (closeGapRipple) {
        remaining = remaining.map((c) => {
          if (c.timeline_start_frame > target.timeline_start_frame) {
            return {
              ...c,
              timeline_start_frame: Math.max(
                0,
                c.timeline_start_frame - targetLen
              ),
            };
          }
          return c;
        });
      }

      setSelectedClipId(remaining[0]?.id || null);
      commitClipsChange(
        remaining,
        closeGapRipple
          ? t("editor.rippleFeedback")
          : t("editor.deleteFeedback")
      );
    },
    [selectedClipId, clips, commitClipsChange, pushNotification, t]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    if (playbackTrackerRef.current) stopPreviewPlayback(true);
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev, clips]);
    setClips(previous);
    pushNotification({ type: "info", title: t("editor.undoFeedback") });
  }, [undoStack, clips, pushNotification, stopPreviewPlayback, t]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    if (playbackTrackerRef.current) stopPreviewPlayback(true);
    const next = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev, clips]);
    setClips(next);
    pushNotification({ type: "info", title: t("editor.redoFeedback") });
  }, [redoStack, clips, pushNotification, stopPreviewPlayback, t]);

  const startPreviewFrom = useCallback(
    async (requestedStartFrame: number) => {
      if (!payload || clips.length === 0) return;

      const totalEditedFrames = clips.reduce(
        (max, c) =>
          Math.max(
            max,
            c.timeline_start_frame + (c.source_end_frame - c.source_start_frame)
          ),
        0
      );
      if (totalEditedFrames <= 0) return;

      // If playhead is at or near the end of the edited timeline, restart cleanly from 0:00
      const startFrame =
        requestedStartFrame >= totalEditedFrames - Math.floor(payload.sample_rate * 0.05)
          ? 0
          : Math.max(0, Math.round(requestedStartFrame));

      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }

      try {
        setPlayheadFrame(startFrame);
        setIsPreviewPlaying(true);
        await apiPreviewEditorTimeline(payload.sound_id, clips, startFrame);

        const startedAtMs = performance.now();
        playbackTrackerRef.current = {
          startFrame,
          endFrame: totalEditedFrames,
          startedAtMs,
          sampleRate: payload.sample_rate,
        };

        const tick = (nowMs: number) => {
          const tracker = playbackTrackerRef.current;
          if (!tracker) return;
          const elapsedSec = Math.max(0, (nowMs - tracker.startedAtMs) / 1000);
          const nextFrame = Math.min(
            tracker.endFrame,
            tracker.startFrame + Math.round(elapsedSec * tracker.sampleRate)
          );
          setPlayheadFrame(nextFrame);

          if (nextFrame >= tracker.endFrame) {
            rafRef.current = null;
            playbackTrackerRef.current = null;
            setIsPreviewPlaying(false);
            return;
          }
          rafRef.current = window.requestAnimationFrame(tick);
        };

        rafRef.current = window.requestAnimationFrame(tick);
      } catch (err) {
        playbackTrackerRef.current = null;
        setIsPreviewPlaying(false);
        pushNotification({
          type: "error",
          title: t("editor.previewError"),
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [payload, clips, pushNotification]
  );

  const handleTogglePreview = useCallback(async () => {
    if (!payload) return;
    if (isPreviewPlaying) {
      await stopPreviewPlayback(true);
      return;
    }
    await startPreviewFrom(playheadFrame);
  }, [payload, isPreviewPlaying, playheadFrame, stopPreviewPlayback, startPreviewFrom]);

  const handleSeekFrame = useCallback(
    (frame: number) => {
      setPlayheadFrame(frame);
      if (isPreviewPlaying) {
        startPreviewFrom(frame);
      }
    },
    [isPreviewPlaying, startPreviewFrom]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (e.key.toLowerCase() === "s" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        handleSplitAtPlayhead();
        return;
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        handleDeleteSelectedClip(e.shiftKey);
        return;
      }

      if (e.key === " ") {
        e.preventDefault();
        handleTogglePreview();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleSplitAtPlayhead,
    handleDeleteSelectedClip,
    handleUndo,
    handleRedo,
    handleTogglePreview,
  ]);

  const handleMoveClip = (clipId: string, newTimelineStartFrame: number) => {
    setClips((prev) =>
      prev.map((c) =>
        c.id === clipId
          ? { ...c, timeline_start_frame: newTimelineStartFrame }
          : c
      )
    );
  };

  const handleExport = async (replaceOriginal: boolean) => {
    if (!payload) return;
    setIsExporting(true);
    try {
      const saved = await apiExportEditorAudio(
        payload.sound_id,
        clips,
        replaceOriginal,
        replaceOriginal ? undefined : newAudioTitle
      );
      pushNotification({
        type: "success",
        title: replaceOriginal
          ? t("editor.updatedTitle")
          : t("editor.savedNewTitle"),
        message: `${saved.title} (${formatDuration(saved.duration_ms)})`,
      });
      onExportSuccess(saved);
      setShowReplaceConfirm(false);
    } catch (err) {
      pushNotification({
        type: "error",
        title: t("editor.exportError"),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsExporting(false);
    }
  };

  const selectedClip = clips.find((c) => c.id === selectedClipId) || null;
  const editedTotalFrames = clips.reduce(
    (max, c) =>
      Math.max(
        max,
        c.timeline_start_frame + (c.source_end_frame - c.source_start_frame)
      ),
    0
  );
  const editedDurationMs = payload
    ? (editedTotalFrames / payload.sample_rate) * 1000
    : 0;

  return (
    <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden bg-app-bg select-none">
      {/* Top Studio DAW Transport & Tool Strip */}
      <header className="px-5 py-3 bg-app-topbar border-b border-app-border flex flex-wrap items-center justify-between gap-3 shrink-0 z-20">
        {/* Left: Track Selector Dropdown */}
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-app-accent/12 border border-app-accent/35 flex items-center justify-center text-app-accent">
            <AudioWaveform className="w-4 h-4" />
          </div>

          <div className="relative">
            <button
              onClick={() => setTrackDropdownOpen((v) => !v)}
              className="h-8 px-3 rounded-lg bg-app-card hover:bg-app-elevated border border-app-border-strong text-xs font-bold text-app-text flex items-center gap-2 transition-colors"
            >
              <span className="truncate max-w-[190px]">
                {payload ? payload.title : t("editor.selectAudio")}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-app-subtle" />
            </button>

            {trackDropdownOpen && (
              <div className="absolute left-0 top-10 w-64 max-h-72 overflow-y-auto rounded-xl bg-app-card border border-app-border-strong shadow-popover py-1.5 z-50">
                <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-app-subtle">
                  {t("editor.selectFromLibrary")}
                </div>
                {sounds.map((s) => {
                  const active = s.id === activeSoundId;
                  return (
                    <button
                      key={s.id}
                      onClick={() => {
                        openInEditor(s.id);
                        setTrackDropdownOpen(false);
                      }}
                      className={`w-full px-3 py-1.5 flex items-center justify-between text-xs ${
                        active
                          ? "bg-app-accent/15 text-app-accent font-semibold"
                          : "text-app-text hover:bg-app-hover"
                      }`}
                    >
                      <span className="truncate">{s.title}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] font-mono text-app-subtle">
                          {formatDuration(s.duration_ms)}
                        </span>
                        {active && <Check className="w-3 h-3 text-app-accent" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Center: Digital Studio LED Timecode Display */}
        {payload && (
          <div className="h-9 px-4 rounded-xl bg-[#090B0E] border border-app-border-strong flex items-center gap-4 font-mono text-xs tabular-nums shadow-inner">
            <div>
              <span className="text-[9px] text-app-subtle block leading-none">
                {t("editor.playhead")}
              </span>
              <span className="text-app-accent font-bold">
                {formatDuration(
                  (playheadFrame / payload.sample_rate) * 1000,
                  true
                )}
              </span>
            </div>
            <div className="h-5 w-px bg-app-border" />
            <div>
              <span className="text-[9px] text-app-subtle block leading-none">
                {t("editor.finalDuration")}
              </span>
              <span className="text-app-text font-bold">
                {formatDuration(editedDurationMs, true)}
              </span>
            </div>
            <div className="hidden sm:block h-5 w-px bg-app-border" />
            <div className="hidden sm:block">
              <span className="text-[9px] text-app-subtle block leading-none">
                {t("editor.samples")}
              </span>
              <span className="text-app-muted">
                {playheadFrame.toLocaleString()} smp
              </span>
            </div>
          </div>
        )}

        {/* Right: Editing Tool Strip */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => handleSeekFrame(0)}
            disabled={!payload}
            title={t("editor.rewindTooltip")}
            aria-label={t("editor.rewindTooltip")}
            className="w-8 h-8 rounded-lg bg-app-card hover:bg-app-hover disabled:opacity-35 border border-app-border flex items-center justify-center text-app-text transition-colors"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={handleTogglePreview}
            disabled={!payload || clips.length === 0}
            title={t("editor.playTooltip")}
            className={`h-8 px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
              isPreviewPlaying
                ? "bg-red-500 hover:bg-red-400 text-white shadow-lg shadow-red-500/20"
                : "bg-app-accent hover:brightness-110 text-black shadow-lime"
            }`}
          >
            {isPreviewPlaying ? (
              <>
                <Square className="w-3 h-3 fill-current" />
                <span>{t("editor.stop")}</span>
              </>
            ) : (
              <>
                <Play className="w-3 h-3 fill-current" />
                <span>{t("editor.play")}</span>
              </>
            )}
          </button>

          <div className="h-4 w-px bg-app-border mx-1" />

          <button
            onClick={handleSplitAtPlayhead}
            disabled={!payload}
            title={t("editor.splitTooltip")}
            className="h-8 px-2.5 rounded-lg bg-app-card hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
          >
            <Scissors className="w-3.5 h-3.5 text-app-accent" />
            <span>{t("editor.split")}</span>
            <kbd className="px-1 py-[1px] rounded bg-app-bg border border-app-border font-mono text-[9px] text-app-accent">
              S
            </kbd>
          </button>

          <button
            onClick={() => handleDeleteSelectedClip(false)}
            disabled={!selectedClipId}
            title={t("editor.deleteTooltip")}
            className="h-8 px-2.5 rounded-lg bg-app-card hover:bg-red-500/15 disabled:opacity-35 border border-app-border text-xs font-semibold text-red-400 flex items-center gap-1 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span className="hidden md:inline">{t("editor.delete")}</span>
          </button>

          <button
            onClick={() => handleDeleteSelectedClip(true)}
            disabled={!selectedClipId}
            title={t("editor.rippleTooltip")}
            className="h-8 px-2.5 rounded-lg bg-app-card hover:bg-amber-500/15 disabled:opacity-35 border border-app-border text-xs font-semibold text-amber-300 flex items-center gap-1 transition-colors"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">{t("editor.ripple")}</span>
          </button>

          <div className="h-4 w-px bg-app-border mx-1" />

          <button
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            title={t("editor.undoTooltip")}
            className="w-8 h-8 rounded-lg bg-app-card hover:bg-app-hover disabled:opacity-30 border border-app-border flex items-center justify-center text-app-text transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            title={t("editor.redoTooltip")}
            className="w-8 h-8 rounded-lg bg-app-card hover:bg-app-hover disabled:opacity-30 border border-app-border flex items-center justify-center text-app-text transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          {/* Zoom Pill */}
          <div className="hidden sm:flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-app-card border border-app-border ml-1">
            <ZoomOut
              onClick={() => setZoomLevel((z) => Math.max(1, z - 0.5))}
              className="w-3.5 h-3.5 text-app-muted hover:text-app-text cursor-pointer"
            />
            <input
              type="range"
              min={1.0}
              max={6.0}
              step={0.25}
              value={zoomLevel}
              onChange={(e) => setZoomLevel(parseFloat(e.target.value))}
              style={{ "--slider-pct": `${((zoomLevel - 1) / 5) * 100}%` } as React.CSSProperties}
              className="w-16 soundpad-slider"
            />
            <ZoomIn
              onClick={() => setZoomLevel((z) => Math.min(6, z + 0.5))}
              className="w-3.5 h-3.5 text-app-muted hover:text-app-text cursor-pointer"
            />
          </div>
        </div>
      </header>

      {/* Main Editor Body */}
      <div className="flex-1 overflow-y-auto p-5 flex flex-col justify-between gap-4">
        {!payload || isLoading ? (
          <div className="flex-1 rounded-2xl bg-app-card border border-app-border flex flex-col items-center justify-center text-center p-8">
            <AudioWaveform className="w-10 h-10 text-app-accent animate-pulse mb-3" />
            <p className="text-xs font-semibold text-app-text">
              {sounds.length === 0
                ? t("editor.emptyLibrary")
                : t("editor.loadingSamples")}
            </p>
          </div>
        ) : (
          <>
            {/* Center Waveform Viewport */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-app-muted px-1">
                <span>
                  {t("editor.hintPrefix")}{" "}
                  <strong className="text-app-accent font-mono">
                    {t("editor.hintSpace")}
                  </strong>{" "}
                  {t("editor.hintPlay")}{" "}
                  <strong className="text-app-accent font-mono">S</strong>{" "}
                  {t("editor.hintCut")}
                </span>
                <button
                  onClick={() => {
                    commitClipsChange(
                      [payload.initial_clip],
                      t("editor.resetFeedback")
                    );
                    setSelectedClipId(payload.initial_clip.id);
                  }}
                  className="text-[11px] font-semibold text-app-muted hover:text-app-text flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" /> {t("editor.resetCuts")}
                </button>
              </div>

              <WaveformCanvas
                sampleRate={payload.sample_rate}
                sourceTotalFrames={payload.total_frames}
                peaksHigh={payload.peaks_high}
                clips={clips}
                selectedClipId={selectedClipId}
                playheadFrame={playheadFrame}
                isPlaying={isPreviewPlaying}
                zoomLevel={zoomLevel}
                scrollOffsetPx={0}
                onSeekFrame={handleSeekFrame}
                onSelectClip={setSelectedClipId}
                onMoveClip={handleMoveClip}
              />
            </div>

            {/* Bottom Studio Dock: Clip Inspector + Non-Destructive Export */}
            <div className="p-4 rounded-2xl bg-app-card border border-app-border flex flex-wrap items-center justify-between gap-4">
              {/* Selected Clip Parameters */}
              <div className="flex flex-wrap items-center gap-4">
                <div className="px-3 py-1.5 rounded-xl bg-app-inset border border-app-border">
                  <span className="text-[9px] font-bold uppercase tracking-wider text-app-subtle block">
                    {t("editor.activeClip")}
                  </span>
                  <span className="text-xs font-bold text-app-text">
                    {selectedClip
                      ? selectedClip.label
                      : t("editor.noneSelected")}
                  </span>
                </div>

                {selectedClip && (
                  <div className="flex items-center gap-3 px-3 py-1.5 rounded-xl bg-app-inset border border-app-border">
                    <Volume2 className="w-3.5 h-3.5 text-app-accent" />
                    <span className="text-[11px] text-app-muted">
                      {t("editor.clipGain")}
                    </span>
                    <input
                      type="range"
                      min={0.1}
                      max={2.0}
                      step={0.05}
                      value={selectedClip.gain}
                      onChange={(e) => {
                        const g = parseFloat(e.target.value);
                        setClips((prev) =>
                          prev.map((c) =>
                            c.id === selectedClip.id ? { ...c, gain: g } : c
                          )
                        );
                      }}
                      style={{ "--slider-pct": `${((selectedClip.gain - 0.1) / 1.9) * 100}%` } as React.CSSProperties}
                      className="w-24 soundpad-slider"
                    />
                    <span className="text-xs font-mono font-bold text-app-text w-10 text-right">
                      {Math.round(selectedClip.gain * 100)}%
                    </span>
                  </div>
                )}
              </div>

              {/* Export Controls */}
              <div className="flex flex-wrap items-center gap-2 flex-1 justify-end">
                <input
                  type="text"
                  value={newAudioTitle}
                  onChange={(e) => setNewAudioTitle(e.target.value)}
                  placeholder={t("editor.newFilePlaceholder")}
                  className="h-8 px-3 rounded-lg bg-app-bg border border-app-border text-xs text-app-text focus:outline-none focus:border-app-accent w-48 sm:w-56"
                />

                <button
                  onClick={() => setActiveTab("all_sounds")}
                  className="h-8 px-3 rounded-lg bg-app-card hover:bg-app-hover border border-app-border text-xs font-medium text-app-muted hover:text-app-text transition-colors"
                >
                  {t("editor.back")}
                </button>

                <button
                  onClick={() => setShowReplaceConfirm(true)}
                  disabled={isExporting || clips.length === 0}
                  className="h-8 px-3 rounded-lg bg-app-card hover:bg-amber-500/15 border border-app-border hover:border-amber-500/40 text-xs font-semibold text-amber-300 flex items-center gap-1.5 transition-colors"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{t("editor.replaceOriginal")}</span>
                </button>

                <button
                  onClick={() => handleExport(false)}
                  disabled={isExporting || clips.length === 0}
                  className="h-8 px-4 rounded-lg bg-app-accent hover:brightness-110 disabled:opacity-40 text-black font-bold text-xs flex items-center gap-1.5 shadow-lime transition-all"
                >
                  <CopyPlus className="w-3.5 h-3.5" />
                  <span>
                    {isExporting ? t("editor.saving") : t("editor.saveAsNew")}
                  </span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      <ConfirmDialog
        open={showReplaceConfirm}
        title={t("editor.replaceTitle")}
        description={t("editor.replaceDesc", {
          title: payload?.title || "",
          duration: formatDuration(editedDurationMs),
        })}
        confirmLabel={t("editor.replaceOriginal")}
        variant="danger"
        onConfirm={() => handleExport(true)}
        onCancel={() => setShowReplaceConfirm(false)}
      />
    </div>
  );
};
