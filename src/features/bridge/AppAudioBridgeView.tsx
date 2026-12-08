import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Radio,
  RefreshCw,
  Search,
  Globe,
  Music,
  MessageSquare,
  Gamepad2,
  AppWindow,
  Volume2,
  ShieldAlert,
  Square,
  Mic,
  AlertTriangle,
  X,
} from "lucide-react";
import { useI18n } from "@/i18n";
import {
  apiGetAppAudioCaptureStatus,
  apiGetVbCableStatus,
  apiListRunningAudioApps,
  apiSetAppAudioCaptureVolume,
  apiStartAppAudioCapture,
  apiStopAppAudioCapture,
} from "@/services/soundpadApi";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import {
  AppSettings,
  RunningAppInfo,
  VbCableStatus,
} from "@/types/soundpad";

interface AppAudioBridgeViewProps {
  settings: AppSettings;
  outputDeviceName: string;
  isVbCableActive: boolean;
  onUpdateSettings: (next: AppSettings) => Promise<void>;
}

function isVoiceCallApp(exeName: string): boolean {
  const lower = exeName.toLowerCase();
  return (
    lower.includes("discord") ||
    lower.includes("teams") ||
    lower.includes("zoom") ||
    lower.includes("skype") ||
    lower.includes("ts3client") ||
    lower.includes("teamspeak")
  );
}

function getAppIcon(exeName: string) {
  const lower = exeName.toLowerCase();
  if (
    lower.includes("chrome") ||
    lower.includes("edge") ||
    lower.includes("firefox") ||
    lower.includes("brave") ||
    lower.includes("opera") ||
    lower.includes("vivaldi")
  ) {
    return Globe;
  }
  if (
    lower.includes("spotify") ||
    lower.includes("vlc") ||
    lower.includes("music") ||
    lower.includes("foobar") ||
    lower.includes("itunes")
  ) {
    return Music;
  }
  if (
    lower.includes("discord") ||
    lower.includes("whatsapp") ||
    lower.includes("telegram") ||
    lower.includes("teams") ||
    lower.includes("zoom")
  ) {
    return MessageSquare;
  }
  if (
    lower.includes("steam") ||
    lower.includes("epic") ||
    lower.includes("riot") ||
    lower.includes("game") ||
    lower.includes("valorant")
  ) {
    return Gamepad2;
  }
  return AppWindow;
}

