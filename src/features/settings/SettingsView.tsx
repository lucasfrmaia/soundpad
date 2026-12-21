import React, { useCallback, useEffect, useState } from "react";
import {
  Sun,
  Moon,
  Monitor,
  FolderOpen,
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
  Cable,
  Activity,
  RotateCcw,
  Settings2,
  Minimize2,
  X,
  Info,
} from "lucide-react";
import { SoundHotkeyModal } from "@/components/audio/SoundHotkeyModal";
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
  apiSetHotkeysSuspended,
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
  SoundRecord,
  ThemeMode,
  VbCableStatus,
} from "@/types/soundpad";
import {
  captureHotkeyFromEvent,
  formatHotkeyCompact,
} from "@/utils/hotkey";

interface SettingsViewProps {
  settings: AppSettings;
  sounds: SoundRecord[];
  onUpdateSettings: (next: AppSettings) => Promise<void> | void;
  onSetSoundHotkey: (soundId: string, hotkey: string | null) => Promise<void>;
  onLibraryFolderChanged: () => void;
}

type SettingsTab = "audio" | "playback" | "general";

const ToggleSwitch: React.FC<{
  checked: boolean;
  onChange: () => void;
  ariaLabel?: string;
}> = ({ checked, onChange, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={onChange}
    className={`w-10 h-5 rounded-full p-0.5 transition-colors shrink-0 ${
      checked ? "bg-app-accent" : "bg-app-border-strong"
    }`}
  >
    <span
      className={`block w-4 h-4 rounded-full bg-black transition-transform ${
        checked ? "translate-x-5" : "translate-x-0"
      }`}
    />
  </button>
);

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  sounds,
  onUpdateSettings,
  onSetSoundHotkey,
  onLibraryFolderChanged,
}) => {
  const { t, locale, supportedLocales } = useI18n();
  const activeSubTab = useSoundpadStore((s) => s.settingsSubTab);
  const setActiveSubTab = useSoundpadStore((s) => s.setSettingsSubTab);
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
  const [editingSoundHotkey, setEditingSoundHotkey] =
    useState<SoundRecord | null>(null);
  const [showClippingInfo, setShowClippingInfo] = useState(false);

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
          message: t("settings.apoProbeVerifiedMsg"),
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
    apiSetHotkeysSuspended(true).catch(() => {});

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const res = captureHotkeyFromEvent(e);
      if (res.status === "ignore") return;
      if (res.status === "cancel") {
        setIsRecordingHotkey(false);
        return;
      }
      if (res.status === "needs_modifier" || res.status === "unsupported") {
        pushNotification({
          type: "info",
          title: t("settings.hotkeyNeedsModifier"),
        });
        return;
      }

      const combo = res.combo;
      setIsRecordingHotkey(false);
      Promise.resolve(onUpdateSettings({ ...settings, stop_all_hotkey: combo }))
        .then(() => {
          pushNotification({
            type: "success",
            title: t("settings.hotkeySaved"),
            message: formatHotkeyCompact(combo),
          });
        })
        .catch((err) => {
          pushNotification({
            type: "error",
            title: t("settings.hotkeyError"),
            message: err instanceof Error ? err.message : String(err),
          });
        });
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      apiSetHotkeysSuspended(false).catch(() => {});
    };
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

  const masterVolPct = Math.round(
    Math.max(0, Math.min(1, settings.master_volume)) * 100
  );
  const micVolPct = Math.round(
    Math.max(0, Math.min(1, settings.mic_volume ?? 1.0)) * 100
  );
  const monitorVolPct = Math.round(
    Math.max(0, Math.min(2, settings.monitor_volume ?? 1.0)) * 100
  );

  const monitorDevices = devices.filter((d) => !d.is_vb_cable);

  return (
    <div className="flex-1 h-full overflow-y-auto px-6 py-6 bg-app-bg">
      <div className="max-w-3xl mx-auto space-y-5 pb-12">
        {/* Clean Header */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-extrabold text-app-text tracking-tight">
              {t("settings.title")}
            </h1>
            <p className="text-xs text-app-muted mt-0.5">
              {t("settings.subtitle")}
            </p>
          </div>

          {activeSubTab === "audio" && (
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
          )}
        </header>

        {/* Segmented Sub-Tabs */}
        <div className="inline-flex p-1 rounded-xl bg-app-card/80 border border-app-border gap-1">
          {(
            [
              { id: "audio", label: t("settings.tabAudio"), icon: Mic },
              {
                id: "playback",
                label: t("settings.tabPlayback"),
                icon: Sliders,
              },
              {
                id: "general",
                label: t("settings.tabGeneral"),
                icon: Settings2,
              },
            ] as { id: SettingsTab; label: string; icon: React.ElementType }[]
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSubTab(tab.id)}
                className={`h-8 px-3.5 rounded-lg text-xs font-bold flex items-center gap-2 transition-all ${
                  active
                    ? "bg-app-accent text-[#090c05] shadow-sm"
                    : "text-app-muted hover:text-app-text"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* ==================== TAB 1: AUDIO & MIC ==================== */}
        {activeSubTab === "audio" && (
          <div className="space-y-4">
            {/* Card 1: Audio Mode & Mic Connection */}
            <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold text-app-text">
                  {t("settings.routingSection")}
                </h2>
                {!hasLoadedDevicesOnce && (
                  <span className="text-[11px] text-app-subtle">
                    {t("settings.loadingDevices")}
                  </span>
                )}
              </div>

              {/* 2-Card Mode Switcher */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({ ...settings, routing_mode: "vb_cable" })
                  }
                  className={`p-3.5 rounded-xl border text-left transition-all flex items-start justify-between gap-2.5 ${
                    routingMode === "vb_cable"
                      ? "bg-app-accent/10 border-app-accent"
                      : "bg-app-inset border-app-border hover:border-app-border-strong"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Cable className="w-3.5 h-3.5 text-app-accent shrink-0" />
                      <span className="text-xs font-bold text-app-text">
                        {t("settings.modeVbTitle")}
                      </span>
                      <span className="px-1.5 py-[1px] rounded bg-app-accent/15 text-app-accent text-[9px] font-bold">
                        {t("settings.modeVbBadge")}
                      </span>
                    </div>
                    <p className="text-[11px] text-app-muted mt-1 leading-snug">
                      {t("settings.modeVbDesc")}
                    </p>
                  </div>
                  {routingMode === "vb_cable" && (
                    <div className="w-4 h-4 rounded-full bg-app-accent text-black flex items-center justify-center shrink-0 mt-0.5">
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </div>
                  )}
                </button>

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
                      ? "bg-app-accent/10 border-app-accent"
                      : "bg-app-inset border-app-border hover:border-app-border-strong"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Zap className="w-3.5 h-3.5 text-app-accent shrink-0" />
                      <span className="text-xs font-bold text-app-text">
                        {t("settings.modeApoTitle")}
                      </span>
                      <span className="px-1.5 py-[1px] rounded bg-app-hover text-app-muted text-[9px] font-semibold">
                        {t("settings.modeApoBadge")}
                      </span>
                    </div>
                    <p className="text-[11px] text-app-muted mt-1 leading-snug">
                      {t("settings.modeApoDesc")}
                    </p>
                  </div>
                  {routingMode === "capture_apo" && (
                    <div className="w-4 h-4 rounded-full bg-app-accent text-black flex items-center justify-center shrink-0 mt-0.5">
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </div>
                  )}
                </button>
              </div>

              {/* --- DIRECT TO MIC (APO) CONTROLS --- */}
              {routingMode === "capture_apo" && (
                <div className="pt-3 border-t border-app-border space-y-3">
                  <p className="text-xs text-app-muted">
                    {t("settings.apoHowItWorks")}
                  </p>

                  {apoStatus && !apoStatus.dll_bundled && (
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-200 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                      <span>{t("settings.apoDllMissing")}</span>
                    </div>
                  )}

                  {apoStatus &&
                    apoStatus.endpoints.some((e) => e.apo_installed) && (
                      <div
                        className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-center gap-2.5 ${
                          apoStatus.runtime.bus_connected &&
                          apoStatus.runtime.apo_active_instances > 0
                            ? "bg-app-accent/10 border-app-accent/40 text-app-text"
                            : "bg-app-inset border-app-border text-app-muted"
                        }`}
                      >
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            apoStatus.runtime.bus_connected &&
                            apoStatus.runtime.apo_active_instances > 0
                              ? "bg-app-accent"
                              : "bg-app-subtle"
                          }`}
                        />
                        <span>
                          {apoStatus.runtime.bus_connected &&
                          apoStatus.runtime.apo_active_instances > 0
                            ? t("settings.apoLiveStatusConnected")
                            : t("settings.apoLiveStatusStandby")}
                        </span>
                      </div>
                    )}

                  {!hasLoadedDevicesOnce ? (
                    <div className="h-14 rounded-xl bg-app-inset border border-app-border animate-pulse" />
                  ) : !apoStatus || apoStatus.endpoints.length === 0 ? (
                    <div className="p-3.5 rounded-xl bg-app-inset border border-app-border text-xs text-app-muted">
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
                            className={`px-3.5 py-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 transition-all ${
                              ep.apo_installed
                                ? "bg-app-card border-app-accent/55"
                                : "bg-app-inset border-app-border"
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <Mic className="w-4 h-4 text-app-accent shrink-0" />
                              <span className="text-xs font-bold text-app-text truncate">
                                {ep.name}
                              </span>
                              {ep.is_default && (
                                <span className="px-1.5 py-[1px] rounded bg-app-hover text-[10px] font-semibold text-app-muted">
                                  {t("settings.apoDefaultBadge")}
                                </span>
                              )}
                              {ep.apo_installed && (
                                <span className="px-1.5 py-[1px] rounded bg-app-accent/18 text-[10px] font-bold text-app-accent">
                                  {t("settings.apoInstalledBadge")}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {ep.apo_installed ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={isBusy || isProbing}
                                    onClick={() => handleProbeApo(ep)}
                                    className="h-7 px-3 rounded-lg bg-app-accent-bright hover:brightness-105 text-[#090c05] font-bold text-xs flex items-center gap-1.5 disabled:opacity-50"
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
                                    className="h-7 px-2.5 rounded-lg bg-app-inset hover:bg-red-500/15 border border-app-border hover:border-red-500/40 text-xs font-semibold text-app-muted hover:text-red-300 flex items-center gap-1 disabled:opacity-50 transition-colors"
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
                                  className="h-7 px-3.5 rounded-lg bg-app-accent-bright hover:brightness-105 text-[#090c05] font-bold text-xs flex items-center gap-1.5 disabled:opacity-45"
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

              {/* --- VIRTUAL CABLE (VB-CABLE) CONTROLS --- */}
              {routingMode === "vb_cable" && (
                <div className="pt-3 border-t border-app-border space-y-4">
                  {/* Clean status banner */}
                  {!hasLoadedDevicesOnce ? (
                    <div className="h-12 rounded-xl bg-app-inset border border-app-border animate-pulse" />
                  ) : (
                    vbStatus && (
                      <div
                        className={`px-3.5 py-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs ${
                          vbStatus.detected
                            ? "bg-app-accent/10 border-app-accent/35 text-app-text"
                            : "bg-amber-500/10 border-amber-500/35 text-amber-200"
                        }`}
                      >
                        <div className="flex items-start gap-2.5 flex-1 min-w-[200px]">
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
                            <p className="text-[11px] text-app-muted mt-0.5">
                              {vbStatus.detected
                                ? t("settings.vbDetectedDesc")
                                : t("settings.vbNotFoundDesc")}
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
                              className="h-7 px-3 rounded-lg bg-app-accent-bright text-[#090c05] font-bold text-xs shrink-0"
                            >
                              {t("settings.activateVbNow")}
                            </button>
                          )}
                      </div>
                    )
                  )}

                  {/* Clean Output Select */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label
                      htmlFor="vb-output-select"
                      className="text-xs font-semibold text-app-text"
                    >
                      {t("settings.primaryOutputLabel")}
                    </label>
                    <select
                      id="vb-output-select"
                      value={
                        settings.output_device_name ||
                        devices.find((d) => d.is_vb_cable)?.name ||
                        ""
                      }
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          output_device_name: e.target.value,
                        })
                      }
                      className="h-8 px-3 rounded-lg bg-app-inset border border-app-border text-xs font-medium text-app-text focus:outline-none focus:border-app-accent min-w-[240px] max-w-full"
                    >
                      {devices.map((d) => (
                        <option key={d.id} value={d.name}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Mic Passthrough Row */}
                  <div className="pt-3 border-t border-app-border space-y-3">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <div className="text-xs font-semibold text-app-text">
                          {t("settings.micBridgeTitle")}
                        </div>
                        <div className="text-[11px] text-app-muted">
                          {t("settings.micBridgeDesc")}
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={settings.enable_mic_passthrough ?? true}
                        ariaLabel={t("settings.micBridgeTitle")}
                        onChange={() =>
                          onUpdateSettings({
                            ...settings,
                            enable_mic_passthrough: !(
                              settings.enable_mic_passthrough ?? true
                            ),
                          })
                        }
                      />
                    </div>

                    {(settings.enable_mic_passthrough ?? true) &&
                      vbStatus?.windows_listen_conflict && (
                        <div className="p-3 rounded-xl bg-app-accent/10 border border-app-accent/35 flex items-start gap-2.5 text-[11px]">
                          <ShieldCheck className="w-4 h-4 text-app-accent shrink-0 mt-0.5" />
                          <div>
                            <div className="font-bold text-app-accent">
                              {t("settings.winListenGuardTitle")}
                            </div>
                            <p className="text-app-muted mt-0.5">
                              {t("settings.winListenGuardDesc", {
                                mic:
                                  vbStatus.windows_listen_mic_name ||
                                  (locale === "en-US"
                                    ? "Microphone"
                                    : "Microfone"),
                              })}
                            </p>
                          </div>
                        </div>
                      )}

                    {(settings.enable_mic_passthrough ?? true) && (
                      <div className="space-y-3 pl-3 border-l-2 border-app-border">
                        {inputDevices.length > 0 && (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] text-app-muted">
                              {t("settings.micDeviceLabel")}
                            </span>
                            <select
                              value={
                                settings.input_mic_device_name ||
                                inputDevices.find((m) => m.is_default)?.name ||
                                inputDevices[0]?.name ||
                                ""
                              }
                              onChange={(e) =>
                                onUpdateSettings({
                                  ...settings,
                                  input_mic_device_name: e.target.value,
                                })
                              }
                              className="h-8 px-3 rounded-lg bg-app-inset border border-app-border text-xs font-medium text-app-text focus:outline-none focus:border-app-accent min-w-[220px] max-w-full"
                            >
                              {inputDevices.map((mic) => (
                                <option key={mic.id} value={mic.name}>
                                  {mic.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-[11px] text-app-muted">
                              {t("settings.micVolume")}
                            </span>
                            <span className="text-xs font-mono font-semibold text-app-accent tabular-nums">
                              {micVolPct}%
                            </span>
                          </div>
                          <input
                            className="soundpad-slider"
                            style={
                              {
                                "--slider-pct": `${micVolPct}%`,
                              } as React.CSSProperties
                            }
                            type="range"
                            min={0}
                            max={100}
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
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Card 2: Headphones & Master Volume */}
            <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-4">
              <h2 className="text-xs font-bold text-app-text flex items-center gap-2">
                <Headphones className="w-4 h-4 text-app-accent" />
                <span>{t("settings.volumeSection")}</span>
              </h2>

              {/* Master Soundpad Volume */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="master-volume"
                    className="text-xs font-semibold text-app-text flex items-center gap-1.5"
                  >
                    <Volume2 className="w-3.5 h-3.5 text-app-accent" />
                    <span>{t("settings.masterVolume")}</span>
                  </label>
                  <span className="text-xs font-mono font-semibold text-app-accent tabular-nums">
                    {masterVolPct}%
                  </span>
                </div>
                <input
                  id="master-volume"
                  className="soundpad-slider"
                  style={
                    {
                      "--slider-pct": `${masterVolPct}%`,
                    } as React.CSSProperties
                  }
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={masterVolPct}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      master_volume: Number(e.target.value) / 100,
                    })
                  }
                />
              </div>

              {/* Headphone Return */}
              <div className="pt-3 border-t border-app-border space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold text-app-text">
                      {t("settings.monitorTitle")}
                    </div>
                    <div className="text-[11px] text-app-muted">
                      {t("settings.monitorDesc")}
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={settings.enable_local_monitoring}
                    ariaLabel={t("settings.monitorTitle")}
                    onChange={() =>
                      onUpdateSettings({
                        ...settings,
                        enable_local_monitoring:
                          !settings.enable_local_monitoring,
                      })
                    }
                  />
                </div>

                {settings.enable_local_monitoring && (
                  <div className="space-y-3 pl-3 border-l-2 border-app-border">
                    {monitorDevices.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-app-muted">
                          {t("settings.headphoneDeviceLabel")}
                        </span>
                        <select
                          value={
                            settings.monitor_device_name ||
                            monitorDevices.find((d) => d.is_default)?.name ||
                            monitorDevices[0]?.name ||
                            ""
                          }
                          onChange={(e) =>
                            onUpdateSettings({
                              ...settings,
                              monitor_device_name: e.target.value,
                            })
                          }
                          className="h-8 px-3 rounded-lg bg-app-inset border border-app-border text-xs font-medium text-app-text focus:outline-none focus:border-app-accent min-w-[220px] max-w-full"
                        >
                          {monitorDevices.map((d) => (
                            <option key={d.id} value={d.name}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <div>
                          <span className="text-[11px] font-medium text-app-text block">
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
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[1.5px] h-3 bg-app-border-strong rounded-full"
                        />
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
                          onChange={(e) =>
                            onUpdateSettings({
                              ...settings,
                              monitor_volume: Number(e.target.value) / 100,
                            })
                          }
                          onDoubleClick={() =>
                            onUpdateSettings({
                              ...settings,
                              monitor_volume: 1.0,
                            })
                          }
                        />
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[10px] font-mono text-app-subtle">
                        <span>0%</span>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              ...settings,
                              monitor_volume: 1.0,
                            })
                          }
                          className="hover:text-app-accent transition-colors"
                        >
                          {t("settings.monitorScaleNormal")}
                        </button>
                        <span>200%</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {/* ==================== TAB 2: PLAYBACK ==================== */}
        {activeSubTab === "playback" && (
          <div className="space-y-4">
            {/* Behavior & Protection */}
            <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-4">
              <h2 className="text-xs font-bold text-app-text flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-app-accent" />
                <span>{t("settings.mixerSection")}</span>
              </h2>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-semibold text-app-text">
                    {t("settings.concurrentTitle")}
                  </div>
                  <div className="text-[11px] text-app-muted">
                    {t("settings.concurrentDesc")}
                  </div>
                </div>
                <ToggleSwitch
                  checked={settings.allow_concurrent_playback}
                  ariaLabel={t("settings.concurrentTitle")}
                  onChange={() =>
                    onUpdateSettings({
                      ...settings,
                      allow_concurrent_playback:
                        !settings.allow_concurrent_playback,
                    })
                  }
                />
              </div>

              {settings.allow_concurrent_playback && (
                <div className="pt-3 border-t border-app-border flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold text-app-text">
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
              )}

              <div className="pt-3 border-t border-app-border space-y-2.5">
                <div className="flex items-center gap-2">
                  <div className="text-xs font-semibold text-app-text">
                    {t("settings.clippingLabel")}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowClippingInfo((v) => !v)}
                    aria-expanded={showClippingInfo}
                    aria-label={t("settings.clippingInfoAria")}
                    title={t("settings.clippingInfoAria")}
                    className={`w-5 h-5 rounded-full border flex items-center justify-center transition-colors ${
                      showClippingInfo
                        ? "bg-app-accent text-black border-app-accent"
                        : "bg-app-inset border-app-border-strong text-app-muted hover:text-app-accent hover:border-app-accent/60"
                    }`}
                  >
                    <Info className="w-3 h-3" />
                  </button>
                </div>

                {showClippingInfo && (
                  <div className="p-3.5 rounded-xl bg-app-inset border border-app-accent/35 space-y-2 text-[11px] leading-relaxed">
                    <div className="font-bold text-app-accent flex items-center justify-between gap-2">
                      <span>{t("settings.clippingInfoTitle")}</span>
                      <button
                        type="button"
                        onClick={() => setShowClippingInfo(false)}
                        aria-label={t("info.close")}
                        className="text-app-subtle hover:text-app-text p-0.5 rounded"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="space-y-1.5 text-app-muted">
                      <p>
                        <strong className="text-app-text">
                          {t("settings.clipping.softTitle")}:
                        </strong>{" "}
                        {t("settings.clipping.softDetail")}
                      </p>
                      <p>
                        <strong className="text-app-text">
                          {t("settings.clipping.hardTitle")}:
                        </strong>{" "}
                        {t("settings.clipping.hardDetail")}
                      </p>
                      <p>
                        <strong className="text-app-text">
                          {t("settings.clipping.autoTitle")}:
                        </strong>{" "}
                        {t("settings.clipping.autoDetail")}
                      </p>
                    </div>
                  </div>
                )}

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
                            ? "bg-app-accent/10 border-app-accent"
                            : "bg-app-inset border-app-border hover:border-app-border-strong"
                        }`}
                      >
                        <div className="text-xs font-bold text-app-text flex items-center justify-between gap-1">
                          <span>{pol.title}</span>
                          {active && (
                            <Check className="w-3.5 h-3.5 text-app-accent shrink-0" />
                          )}
                        </div>
                        <p className="text-[11px] text-app-muted mt-0.5 leading-snug">
                          {pol.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Remember Per-Sound Settings */}
            <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-3.5">
              <h2 className="text-xs font-bold text-app-text flex items-center gap-2">
                <Sliders className="w-4 h-4 text-app-accent" />
                <span>{t("settings.persistenceSection")}</span>
              </h2>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-app-text">
                  <Volume2 className="w-3.5 h-3.5 text-app-accent" />
                  <span>{t("settings.individualVolume")}</span>
                </div>
                <div className="inline-flex p-0.5 rounded-lg bg-app-inset border border-app-border">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        ...settings,
                        persist_individual_volume: true,
                      })
                    }
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-all ${
                      settings.persist_individual_volume
                        ? "bg-app-hover text-app-accent"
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
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-all ${
                      !settings.persist_individual_volume
                        ? "bg-app-hover text-app-accent"
                        : "text-app-muted hover:text-app-text"
                    }`}
                  >
                    {t("settings.reset100")}
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-app-border flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-app-text">
                  <Gauge className="w-3.5 h-3.5 text-app-accent" />
                  <span>{t("settings.individualSpeed")}</span>
                </div>
                <div className="inline-flex p-0.5 rounded-lg bg-app-inset border border-app-border">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        ...settings,
                        persist_individual_speed: true,
                      })
                    }
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-all ${
                      settings.persist_individual_speed
                        ? "bg-app-hover text-app-accent"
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
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-all ${
                      !settings.persist_individual_speed
                        ? "bg-app-hover text-app-accent"
                        : "text-app-muted hover:text-app-text"
                    }`}
                  >
                    {t("settings.reset1x")}
                  </button>
                </div>
              </div>
            </section>

            {/* Stop-All Hotkey */}
            <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Keyboard className="w-4 h-4 text-app-accent shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-app-text">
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
                      : "bg-app-inset hover:bg-app-hover text-app-text border-app-border-strong"
                  }`}
                >
                  {isRecordingHotkey
                    ? t("settings.pressKeys")
                    : formatHotkeyCompact(settings.stop_all_hotkey)}
                </button>
              </div>

              {/* Per-Sound Hotkeys Overview */}
              <div className="pt-4 border-t border-app-border space-y-2.5">
                <div>
                  <div className="text-xs font-semibold text-app-text">
                    {t("settings.soundHotkeysTitle")}
                  </div>
                  <div className="text-[11px] text-app-muted">
                    {t("settings.soundHotkeysDesc")}
                  </div>
                </div>

                {sounds.filter((s) => Boolean(s.hotkey)).length === 0 ? (
                  <p className="text-[11px] text-app-subtle bg-app-inset border border-app-border rounded-xl px-3.5 py-2.5">
                    {t("settings.soundHotkeysEmpty")}
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                    {sounds
                      .filter((s) => Boolean(s.hotkey))
                      .map((s) => (
                        <div
                          key={s.id}
                          className="px-3 py-2 rounded-xl bg-app-inset border border-app-border flex items-center justify-between gap-3"
                        >
                          <span className="text-xs font-semibold text-app-text truncate">
                            {s.title}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setEditingSoundHotkey(s)}
                              className="h-6 px-2.5 rounded-md bg-app-accent/14 hover:bg-app-accent/22 border border-app-accent/35 text-[11px] font-mono font-bold text-app-accent transition-colors"
                            >
                              {formatHotkeyCompact(s.hotkey!)}
                            </button>
                            <button
                              type="button"
                              title={t("settings.soundHotkeysRemoveTooltip")}
                              aria-label={t(
                                "settings.soundHotkeysRemoveTooltip"
                              )}
                              onClick={() => {
                                onSetSoundHotkey(s.id, null).catch((err) => {
                                  pushNotification({
                                    type: "error",
                                    title: t("toast.hotkeyError"),
                                    message:
                                      err instanceof Error
                                        ? err.message
                                        : String(err),
                                  });
                                });
                              }}
                              className="w-6 h-6 rounded-md flex items-center justify-center text-app-subtle hover:text-red-400 hover:bg-red-500/10 transition-colors"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {/* ==================== TAB 3: GENERAL ==================== */}
        {activeSubTab === "general" && (
          <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-4">
            {/* Language */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Languages className="w-4 h-4 text-app-accent shrink-0" />
                <div>
                  <div className="text-xs font-semibold text-app-text">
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
                          ? "bg-app-accent text-black"
                          : "text-app-muted hover:text-app-text"
                      }`}
                    >
                      <span>{item.nativeName}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Theme */}
            <div className="pt-4 border-t border-app-border flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-app-text">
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
                    {
                      id: "light",
                      label: t("settings.theme.light"),
                      icon: Sun,
                    },
                    {
                      id: "system",
                      label: t("settings.theme.system"),
                      icon: Monitor,
                    },
                  ] as {
                    id: ThemeMode;
                    label: string;
                    icon: React.ElementType;
                  }[]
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

            {/* Minimize to System Tray on Close */}
            <div className="pt-4 border-t border-app-border flex items-center justify-between gap-4">
              <div className="flex items-start gap-2.5">
                <Minimize2 className="w-4 h-4 text-app-accent shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-semibold text-app-text">
                    {t("settings.minimizeToTrayTitle")}
                  </div>
                  <div className="text-[11px] text-app-muted mt-0.5 leading-snug">
                    {t("settings.minimizeToTrayDesc")}
                  </div>
                </div>
              </div>
              <ToggleSwitch
                checked={Boolean(settings.minimize_to_tray)}
                ariaLabel={t("settings.minimizeToTrayTitle")}
                onChange={() =>
                  onUpdateSettings({
                    ...settings,
                    minimize_to_tray: !settings.minimize_to_tray,
                  })
                }
              />
            </div>

            {/* Audio Library Folder */}
            <div className="pt-4 border-t border-app-border space-y-2">
              <div>
                <div className="text-xs font-semibold text-app-text">
                  {t("settings.libraryFolderLabel")}
                </div>
                <div className="text-[11px] text-app-muted">
                  {t("settings.libraryFolderDesc")}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={folderInput}
                  onChange={(e) => setFolderInput(e.target.value)}
                  className="flex-1 min-w-[220px] h-8 px-3 rounded-lg bg-app-inset border border-app-border text-xs font-mono text-app-text focus:outline-none focus:border-app-accent"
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
          </section>
        )}
      </div>

      <SoundHotkeyModal
        sound={editingSoundHotkey}
        allSounds={sounds}
        stopAllHotkey={settings.stop_all_hotkey}
        onSave={onSetSoundHotkey}
        onClose={() => setEditingSoundHotkey(null)}
      />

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
