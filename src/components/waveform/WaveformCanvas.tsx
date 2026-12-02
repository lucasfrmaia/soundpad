import React, { useEffect, useRef, useState } from "react";
import { TimelineClip } from "@/types/soundpad";
import { formatDuration } from "@/utils/format";

interface WaveformCanvasProps {
  sampleRate: number;
  sourceTotalFrames: number;
  peaksHigh: number[];
  clips: TimelineClip[];
  selectedClipId: string | null;
  playheadFrame: number;
  isPlaying?: boolean;
  zoomLevel: number; // 1.0 to 8.0
  scrollOffsetPx: number;
  onSeekFrame: (frame: number) => void;
  onSelectClip: (clipId: string | null) => void;
  onMoveClip: (clipId: string, newTimelineStartFrame: number) => void;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  sampleRate,
  sourceTotalFrames,
  peaksHigh,
  clips,
  selectedClipId,
  playheadFrame,
  isPlaying = false,
  zoomLevel,
  onSeekFrame,
  onSelectClip,
  onMoveClip,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [draggingClip, setDraggingClip] = useState<{
    clipId: string;
    startX: number;
    initialStartFrame: number;
  } | null>(null);

  // Compute total timeline span in frames (at least sourceTotalFrames + 15% breathing room)
  const maxClipEnd = clips.reduce(
    (acc, c) =>
      Math.max(acc, c.timeline_start_frame + (c.source_end_frame - c.source_start_frame)),
    0
  );
  const timelineTotalFrames = Math.max(
    sourceTotalFrames,
    Math.ceil(maxClipEnd * 1.12),
    sampleRate
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const baseWidth = Math.max(container.clientWidth, 720);
    const virtualWidth = Math.round(baseWidth * zoomLevel);
    const height = 340;

    canvas.width = virtualWidth * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${virtualWidth}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const rulerHeight = 32;
    const waveAreaTop = rulerHeight;
    const waveAreaHeight = height - rulerHeight;
    const centerY = waveAreaTop + waveAreaHeight / 2;

    // 1. Dark Obsidian Studio Background
    ctx.fillStyle = "#0e1012";
    ctx.fillRect(0, 0, virtualWidth, height);

    // 2. Subtle Grid Lines (Vertical & Horizontal)
    ctx.strokeStyle = "rgba(255, 255, 255, 0.03)";
    ctx.lineWidth = 1;

    const gridStepPx = 90;
    for (let x = 0; x < virtualWidth; x += gridStepPx) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, rulerHeight);
      ctx.lineTo(x + 0.5, height);
      ctx.stroke();
    }

    // Center zero amplitude horizontal line
    ctx.strokeStyle = "rgba(255, 255, 255, 0.065)";
    ctx.beginPath();
    ctx.moveTo(0, centerY + 0.5);
    ctx.lineTo(virtualWidth, centerY + 0.5);
    ctx.stroke();

    // 3. Top Time Ruler
    ctx.fillStyle = "#141719";
    ctx.fillRect(0, 0, virtualWidth, rulerHeight);
    ctx.strokeStyle = "#202428";
    ctx.beginPath();
    ctx.moveTo(0, rulerHeight - 0.5);
    ctx.lineTo(virtualWidth, rulerHeight - 0.5);
    ctx.stroke();

    const totalSec = timelineTotalFrames / sampleRate;
    const numMajorTicks = Math.max(6, Math.floor(virtualWidth / 110));
    const secStep = totalSec / numMajorTicks;

    ctx.fillStyle = "#8C96A6";
    ctx.font = "11px 'JetBrains Mono', monospace";
    for (let i = 0; i <= numMajorTicks; i++) {
      const tSec = i * secStep;
      const x = (tSec / totalSec) * virtualWidth;
      ctx.strokeStyle = "#333A48";
      ctx.beginPath();
      ctx.moveTo(x, rulerHeight - 8);
      ctx.lineTo(x, rulerHeight);
      ctx.stroke();

      const label = formatDuration(tSec * 1000, true);
      ctx.fillText(label, x + 5, 19);
    }

    const playheadX = (playheadFrame / timelineTotalFrames) * virtualWidth;

    // Auto-scroll horizontally when zoomed in during playback so playhead never runs off-screen
    if (isPlaying && zoomLevel > 1.01) {
      const viewLeft = container.scrollLeft;
      const viewWidth = container.clientWidth;
      if (playheadX > viewLeft + viewWidth * 0.85 || playheadX < viewLeft) {
        container.scrollLeft = Math.max(0, playheadX - viewWidth * 0.25);
      }
    }

    // Subtle played-region progress wash behind the waveform
    if (playheadX > 1) {
      ctx.fillStyle = isPlaying
        ? "rgba(163, 230, 53, 0.045)"
        : "rgba(163, 230, 53, 0.025)";
      ctx.fillRect(0, waveAreaTop, playheadX, waveAreaHeight);
    }

    // 4. Render Each Independent TimelineClip & Live Progress Amplitude Bars
    const barPitchPx = 7;
    const barWidth = 3.8;

    for (const clip of clips) {
      const clipFrames = Math.max(0, clip.source_end_frame - clip.source_start_frame);
      if (clipFrames <= 0) continue;

      const startX = (clip.timeline_start_frame / timelineTotalFrames) * virtualWidth;
      const endX =
        ((clip.timeline_start_frame + clipFrames) / timelineTotalFrames) *
        virtualWidth;
      const clipWidthPx = Math.max(4, endX - startX);
      const isSelected = clip.id === selectedClipId;

      // Clip Region Container Background & Border
      ctx.fillStyle = isSelected
        ? "rgba(163, 230, 53, 0.06)"
        : "rgba(255, 255, 255, 0.018)";
      ctx.fillRect(startX, waveAreaTop + 6, clipWidthPx, waveAreaHeight - 12);

      ctx.strokeStyle = isSelected
        ? "rgba(163, 230, 53, 0.8)"
        : "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = isSelected ? 1.5 : 1;
      ctx.strokeRect(
        startX + 0.5,
        waveAreaTop + 6.5,
        Math.max(1, clipWidthPx - 1),
        waveAreaHeight - 13
      );

      // Clip Header Pill Label
      ctx.fillStyle = isSelected ? "#A3E635" : "#8B929A";
      ctx.font = "bold 10px Inter, sans-serif";
      const labelText = clip.label.slice(0, 24);
      if (clipWidthPx > 48) {
        ctx.fillText(labelText, startX + 8, waveAreaTop + 20);
      }

      // Render Rounded Symmetrical Amplitude Bars inside Clip
      const numBars = Math.max(1, Math.floor((clipWidthPx - 8) / barPitchPx));
      const maxBarHalfHeight = waveAreaHeight * 0.41;

      for (let b = 0; b < numBars; b++) {
        const barCenterRatio = (b + 0.5) / numBars;
        const srcFrame =
          clip.source_start_frame + Math.floor(barCenterRatio * clipFrames);
        const srcRatio = Math.max(
          0,
          Math.min(0.9999, srcFrame / Math.max(1, sourceTotalFrames))
        );

        const peakIdx = Math.floor(srcRatio * peaksHigh.length);
        const rawAmp = (peaksHigh[peakIdx] ?? 0.05) * clip.gain;
        const clampedAmp = Math.min(1.0, Math.max(0.025, rawAmp));
        const halfH = Math.max(3, clampedAmp * maxBarHalfHeight);

        const barX = startX + 4 + b * barPitchPx;
        const barCenterX = barX + barWidth * 0.5;
        const barY = centerY - halfH;
        const barTotalH = halfH * 2;

        const isActiveBar = isPlaying && Math.abs(barCenterX - playheadX) <= barPitchPx * 1.1;
        const isPlayedBar = barCenterX <= playheadX;

        if (isActiveBar) {
          ctx.save();
          ctx.shadowColor = "rgba(180, 248, 43, 0.9)";
          ctx.shadowBlur = 12;
          ctx.fillStyle = "#E4FF7A";
          ctx.beginPath();
          ctx.roundRect(barX - 0.4, barY - 2, barWidth + 0.8, barTotalH + 4, 999);
          ctx.fill();
          ctx.restore();
          continue;
        }

        const grad = ctx.createLinearGradient(barX, barY, barX, barY + barTotalH);
        if (isPlayedBar) {
          // Already played: vibrant electric lime
          if (clampedAmp > 0.6) {
            grad.addColorStop(0, "#C7FF4D");
            grad.addColorStop(0.5, "#B4F82B");
            grad.addColorStop(1, "#C7FF4D");
          } else {
            grad.addColorStop(0, "#84CC16");
            grad.addColorStop(0.5, "#A3E635");
            grad.addColorStop(1, "#84CC16");
          }
        } else {
          // Upcoming (not yet played): clean muted sage/slate-lime for strong playback contrast
          if (clampedAmp > 0.6) {
            grad.addColorStop(0, "#4B6334");
            grad.addColorStop(0.5, "#5E7C41");
            grad.addColorStop(1, "#4B6334");
          } else {
            grad.addColorStop(0, "#2E3A28");
            grad.addColorStop(0.5, "#3E4E34");
            grad.addColorStop(1, "#2E3A28");
          }
        }

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(barX, barY, barWidth, barTotalH, 999);
        ctx.fill();
      }
    }

    // 5. Render High-Contrast Glowing Playhead Cursor
    ctx.save();
    if (isPlaying) {
      ctx.shadowColor = "rgba(180, 248, 43, 0.85)";
      ctx.shadowBlur = 12;
    }
    ctx.strokeStyle = isPlaying ? "#C7FF4D" : "#A3E635";
    ctx.lineWidth = isPlaying ? 2.4 : 2;
    ctx.beginPath();
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX, height);
    ctx.stroke();

    // Playhead Top Diamond Handle
    ctx.fillStyle = isPlaying ? "#C7FF4D" : "#A3E635";
    ctx.beginPath();
    ctx.moveTo(playheadX - 6, 0);
    ctx.lineTo(playheadX + 6, 0);
    ctx.lineTo(playheadX + 6, 10);
    ctx.lineTo(playheadX, 16);
    ctx.lineTo(playheadX - 6, 10);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Live floating time pill next to playhead when playing
    if (isPlaying) {
      const liveTimeLabel = formatDuration((playheadFrame / sampleRate) * 1000, true);
      ctx.font = "bold 10px 'JetBrains Mono', monospace";
      const pillW = 46;
      const pillH = 18;
      const pillX =
        playheadX + 10 + pillW < virtualWidth ? playheadX + 8 : playheadX - pillW - 8;
      const pillY = rulerHeight + 6;
      ctx.fillStyle = "#B4F82B";
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, 6);
      ctx.fill();
      ctx.fillStyle = "#090C05";
      ctx.fillText(liveTimeLabel, pillX + 6, pillY + 12.5);
    }
  }, [
    sampleRate,
    sourceTotalFrames,
    timelineTotalFrames,
    peaksHigh,
    clips,
    selectedClipId,
    playheadFrame,
    isPlaying,
    zoomLevel,
  ]);

  const clientXToFrame = (clientX: number): number => {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const rect = canvas.getBoundingClientRect();
    const relX = Math.max(0, Math.min(rect.width, clientX - rect.left));
    return Math.round((relX / Math.max(1, rect.width)) * timelineTotalFrames);
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const clickedFrame = clientXToFrame(e.clientX);
    const canvas = canvasRef.current;
    const rect = canvas?.getBoundingClientRect();
    const relY = rect ? e.clientY - rect.top : 0;

    // Clicking on top ruler or Shift-clicking always moves playhead immediately
    if (relY <= 36 || e.shiftKey) {
      onSeekFrame(clickedFrame);
      return;
    }

    // Check if user clicked inside an existing clip
    const hitClip = clips.find((c) => {
      const len = c.source_end_frame - c.source_start_frame;
      return (
        clickedFrame >= c.timeline_start_frame &&
        clickedFrame <= c.timeline_start_frame + len
      );
    });

    onSeekFrame(clickedFrame);

    if (hitClip) {
      onSelectClip(hitClip.id);
      setDraggingClip({
        clipId: hitClip.id,
        startX: e.clientX,
        initialStartFrame: hitClip.timeline_start_frame,
      });
    } else {
      onSelectClip(null);
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!draggingClip) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const deltaPx = e.clientX - draggingClip.startX;
    // Require > 5px drag before moving clip so simple clicks just position the playhead for 'S' split!
    if (Math.abs(deltaPx) < 5) return;

    const deltaFrames = Math.round(
      (deltaPx / Math.max(1, rect.width)) * timelineTotalFrames
    );
    const nextStart = Math.max(0, draggingClip.initialStartFrame + deltaFrames);
    onMoveClip(draggingClip.clipId, nextStart);
  };

  const handleMouseUp = () => {
    setDraggingClip(null);
  };

  return (
    <div
      ref={containerRef}
      className="w-full overflow-x-auto rounded-2xl border border-app-border bg-app-inset shadow-card select-none"
    >
      <canvas
        ref={canvasRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        className="block cursor-crosshair"
      />
    </div>
  );
};