export const AppAudioBridgeView: React.FC<AppAudioBridgeViewProps> = ({
  settings,
  outputDeviceName,
  isVbCableActive,
  onUpdateSettings,
}) => {
  const { t } = useI18n();
  const { appCaptureStatus, setAppCaptureStatus, pushNotification } =
    useSoundpadStore();

  const [apps, setApps] = useState<RunningAppInfo[]>([]);
  const [loadingApps, setLoadingApps] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [busyPid, setBusyPid] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [vbStatus, setVbStatus] = useState<VbCableStatus | null>(null);

  const loadRunningApps = useCallback(async () => {
    setLoadingApps(true);
    try {
      const [list, vb] = await Promise.all([
        apiListRunningAudioApps(),
        apiGetVbCableStatus(),
      ]);
      setApps(list);
      setVbStatus(vb);
    } catch (err) {
      pushNotification({
        type: "error",
        title: t("bridge.listError"),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLoadingApps(false);
      setHasLoadedOnce(true);
    }
  }, [pushNotification, t]);

  useEffect(() => {
    loadRunningApps();
    // Auto-refresh running app list every 5s only while window is visible
    const listTimer = window.setInterval(() => {
      if (document.hidden) return;
      apiListRunningAudioApps()
        .then(setApps)
        .catch(() => {});
    }, 5000);
    return () => window.clearInterval(listTimer);
  }, [loadRunningApps]);

  // Poll live VU meter & status while capturing (skipped when window is hidden/minimized)
  useEffect(() => {
    if (!appCaptureStatus.active) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      if (document.hidden) return;
      try {
        const next = await apiGetAppAudioCaptureStatus();
        if (!cancelled) {
          setAppCaptureStatus(next);
        }
      } catch {
        // ignore
      }
    }, 200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [appCaptureStatus.active, setAppCaptureStatus]);

  // CRITICAL SAFETY: Unmounting this tab ALWAYS immediately stops app-to-mic streaming
  useEffect(() => {
    return () => {
      if (useSoundpadStore.getState().appCaptureStatus.active) {
        apiStopAppAudioCapture()
          .then((stopped) => {
            useSoundpadStore.getState().setAppCaptureStatus(stopped);
          })
          .catch(() => {});
      }
    };
  }, []);

  const handleToggleApp = async (app: RunningAppInfo) => {
    const isCurrentlyThisApp =
      appCaptureStatus.active && appCaptureStatus.pid === app.pid;

    setBusyPid(app.pid);
    try {
      if (isCurrentlyThisApp) {
        const stopped = await apiStopAppAudioCapture();
        setAppCaptureStatus(stopped);
        pushNotification({
          type: "info",
          title: t("bridge.stoppedTitle"),
          message: t("bridge.stoppedMsg", { app: app.name }),
        });
      } else {
        // Auto-activate VB-CABLE if detected and not currently selected as primary output
        if (
          !isVbCableActive &&
          vbStatus?.detected &&
          vbStatus.cable_input_device
        ) {
          await onUpdateSettings({
            ...settings,
            output_device_name: vbStatus.cable_input_device.name,
          });
        }

        const started = await apiStartAppAudioCapture(app.pid, app.name);
        setAppCaptureStatus(started);
        pushNotification({
          type: "success",
          title: t("bridge.startedTitle", { app: app.name }),
          message: t("bridge.startedMsg"),
        });
      }
    } catch (err) {
      pushNotification({
        type: "error",
        title: t("bridge.captureError"),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyPid(null);
    }
  };

  const handleStopNow = async () => {
    try {
      const stopped = await apiStopAppAudioCapture();
      setAppCaptureStatus(stopped);
      pushNotification({
        type: "info",
        title: t("toast.appBridgeStopped"),
      });
    } catch {
      // ignore
    }
  };

  const handleVolumeChange = async (percent: number) => {
    const clampedPct = Math.max(0, Math.min(200, Math.round(percent)));
    const gain = clampedPct / 100;
    setAppCaptureStatus({ ...appCaptureStatus, volume: gain });
    try {
      const updated = await apiSetAppAudioCaptureVolume(gain);
      setAppCaptureStatus(updated);
    } catch {
      // ignore
    }
  };

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.exe_name.toLowerCase().includes(q) ||
        a.window_title.toLowerCase().includes(q)
    );
  }, [apps, search]);

  const volPercent = Math.max(
    0,
    Math.min(200, Math.round(appCaptureStatus.volume * 100))
  );
  const volTrackPct = `${(volPercent / 200) * 100}%`;
  const peakPercent = Math.min(
    100,
    Math.round(Math.pow(appCaptureStatus.peak_level, 0.65) * 100)
  );

  return (
    <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden bg-app-bg select-none">
      {/* Header */}
      <header className="px-6 pt-5 pb-4 border-b border-app-border shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div
              className={`relative w-10 h-10 rounded-xl border flex items-center justify-center transition-all ${
                appCaptureStatus.active
                  ? "bg-red-500/15 border-red-500/60 text-red-400 shadow-[0_0_20px_rgba(239,68,68,0.28)]"
                  : "bg-app-accent/12 border-app-accent/35 text-app-accent"
              }`}
            >
              <Radio className="w-5 h-5" />
              {appCaptureStatus.active && (
                <span className="absolute -top-1 -right-1 flex h-3 w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-red-500 border-2 border-app-bg" />
                </span>
              )}
            </div>

            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-[16px] font-black tracking-[0.06em] text-app-text uppercase">
                  {t("bridge.title")}
                </h1>
                {appCaptureStatus.active ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-red-500/15 border border-red-500/50 text-[10px] font-bold uppercase tracking-wider text-red-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                    {t("bridge.liveBadge", { app: appCaptureStatus.app_name || "" })}
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full bg-app-card border border-app-border text-[10px] font-semibold text-app-subtle uppercase tracking-wider">
                    {t("bridge.inactiveBadge")}
                  </span>
                )}
              </div>
              <p className="text-xs text-app-muted mt-0.5">
                {t("bridge.subtitle")}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={loadRunningApps}
            disabled={loadingApps}
            className="h-9 px-3.5 rounded-xl bg-app-card hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-2 transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-app-accent ${
                loadingApps ? "animate-spin" : ""
              }`}
            />
            <span>{t("bridge.refresh")}</span>
          </button>
        </div>

        {/* Auto-disable safety info + Output status */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="inline-flex items-center gap-2 text-app-subtle">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isVbCableActive
                  ? "bg-app-accent shadow-lime-sm"
                  : "bg-app-amber"
              }`}
            />
            <span>{t("bridge.activeOutput", { device: outputDeviceName })}</span>
          </div>

          <div className="inline-flex items-center gap-1.5 text-app-muted bg-app-card border border-app-border px-2.5 py-1 rounded-lg">
            <ShieldAlert className="w-3.5 h-3.5 text-app-accent shrink-0" />
            <span>{t("bridge.safetyNotice")}</span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
        {/* Informative notice when automatic duplicate-voice protection is active */}
        {vbStatus?.windows_listen_conflict && (
          <div className="px-4 py-3 rounded-2xl bg-app-accent/10 border border-app-accent/30 flex items-center gap-2.5 text-xs text-app-muted">
            <ShieldAlert className="w-4 h-4 text-app-accent shrink-0" />
            <span>
              {t("bridge.winListenProtected", {
                mic: vbStatus.windows_listen_mic_name || "Microfone",
              })}
            </span>
          </div>
        )}

        {/* Warning if VB-CABLE is not active */}
        {!isVbCableActive && (
          <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/35 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3 flex-1 min-w-[240px]">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs">
                <div className="font-bold text-amber-200">
                  {t("bridge.vbWarningTitle")}
                </div>
                <p className="text-amber-200/80 mt-0.5 leading-relaxed">
                  {t("bridge.vbWarningDesc")}
                </p>
              </div>
            </div>
            {vbStatus?.detected && vbStatus.cable_input_device && (
              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    output_device_name: vbStatus.cable_input_device!.name,
                  })
                }
                className="h-9 px-4 rounded-xl bg-app-accent-bright text-[#090c05] font-extrabold text-xs shadow-lime shrink-0"
              >
                {t("bridge.activateVbNow")}
              </button>
            )}
          </div>
        )}

        {/* Active Live Broadcast Banner & Controls */}
        {appCaptureStatus.active && (
          <div className="p-5 rounded-2xl bg-app-card border border-red-500/50 shadow-[0_0_28px_rgba(239,68,68,0.12)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="relative w-10 h-10 rounded-full bg-red-500/15 border border-red-500/50 flex items-center justify-center text-red-400">
                  <Mic className="w-5 h-5" />
                  <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
                </div>
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-red-400">
                    {t("bridge.liveBannerLabel")}
                  </div>
                  <div className="text-sm font-bold text-app-text">
                    {appCaptureStatus.app_name}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleStopNow}
                className="h-9 px-4 rounded-xl bg-red-500 hover:bg-red-400 text-white font-bold text-xs flex items-center gap-2 shadow-lg shadow-red-500/20"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>{t("bridge.stopNow")}</span>
              </button>
            </div>

            {/* Live Signal Level Meter + Symmetric Volume Slider */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-app-border">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-app-muted font-medium">
                    {t("bridge.capturedSignal")}
                  </span>
                  <span className="font-mono text-app-accent tabular-nums">
                    {peakPercent > 2
                      ? t("bridge.signalActive")
                      : t("bridge.signalSilent")}
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-app-inset border border-app-border overflow-hidden p-0.5">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-app-accent via-app-accent-bright to-red-400 transition-all duration-75"
                    style={{ width: `${Math.max(2, peakPercent)}%` }}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-app-muted font-medium inline-flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 text-app-accent" />
                    {t("bridge.appVolume")}
                  </span>
                  <span className="font-mono font-semibold text-app-text tabular-nums">
                    {volPercent}%
                  </span>
                </div>
                <div className="relative flex items-center">
                  <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[2px] h-2 rounded-full bg-white/15" />
                  <input
                    type="range"
                    min={0}
                    max={200}
                    step={1}
                    value={volPercent}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    style={{ "--slider-pct": volTrackPct } as React.CSSProperties}
                    className="soundpad-slider relative z-10 w-full"
                    aria-label={t("bridge.appVolume")}
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Search & Count Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-app-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("bridge.searchPlaceholder")}
              className="w-full h-9 pl-9 pr-8 rounded-xl bg-app-inset border border-app-border focus:border-app-accent/60 text-xs text-app-text placeholder:text-app-subtle focus:outline-none transition-colors"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-app-subtle hover:text-app-text"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <span className="text-xs text-app-subtle font-mono tabular-nums">
            {!hasLoadedOnce
              ? t("bridge.detecting")
              : `${filteredApps.length} ${
                  filteredApps.length === 1
                    ? t("bridge.appSingular")
                    : t("bridge.appPlural")
                }`}
          </span>
        </div>

        {/* Running Applications Grid / Smooth Initial Skeleton Loading */}
        {!hasLoadedOnce ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="p-4 rounded-2xl bg-app-card border border-app-border flex flex-col justify-between gap-4 animate-pulse"
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-app-hover shrink-0" />
                  <div className="flex-1 space-y-2 pt-0.5">
                    <div className="h-3.5 w-2/3 rounded-md bg-app-hover" />
                    <div className="h-2.5 w-5/6 rounded-md bg-app-inset" />
                    <div className="h-2 w-1/2 rounded-md bg-app-inset" />
                  </div>
                </div>
                <div className="h-9 w-full rounded-xl bg-app-inset border border-app-border" />
              </div>
            ))}
          </div>
        ) : filteredApps.length === 0 ? (
          <div className="p-10 rounded-2xl bg-app-card border border-app-border text-center flex flex-col items-center">
            <AppWindow className="w-9 h-9 text-app-subtle mb-3" />
            <p className="text-sm font-bold text-app-text">
              {t("bridge.emptyTitle")}
            </p>
            <p className="text-xs text-app-muted mt-1">
              {t("bridge.emptyDesc")}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {filteredApps.map((app) => {
              const Icon = getAppIcon(app.exe_name);
              const isVoiceApp = isVoiceCallApp(app.exe_name);
              const isLive =
                appCaptureStatus.active && appCaptureStatus.pid === app.pid;
              const isBusy = busyPid === app.pid;

              return (
                <div
                  key={`${app.exe_name}-${app.pid}`}
                  className={`p-4 rounded-2xl border transition-all flex flex-col justify-between gap-3.5 ${
                    isLive
                      ? "bg-app-card border-red-500/60 shadow-[0_0_22px_rgba(239,68,68,0.14)]"
                      : "bg-app-card border-app-border hover:border-app-border-strong hover:bg-app-hover/35"
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`relative w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                        isLive
                          ? "bg-red-500/15 border-red-500/50 text-red-400"
                          : app.has_active_audio
                            ? "bg-app-accent/12 border-app-accent/35 text-app-accent"
                            : "bg-app-inset border-app-border text-app-muted"
                      }`}
                    >
                      <Icon className="w-5 h-5" />
                      {isLive && (
                        <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse border-2 border-app-card" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-[13px] font-bold text-app-text truncate">
                          {app.name}
                        </h3>
                        {isVoiceApp && (
                          <span
                            title={t("bridge.voiceAppWarningHint")}
                            className="px-1.5 py-[1px] rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[9px] font-bold uppercase tracking-wider shrink-0"
                          >
                            {t("bridge.voiceAppWarningTag")}
                          </span>
                        )}
                        {app.has_active_audio && !isLive && (
                          <span className="px-1.5 py-[1px] rounded-md bg-app-accent/15 text-app-accent text-[9px] font-bold uppercase tracking-wider shrink-0">
                            {t("bridge.activeAudioTag")}
                          </span>
                        )}
                      </div>
                      <p
                        title={app.window_title}
                        className="text-[11px] text-app-muted truncate mt-0.5"
                      >
                        {app.window_title}
                      </p>
                      <span className="text-[10px] font-mono text-app-subtle block mt-1">
                        {app.exe_name} • PID {app.pid}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleToggleApp(app)}
                    className={`w-full h-9 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all ${
                      isLive
                        ? "bg-red-500 hover:bg-red-400 text-white shadow-lg shadow-red-500/20"
                        : "bg-app-inset hover:bg-app-accent-bright hover:text-[#090c05] border border-app-border hover:border-app-accent-bright text-app-text"
                    }`}
                  >
                    {isLive ? (
                      <>
                        <Square className="w-3 h-3 fill-current" />
                        <span>{t("bridge.stopLiveBtn")}</span>
                      </>
                    ) : (
                      <>
                        <Radio className="w-3.5 h-3.5" />
                        <span>
                          {isBusy
                            ? t("bridge.connectingBtn")
                            : t("bridge.sendToMicBtn")}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
