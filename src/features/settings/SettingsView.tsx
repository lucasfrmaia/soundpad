import React, { useCallback, useEffect, useState } from "react";
import {
  Sun,
  Moon,
  Monitor,
  FolderOpen,
  Radio,
  Headphones,
  Sliders,
  Keyboard,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Volume2,
  Gauge,
  Check,
  Mic,
  Languages,
  Zap,
  Activity,
  RotateCcw,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useI18n } from "@/i18n";
import {
  apiGetApoStatus,
  apiGetAudioDevices,
  apiGetInputAudioDevices,
  apiGetVbCableStatus,
  apiInstallCaptureApo,
  apiProbeCaptureApo,
  apiSelectOrChangeLibraryFolder,
  apiUninstallCaptureApo,
  isTauriRuntime,
} from "@/services/soundpadApi";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import {
  ApoMicEndpoint,
  ApoSystemStatus,
  AppSettings,
  AudioDeviceInfo,
  AudioRoutingMode,
  ClippingPolicy,
  ThemeMode,
  VbCableStatus,
} from "@/types/soundpad";

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onLibraryFolderChanged: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onLibraryFolderChanged,
}) => {
  const { t, locale, supportedLocales } = useI18n();
  const [devices, setDevices] = useState<AudioDeviceInfo[]>([]);
  const [inputDevices, setInputDevices] = useState<AudioDeviceInfo[]>([]);
  const [vbStatus, setVbStatus] = useState<VbCableStatus | null>(null);
  const [apoStatus, setApoStatus] = useState<ApoSystemStatus | null>(null);
  const [busyApoGuid, setBusyApoGuid] = useState<string | null>(null);
  const [probingEndpointId, setProbingEndpointId] = useState<string | null>(
    null
  );
  const [loadingDevices, setLoadingDevices] = useState(true);
  const [hasLoadedDevicesOnce, setHasLoadedDevicesOnce] = useState(false);
  const [folderInput, setFolderInput] = useState(settings.library_path || "");
  const [pendingFolderMigration, setPendingFolderMigration] = useState<
    string | null
  >(null);
  const [isRecordingHotkey, setIsRecordingHotkey] = useState(false);

  const pushNotification = useSoundpadStore((s) => s.pushNotification);

  const refreshDevices = useCallback(async () => {
    setLoadingDevices(true);
    try {
      const [devList, inList, vb, apo] = await Promise.all([
        apiGetAudioDevices(),
        apiGetInputAudioDevices(),
        apiGetVbCableStatus(),
        apiGetApoStatus(),
      ]);
      setDevices(devList);
      setInputDevices(inList.filter((d) => !d.is_vb_cable));
      setVbStatus(vb);
      setApoStatus(apo);
    } catch {
      // ignore
    } finally {
      setLoadingDevices(false);
      setHasLoadedDevicesOnce(true);
    }
  }, []);

  const handleInstallApo = async (ep: ApoMicEndpoint) => {
    setBusyApoGuid(ep.endpoint_guid);
    try {
      const nextStatus = await apiInstallCaptureApo(ep.endpoint_guid);
      setApoStatus(nextStatus);
      onUpdateSettings({
        ...settings,
        routing_mode: "capture_apo",
        apo_mic_endpoint_guid: ep.endpoint_guid,
      });
      pushNotification({
        type: "success",
        title: t("settings.apoInstallSuccessTitle"),
        message: t("settings.apoInstallSuccessMsg"),
      });
      await refreshDevices();
    } catch (err) {
      pushNotification({
        type: "error",
        title: t("settings.apoInstallError"),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyApoGuid(null);
    }
  };

  const handleUninstallApo = async (ep: ApoMicEndpoint) => {
    setBusyApoGuid(ep.endpoint_guid);
    try {
      const nextStatus = await apiUninstallCaptureApo(ep.endpoint_guid);
      setApoStatus(nextStatus);
      const anyInstalled = nextStatus.endpoints.some((e) => e.apo_installed);
      if (!anyInstalled) {
        onUpdateSettings({
          ...settings,
          routing_mode: "vb_cable",
          apo_mic_endpoint_guid: null,
        });
      }
      pushNotification({
        type: "info",
        title: t("settings.apoUninstallSuccessTitle"),
        message: ep.name,
      });
      await refreshDevices();
    } catch (err) {
      pushNotification({
        type: "error",
        title: t("settings.apoUninstallError"),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyApoGuid(null);
    }
  };

  const handleProbeApo = async (ep: ApoMicEndpoint) => {
    setProbingEndpointId(ep.endpoint_id);
    try {
      const res = await apiProbeCaptureApo(ep.endpoint_id);
      if (apoStatus) {
        setApoStatus({ ...apoStatus, runtime: res.runtime });
      }
      if (res.verified) {
        pushNotification({
          type: "success",
          title: t("settings.apoProbeVerifiedTitle"),
          message: t("settings.apoProbeVerifiedMsg", {
            sr: res.runtime.apo_sample_rate,
            ch: res.runtime.apo_channels,
          }),
        });
      } else {
        pushNotification({
          type: "warning",
          title: t("settings.apoProbeFailedTitle"),
          message: t("settings.apoProbeFailedMsg"),
        });
      }
    } catch (err) {
      pushNotification({
        type: "error",
        title: t("settings.apoProbeError"),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setProbingEndpointId(null);
    }
  };

  const routingMode: AudioRoutingMode = settings.routing_mode || "vb_cable";

  useEffect(() => {
    refreshDevices();
  }, [refreshDevices]);

  useEffect(() => {
    setFolderInput(settings.library_path || "");
  }, [settings.library_path]);

  useEffect(() => {
    if (!isRecordingHotkey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;

      const mods: string[] = [];
      if (e.ctrlKey) mods.push("Ctrl");
      if (e.altKey) mods.push("Alt");
      if (e.shiftKey) mods.push("Shift");
      const keyName = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      const combo = [...mods, keyName].join("+");

      onUpdateSettings({ ...settings, stop_all_hotkey: combo });
      setIsRecordingHotkey(false);
      pushNotification({
        type: "success",
        title: t("settings.hotkeySaved"),
        message: combo,
      });
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isRecordingHotkey, settings, onUpdateSettings, pushNotification, t]);

  const handleBrowseFolder = async () => {
    if (isTauriRuntime()) {
      const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: t("settings.pickLibraryTitle"),
      });
      if (typeof selected === "string" && selected.trim()) {
        setFolderInput(selected);
        setPendingFolderMigration(selected);
      }
    } else if (
      folderInput.trim() &&
      folderInput.trim() !== settings.library_path
    ) {
      setPendingFolderMigration(folderInput.trim());
    }
  };

  const applyFolderChange = async (migrateExisting: boolean) => {
    if (!pendingFolderMigration) return;
    try {
      await apiSelectOrChangeLibraryFolder(
        pendingFolderMigration,
        migrateExisting
      );
      onUpdateSettings({ ...settings, library_path: pendingFolderMigration });
      onLibraryFolderChanged();
      pushNotification({
        type: "success",
        title: migrateExisting
          ? t("settings.folderMigrated")
          : t("settings.folderActivated"),
        message: pendingFolderMigration,
      });
    } catch (err) {
      pushNotification({
        type: "error",
        title: t("settings.folderError"),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPendingFolderMigration(null);
    }
  };

  const masterVolPct = Math.round(Math.min(2, settings.master_volume) * 100);
  const micVolPct = Math.round(
    Math.min(2, settings.mic_volume ?? 1.0) * 100
  );
  const monitorVolPct = Math.round(
    Math.min(2, settings.monitor_volume ?? 1.0) * 100
  );

  return (
    <div className="flex-1 h-full overflow-y-auto px-6 py-6 bg-app-bg select-none">
      <div className="max-w-4xl mx-auto space-y-5 pb-10">
        <div className="flex items-center justify-between pb-3 border-b border-app-border">
          <div>
            <h1 className="text-base font-extrabold text-app-text tracking-tight uppercase">
              {t("settings.title")}
            </h1>
            <p className="text-xs text-app-muted">{t("settings.subtitle")}</p>
          </div>
          <button
            type="button"
            onClick={refreshDevices}
            disabled={loadingDevices}
            className="h-8 px-3 rounded-lg bg-app-card hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-app-accent ${
                loadingDevices ? "animate-spin" : ""
              }`}
            />
            <span>{t("settings.refreshDevices")}</span>
          </button>
        </div>

        {/* 1. Output Routing & VB-CABLE */}
        <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-app-text">
              <Radio className="w-4 h-4 text-app-accent" />
              <span>{t("settings.routingSection")}</span>
            </div>
            {!hasLoadedDevicesOnce && (
              <span className="text-[11px] font-mono text-app-subtle">
                {t("settings.loadingDevices")}
              </span>
            )}
          </div>

          {/* Routing Mode Selector: Capture APO (Plug & Play) vs VB-CABLE */}
          <div className="space-y-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-app-subtle block">
              {t("settings.routingModeLabel")}
            </span>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    routing_mode: "capture_apo",
                  })
                }
                className={`p-3.5 rounded-xl border text-left transition-all flex items-start justify-between gap-2.5 ${
                  routingMode === "capture_apo"
                    ? "bg-app-accent/10 border-app-accent shadow-[0_0_18px_rgba(163,230,53,0.08)]"
                    : "bg-app-inset border-app-border hover:border-app-border-strong"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Zap className="w-3.5 h-3.5 text-app-accent shrink-0" />
                    <span className="text-xs font-extrabold text-app-text">
                      {t("settings.modeApoTitle")}
                    </span>
                    <span className="px-1.5 py-[1px] rounded bg-app-accent/20 text-app-accent text-[9px] font-bold uppercase tracking-wider">
                      {t("settings.modeApoBadge")}
                    </span>
                  </div>
                  <p className="text-[11px] text-app-muted mt-1 leading-relaxed">
                    {t("settings.modeApoDesc")}
                  </p>
                </div>
                {routingMode === "capture_apo" && (
                  <div className="w-5 h-5 rounded-full bg-app-accent text-black flex items-center justify-center shrink-0 mt-0.5">
                    <Check className="w-3 h-3 stroke-[3]" />
                  </div>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    routing_mode: "vb_cable",
                  })
                }
                className={`p-3.5 rounded-xl border text-left transition-all flex items-start justify-between gap-2.5 ${
                  routingMode === "vb_cable"
                    ? "bg-app-card border-app-accent"
                    : "bg-app-inset border-app-border hover:border-app-border-strong"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Radio className="w-3.5 h-3.5 text-app-accent shrink-0" />
                    <span className="text-xs font-extrabold text-app-text">
                      {t("settings.modeVbTitle")}
                    </span>
                  </div>
                  <p className="text-[11px] text-app-muted mt-1 leading-relaxed">
                    {t("settings.modeVbDesc")}
                  </p>
                </div>
                {routingMode === "vb_cable" && (
                  <div className="w-5 h-5 rounded-full bg-app-accent text-black flex items-center justify-center shrink-0 mt-0.5">
                    <Check className="w-3 h-3 stroke-[3]" />
                  </div>
                )}
              </button>
            </div>
          </div>

          {/* CAPTURE APO PLUG & PLAY PANEL */}
          {routingMode === "capture_apo" && (
            <div className="space-y-3 pt-1">
              <div className="p-3.5 rounded-xl bg-app-inset border border-app-border text-xs text-app-muted leading-relaxed">
                {t("settings.apoHowItWorks")}
              </div>

              {apoStatus && !apoStatus.dll_bundled && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>{t("settings.apoDllMissing")}</span>
                </div>
              )}

              {apoStatus &&
                apoStatus.endpoints.some((e) => e.apo_installed) && (
                  <div
                    className={`p-3 rounded-xl border text-xs flex items-center gap-2.5 ${
                      apoStatus.runtime.bus_connected &&
                      apoStatus.runtime.apo_active_instances > 0
                        ? "bg-app-accent/10 border-app-accent/40 text-app-text"
                        : "bg-app-card border-app-border text-app-muted"
                    }`}
                  >
                    <Activity
                      className={`w-4 h-4 shrink-0 ${
                        apoStatus.runtime.bus_connected &&
                        apoStatus.runtime.apo_active_instances > 0
                          ? "text-app-accent"
                          : "text-app-subtle"
                      }`}
                    />
                    <span>
                      {apoStatus.runtime.bus_connected &&
                      apoStatus.runtime.apo_active_instances > 0
                        ? t("settings.apoLiveStatusConnected", {
                            sr: apoStatus.runtime.apo_sample_rate,
                            ch: apoStatus.runtime.apo_channels,
                            instances: apoStatus.runtime.apo_active_instances,
                          })
                        : t("settings.apoLiveStatusStandby")}
                    </span>
                  </div>
                )}

              {!hasLoadedDevicesOnce ? (
                <div className="space-y-2">
                  {Array.from({ length: 2 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 rounded-xl bg-app-inset border border-app-border animate-pulse space-y-2"
                    >
                      <div className="h-3.5 w-1/2 rounded-md bg-app-hover" />
                      <div className="h-8 w-44 rounded-lg bg-app-card" />
                    </div>
                  ))}
                </div>
              ) : !apoStatus || apoStatus.endpoints.length === 0 ? (
                <div className="p-4 rounded-xl bg-app-inset border border-app-border text-xs text-app-muted">
                  {t("settings.apoNoMics")}
                </div>
              ) : (
                <div className="space-y-2">
                  {apoStatus.endpoints.map((ep) => {
                    const isBusy = busyApoGuid === ep.endpoint_guid;
                    const isProbing = probingEndpointId === ep.endpoint_id;
                    return (
                      <div
                        key={ep.endpoint_guid}
                        className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 transition-all ${
                          ep.apo_installed
                            ? "bg-app-card border-app-accent/60"
                            : "bg-app-inset border-app-border"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Mic className="w-3.5 h-3.5 text-app-accent shrink-0" />
                            <span className="text-xs font-bold text-app-text truncate">
                              {ep.name}
                            </span>
                            {ep.is_default && (
                              <span className="px-1.5 py-[1px] rounded bg-app-hover border border-app-border text-[9px] font-semibold text-app-muted uppercase">
                                {t("settings.apoDefaultBadge")}
                              </span>
                            )}
                            {ep.apo_installed && (
                              <span className="px-1.5 py-[1px] rounded bg-app-accent/18 border border-app-accent/45 text-[9px] font-bold text-app-accent uppercase">
                                {t("settings.apoInstalledBadge")}
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] font-mono text-app-subtle block mt-0.5 truncate">
                            {ep.endpoint_guid}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {ep.apo_installed ? (
                            <>
                              <button
                                type="button"
                                disabled={isBusy || isProbing}
                                onClick={() => handleProbeApo(ep)}
                                className="h-8 px-3 rounded-lg bg-app-accent-bright hover:brightness-105 text-[#090c05] font-extrabold text-xs flex items-center gap-1.5 shadow-lime disabled:opacity-50"
                              >
                                <Activity className="w-3.5 h-3.5" />
                                <span>
                                  {isProbing
                                    ? t("settings.apoTestingBtn")
                                    : t("settings.apoTestBtn")}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy || isProbing}
                                onClick={() => handleUninstallApo(ep)}
                                className="h-8 px-3 rounded-lg bg-app-inset hover:bg-red-500/15 border border-app-border hover:border-red-500/40 text-xs font-semibold text-app-muted hover:text-red-300 flex items-center gap-1.5 disabled:opacity-50 transition-colors"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>
                                  {isBusy
                                    ? t("settings.apoUninstallingBtn")
                                    : t("settings.apoUninstallBtn")}
                                </span>
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy || !apoStatus.dll_bundled}
                              onClick={() => handleInstallApo(ep)}
                              className="h-8 px-3.5 rounded-lg bg-app-accent-bright hover:brightness-105 text-[#090c05] font-extrabold text-xs flex items-center gap-1.5 shadow-lime disabled:opacity-45"
                            >
                              <Zap className="w-3.5 h-3.5" />
                              <span>
                                {isBusy
                                  ? t("settings.apoInstallingBtn")
                                  : t("settings.apoInstallBtn")}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* VB-CABLE CLASSIC PANEL */}
          {routingMode === "vb_cable" && (!hasLoadedDevicesOnce ? (
            <div className="p-3.5 rounded-xl bg-app-inset border border-app-border animate-pulse space-y-2">
              <div className="h-3.5 w-48 rounded-md bg-app-hover" />
              <div className="h-2.5 w-5/6 rounded-md bg-app-card" />
            </div>
          ) : (
            vbStatus && (
              <div
                className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs ${
                  vbStatus.detected
                    ? "bg-app-accent/10 border-app-accent/35 text-app-text"
                    : "bg-amber-500/10 border-amber-500/35 text-amber-200"
                }`}
              >
                <div className="flex items-start gap-3 flex-1 min-w-[240px]">
                  {vbStatus.detected ? (
                    <CheckCircle2 className="w-4 h-4 text-app-accent shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-bold">
                      {vbStatus.detected
                        ? t("settings.vbDetected")
                        : t("settings.vbNotFound")}
                    </div>
                    <p className="text-app-muted mt-0.5 leading-relaxed">
                      {vbStatus.diagnostic_message}
                    </p>
                  </div>
                </div>
                {vbStatus.detected &&
                  vbStatus.cable_input_device &&
                  settings.output_device_name !==
                    vbStatus.cable_input_device.name && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          ...settings,
                          output_device_name:
                            vbStatus.cable_input_device!.name,
                        })
                      }
                      className="h-8 px-3.5 rounded-lg bg-app-accent-bright text-[#090c05] font-extrabold text-xs shrink-0 shadow-lime"
                    >
                      {t("settings.activateVbNow")}
                    </button>
                  )}
              </div>
            )
          ))}

          {/* Output Hardware Endpoint Cards (VB-CABLE mode only) */}
          {routingMode === "vb_cable" && (
          <div className="space-y-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-app-subtle block">
              {t("settings.primaryOutputLabel")}
            </span>

            {!hasLoadedDevicesOnce ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl bg-app-inset border border-app-border animate-pulse space-y-2"
                  >
                    <div className="h-3.5 w-3/4 rounded-md bg-app-hover" />
                    <div className="h-2.5 w-1/3 rounded-md bg-app-card" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {devices.map((d) => {
                  const selected =
                    settings.output_device_name === d.name ||
                    (!settings.output_device_name && d.is_vb_cable);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          ...settings,
                          output_device_name: d.name,
                        })
                      }
                      className={`p-3 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                        selected
                          ? "bg-app-card border-app-accent"
                          : "bg-app-inset border-app-border hover:border-app-border-strong"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {d.is_vb_cable && (
                            <span className="px-1.5 py-[1px] rounded bg-app-accent/15 text-app-accent text-[9px] font-mono font-bold">
                              VB-CABLE
                            </span>
                          )}
                          <span className="text-xs font-bold text-app-text truncate">
                            {d.name}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-app-subtle block mt-0.5">
                          {d.sample_rate} Hz • {d.channels}{" "}
                          {t("settings.channels")}
                        </span>
                      </div>
                      {selected && (
                        <div className="w-5 h-5 rounded-full bg-app-accent text-black flex items-center justify-center shrink-0">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          )}

          <div className="pt-3 border-t border-app-border">
            <div className="flex items-center justify-between gap-4 mb-2">
              <label
                htmlFor="master-volume"
                className="text-xs font-semibold text-app-text flex items-center gap-2"
              >
                <Volume2 className="w-4 h-4 text-app-accent" />
                {t("settings.masterVolume")}
              </label>
              <span className="text-xs font-mono font-semibold text-app-accent tabular-nums">
                {masterVolPct}%
              </span>
            </div>
            <div className="relative flex items-center">
              <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[2px] h-2 rounded-full bg-white/15" />
              <input
                id="master-volume"
                className="soundpad-slider relative z-10"
                style={
                  {
                    "--slider-pct": `${(masterVolPct / 200) * 100}%`,
                  } as React.CSSProperties
                }
                type="range"
                min={0}
                max={200}
                step={1}
                value={masterVolPct}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    master_volume: Number(e.target.value) / 100,
                  })
                }
                aria-valuetext={masterVolPct + "%"}
              />
            </div>
            <div className="flex justify-between text-[10px] font-mono text-app-subtle mt-1">
              <span>0%</span>
              <span>100%</span>
              <span>200%</span>
            </div>
          </div>

          {/* Physical Microphone Passthrough into VB-CABLE (only needed in VB-CABLE mode) */}
          {routingMode === "vb_cable" && (
          <div className="pt-3 border-t border-app-border space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Mic className="w-4 h-4 text-app-accent" />
                <div>
                  <div className="text-xs font-bold text-app-text">
                    {t("settings.micBridgeTitle")}
                  </div>
                  <div className="text-[11px] text-app-muted">
                    {t("settings.micBridgeDesc")}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    enable_mic_passthrough: !(
                      settings.enable_mic_passthrough ?? true
                    ),
                  })
                }
                className={`h-8 px-3.5 rounded-lg text-xs font-bold border transition-all ${
                  settings.enable_mic_passthrough ?? true
                    ? "bg-app-accent text-black border-app-accent shadow-lime"
                    : "bg-app-card text-app-muted border-app-border"
                }`}
              >
                {settings.enable_mic_passthrough ?? true
                  ? t("settings.micActive")
                  : t("settings.disabled")}
              </button>
            </div>

            {(settings.enable_mic_passthrough ?? true) &&
              vbStatus?.windows_listen_conflict && (
                <div className="p-3 rounded-xl bg-app-accent/10 border border-app-accent/35 flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-app-accent shrink-0 mt-0.5" />
                  <div className="text-[11px] leading-relaxed">
                    <div className="font-bold text-app-accent">
                      {t("settings.winListenGuardTitle")}
                    </div>
                    <p className="text-app-muted mt-0.5">
                      {t("settings.winListenGuardDesc", {
                        mic: vbStatus.windows_listen_mic_name || "Microfone",
                      })}
                    </p>
                  </div>
                </div>
              )}

            {(settings.enable_mic_passthrough ?? true) && (
              <div className="space-y-3 pl-1">
                {!hasLoadedDevicesOnce ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {Array.from({ length: 2 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="p-2.5 rounded-xl bg-app-inset border border-app-border animate-pulse space-y-2"
                      >
                        <div className="h-3.5 w-2/3 rounded-md bg-app-hover" />
                        <div className="h-2.5 w-1/3 rounded-md bg-app-card" />
                      </div>
                    ))}
                  </div>
                ) : (
                  inputDevices.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {inputDevices.map((mic) => {
                        const selected =
                          settings.input_mic_device_name === mic.name ||
                          (!settings.input_mic_device_name && mic.is_default);
                        return (
                          <button
                            key={mic.id}
                            type="button"
                            onClick={() =>
                              onUpdateSettings({
                                ...settings,
                                input_mic_device_name: mic.name,
                              })
                            }
                            className={`p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                              selected
                                ? "bg-app-card border-app-accent"
                                : "bg-app-inset border-app-border hover:border-app-border-strong"
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-app-text truncate">
                                {mic.name}
                              </div>
                              <span className="text-[10px] font-mono text-app-subtle block mt-0.5">
                                {mic.sample_rate} Hz • {mic.channels} ch
                              </span>
                            </div>
                            {selected && (
                              <div className="w-5 h-5 rounded-full bg-app-accent text-black flex items-center justify-center shrink-0">
                                <Check className="w-3 h-3 stroke-[3]" />
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )
                )}

                <div>
                  <div className="flex items-center justify-between gap-4 mb-1">
                    <span className="text-[11px] font-semibold text-app-muted">
                      {t("settings.micVolume")}
                    </span>
                    <span className="text-xs font-mono font-semibold text-app-accent tabular-nums">
                      {micVolPct}%
                    </span>
                  </div>
                  <div className="relative flex items-center">
                    <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[2px] h-2 rounded-full bg-white/15" />
                    <input
                      className="soundpad-slider relative z-10"
                      style={
                        {
                          "--slider-pct": `${(micVolPct / 200) * 100}%`,
                        } as React.CSSProperties
                      }
                      type="range"
                      min={0}
                      max={200}
                      step={1}
                      value={micVolPct}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          mic_volume: Number(e.target.value) / 100,
                        })
                      }
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
          )}

          {/* Local Monitoring Switch & Endpoint */}
          <div className="pt-3 border-t border-app-border space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Headphones className="w-4 h-4 text-app-accent" />
                <div>
                  <div className="text-xs font-bold text-app-text">
                    {t("settings.monitorTitle")}
                  </div>
                  <div className="text-[11px] text-app-muted">
                    {t("settings.monitorDesc")}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    enable_local_monitoring: !settings.enable_local_monitoring,
                  })
                }
                className={`h-8 px-3.5 rounded-lg text-xs font-bold border transition-all ${
                  settings.enable_local_monitoring
                    ? "bg-app-accent text-black border-app-accent shadow-lime"
                    : "bg-app-card text-app-muted border-app-border"
                }`}
              >
                {settings.enable_local_monitoring
                  ? t("settings.monitorActive")
                  : t("settings.disabled")}
              </button>
            </div>

            {settings.enable_local_monitoring && (
              <div className="space-y-3 pl-1">
                {!hasLoadedDevicesOnce ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {Array.from({ length: 2 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="p-2.5 rounded-xl bg-app-inset border border-app-border animate-pulse space-y-2"
                      >
                        <div className="h-3.5 w-2/3 rounded-md bg-app-hover" />
                        <div className="h-2.5 w-1/3 rounded-md bg-app-card" />
                      </div>
                    ))}
                  </div>
                ) : (
                  devices.filter((d) => !d.is_vb_cable).length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {devices
                        .filter((d) => !d.is_vb_cable)
                        .map((d) => {
                          const selected =
                            settings.monitor_device_name === d.name ||
                            (!settings.monitor_device_name && d.is_default);
                          return (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() =>
                                onUpdateSettings({
                                  ...settings,
                                  monitor_device_name: d.name,
                                })
                              }
                              className={`p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                                selected
                                  ? "bg-app-card border-app-accent"
                                  : "bg-app-inset border-app-border hover:border-app-border-strong"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-app-text truncate">
                                  {d.name}
                                </div>
                                <span className="text-[10px] font-mono text-app-subtle block mt-0.5">
                                  {d.sample_rate} Hz • {d.channels}{" "}
                                  {t("settings.channels")}
                                </span>
                              </div>
                              {selected && (
                                <div className="w-5 h-5 rounded-full bg-app-accent text-black flex items-center justify-center shrink-0">
                                  <Check className="w-3 h-3 stroke-[3]" />
                                </div>
                              )}
                            </button>
                          );
                        })}
                    </div>
                  )
                )}

                <div>
                  <div className="flex items-center justify-between gap-4 mb-1">
                    <div>
                      <span className="text-[11px] font-semibold text-app-text block">
                        {t("settings.monitorVolume")}
                      </span>
                      <span className="text-[10px] text-app-subtle block">
                        {t("settings.monitorVolumeDesc")}
                      </span>
                    </div>
                    <span className="text-xs font-mono font-semibold text-app-accent tabular-nums shrink-0">
                      {monitorVolPct}%
                    </span>
                  </div>
                  <div className="relative flex items-center">
                    <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[2px] h-2 rounded-full bg-white/15" />
                    <input
                      className="soundpad-slider relative z-10"
                      style={
                        {
                          "--slider-pct": `${(monitorVolPct / 200) * 100}%`,
                        } as React.CSSProperties
                      }
                      type="range"
                      min={0}
                      max={200}
                      step={1}
                      value={monitorVolPct}
                      aria-label={t("settings.monitorVolume")}
                      aria-valuetext={`${monitorVolPct}%`}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          monitor_volume: Number(e.target.value) / 100,
                        })
                      }
                    />
                  </div>
                  <div className="flex justify-between text-[10px] font-mono text-app-subtle mt-1">
                    <span>0%</span>
                    <span>100%</span>
                    <span>200%</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 2. Multivoice Mixer & Anti-Clipping */}
        <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-app-text">
            <ShieldCheck className="w-4 h-4 text-app-accent" />
            <span>{t("settings.mixerSection")}</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-app-card border border-app-border flex items-center justify-between">
              <div>
                <div className="text-xs font-bold text-app-text">
                  {t("settings.concurrentTitle")}
                </div>
                <div className="text-[11px] text-app-muted">
                  {t("settings.concurrentDesc")}
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    allow_concurrent_playback:
                      !settings.allow_concurrent_playback,
                  })
                }
                className={`w-11 h-6 rounded-full p-0.5 transition-colors ${
                  settings.allow_concurrent_playback
                    ? "bg-app-accent"
                    : "bg-app-border-strong"
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-black transition-transform ${
                    settings.allow_concurrent_playback
                      ? "translate-x-5"
                      : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-app-card border border-app-border flex items-center justify-between">
              <div>
                <div className="text-xs font-bold text-app-text">
                  {t("settings.maxVoicesTitle")}
                </div>
                <div className="text-[11px] text-app-muted">
                  {t("settings.maxVoicesDesc")}
                </div>
              </div>
              <div className="inline-flex p-0.5 rounded-lg bg-app-inset border border-app-border">
                {[4, 8, 12, 16].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        ...settings,
                        max_concurrent_voices: n,
                      })
                    }
                    className={`px-2.5 py-1 rounded-md text-xs font-mono font-bold ${
                      settings.max_concurrent_voices === n
                        ? "bg-app-hover text-app-accent"
                        : "text-app-muted hover:text-app-text"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-app-subtle block mb-2">
              {t("settings.clippingLabel")}
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  {
                    id: "soft_limiter",
                    title: t("settings.clipping.softTitle"),
                    desc: t("settings.clipping.softDesc"),
                  },
                  {
                    id: "hard_clamp",
                    title: t("settings.clipping.hardTitle"),
                    desc: t("settings.clipping.hardDesc"),
                  },
                  {
                    id: "auto_normalize",
                    title: t("settings.clipping.autoTitle"),
                    desc: t("settings.clipping.autoDesc"),
                  },
                ] as { id: ClippingPolicy; title: string; desc: string }[]
              ).map((pol) => {
                const active = settings.clipping_policy === pol.id;
                return (
                  <button
                    key={pol.id}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        ...settings,
                        clipping_policy: pol.id,
                      })
                    }
                    className={`p-3 rounded-xl border text-left transition-all ${
                      active
                        ? "bg-app-card border-app-accent"
                        : "bg-app-inset border-app-border hover:border-app-border-strong"
                    }`}
                  >
                    <div className="text-xs font-bold text-app-text flex items-center justify-between">
                      <span>{pol.title}</span>
                      {active && (
                        <Check className="w-3.5 h-3.5 text-app-accent" />
                      )}
                    </div>
                    <p className="text-[11px] text-app-muted mt-0.5">
                      {pol.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* 3. Independent Persistence Policies */}
        <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-app-text">
            <Sliders className="w-4 h-4 text-app-accent" />
            <span>{t("settings.persistenceSection")}</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-4 rounded-xl bg-app-card border border-app-border space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-app-text">
                <Volume2 className="w-3.5 h-3.5 text-app-accent" />
                <span>{t("settings.individualVolume")}</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-app-inset border border-app-border">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      ...settings,
                      persist_individual_volume: true,
                    })
                  }
                  className={`py-1.5 px-2 rounded-md text-[11px] font-bold transition-all ${
                    settings.persist_individual_volume
                      ? "bg-app-hover text-app-accent shadow-sm"
                      : "text-app-muted hover:text-app-text"
                  }`}
                >
                  {t("settings.keepLast")}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      ...settings,
                      persist_individual_volume: false,
                    })
                  }
                  className={`py-1.5 px-2 rounded-md text-[11px] font-bold transition-all ${
                    !settings.persist_individual_volume
                      ? "bg-app-hover text-app-accent shadow-sm"
                      : "text-app-muted hover:text-app-text"
                  }`}
                >
                  {t("settings.reset100")}
                </button>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-app-card border border-app-border space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-app-text">
                <Gauge className="w-3.5 h-3.5 text-app-accent" />
                <span>{t("settings.individualSpeed")}</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-app-inset border border-app-border">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      ...settings,
                      persist_individual_speed: true,
                    })
                  }
                  className={`py-1.5 px-2 rounded-md text-[11px] font-bold transition-all ${
                    settings.persist_individual_speed
                      ? "bg-app-hover text-app-accent shadow-sm"
                      : "text-app-muted hover:text-app-text"
                  }`}
                >
                  {t("settings.keepLastFem")}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      ...settings,
                      persist_individual_speed: false,
                    })
                  }
                  className={`py-1.5 px-2 rounded-md text-[11px] font-bold transition-all ${
                    !settings.persist_individual_speed
                      ? "bg-app-hover text-app-accent shadow-sm"
                      : "text-app-muted hover:text-app-text"
                  }`}
                >
                  {t("settings.reset1x")}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Language, Appearance, Library Folder & Global Hotkey */}
        <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-4">
          {/* Language Selector (Extensible from SUPPORTED_LOCALES) */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Languages className="w-4 h-4 text-app-accent shrink-0" />
              <div>
                <div className="text-xs font-bold text-app-text">
                  {t("settings.languageTitle")}
                </div>
                <div className="text-[11px] text-app-muted">
                  {t("settings.languageDesc")}
                </div>
              </div>
            </div>
            <div className="inline-flex flex-wrap p-1 rounded-xl bg-app-inset border border-app-border gap-1">
              {supportedLocales.map((item) => {
                const active = locale === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ ...settings, language: item.code })
                    }
                    className={`h-7 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                      active
                        ? "bg-app-accent text-black shadow-sm"
                        : "text-app-muted hover:text-app-text"
                    }`}
                  >
                    <span
                      className={`text-[10px] font-mono px-1 rounded ${
                        active ? "bg-black/15" : "bg-app-hover"
                      }`}
                    >
                      {item.shortLabel}
                    </span>
                    <span>{item.nativeName}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Theme Selector */}
          <div className="pt-3 border-t border-app-border flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-app-text">
                {t("settings.themeTitle")}
              </div>
              <div className="text-[11px] text-app-muted">
                {t("settings.themeDesc")}
              </div>
            </div>
            <div className="inline-flex p-1 rounded-xl bg-app-inset border border-app-border gap-1">
              {(
                [
                  { id: "dark", label: t("settings.theme.dark"), icon: Moon },
                  { id: "light", label: t("settings.theme.light"), icon: Sun },
                  {
                    id: "system",
                    label: t("settings.theme.system"),
                    icon: Monitor,
                  },
                ] as { id: ThemeMode; label: string; icon: React.ElementType }[]
              ).map((item) => {
                const Icon = item.icon;
                const active = settings.theme === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ ...settings, theme: item.id })
                    }
                    className={`h-7 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                      active
                        ? "bg-app-accent text-black"
                        : "text-app-muted hover:text-app-text"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Library Folder */}
          <div className="pt-3 border-t border-app-border">
            <label className="block text-xs font-bold text-app-text mb-1.5">
              {t("settings.libraryFolderLabel")}
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                className="flex-1 min-w-[240px] h-8 px-3 rounded-lg bg-app-inset border border-app-border text-xs font-mono text-app-text focus:outline-none focus:border-app-accent"
              />
              <button
                type="button"
                onClick={() => {
                  if (
                    folderInput.trim() &&
                    folderInput.trim() !== settings.library_path
                  ) {
                    setPendingFolderMigration(folderInput.trim());
                  } else {
                    handleBrowseFolder();
                  }
                }}
                className="h-8 px-3.5 rounded-lg bg-app-card hover:bg-app-hover border border-app-border text-xs font-bold text-app-text flex items-center gap-1.5 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5 text-app-accent" />
                <span>{t("settings.changeFolderBtn")}</span>
              </button>
            </div>
          </div>

          {/* Global Emergency Hotkey */}
          <div className="pt-3 border-t border-app-border flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Keyboard className="w-4 h-4 text-app-accent" />
              <div>
                <div className="text-xs font-bold text-app-text">
                  {t("settings.hotkeyTitle")}
                </div>
                <div className="text-[11px] text-app-muted">
                  {t("settings.hotkeyDesc")}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsRecordingHotkey((v) => !v)}
              className={`h-8 px-4 rounded-lg font-mono text-xs font-bold border transition-all ${
                isRecordingHotkey
                  ? "bg-app-accent text-black border-app-accent animate-pulse"
                  : "bg-app-card hover:bg-app-hover text-app-text border-app-border-strong"
              }`}
            >
              {isRecordingHotkey
                ? t("settings.pressKeys")
                : settings.stop_all_hotkey}
            </button>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={Boolean(pendingFolderMigration)}
        title={t("settings.folderDialogTitle")}
        description={t("settings.folderDialogDesc", {
          folder: pendingFolderMigration || "",
        })}
        confirmLabel={t("settings.folderMigrateConfirm")}
        secondaryActionLabel={t("settings.folderUseOnly")}
        variant="lime"
        onConfirm={() => applyFolderChange(true)}
        onSecondaryAction={() => applyFolderChange(false)}
        onCancel={() => setPendingFolderMigration(null)}
      />
    </div>
  );
};
