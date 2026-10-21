export function formatDuration(ms: number, showTenths = false): string {
  if (!Number.isFinite(ms) || ms < 0) return "0:00";
  const totalSeconds = ms / 1000;
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  const tenths = Math.floor((totalSeconds % 1) * 10);

  const secStr = secs < 10 ? `0${secs}` : `${secs}`;
  if (showTenths) {
    return `${mins}:${secStr}.${tenths}`;
  }
  return `${mins}:${secStr}`;
}

export function normalizeSearchText(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, i);
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatGainPercent(gain: number): string {
  return `${Math.round(gain * 100)}%`;
}

export function formatSpeedRatio(speed: number): string {
  return `${speed.toFixed(2)}x`;
}
