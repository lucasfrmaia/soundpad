import React, { useCallback, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  X,
  Square,
  Radio,
  Headphones,
  VolumeX,
  Download,
} from "lucide-react";
import { Sidebar } from "@/components/layout/Sidebar";
import { OnboardingModal } from "@/components/audio/OnboardingModal";
import { StartupSplash } from "@/components/ui/StartupSplash";
import { ToastStack } from "@/components/ui/ToastStack";
import { AppAudioBridgeView } from "@/features/bridge/AppAudioBridgeView";
import { LibraryView } from "@/features/library/LibraryView";
import { MediaDownloaderView } from "@/features/downloads/MediaDownloaderView";
import { WaveformEditorView } from "@/features/editor/WaveformEditorView";
import { TutorialView } from "@/features/tutorial/TutorialView";
import { AboutTermsView } from "@/features/about/AboutTermsView";
import { SettingsView } from "@/features/settings/SettingsView";
import { useEngineSyncAndShortcuts } from "@/hooks/useGlobalShortcuts";
import { useAutoUpdater } from "@/hooks/useAutoUpdater";
import { resolveLocale, useI18n } from "@/i18n";
import {
  apiCreateCollection,
  apiDeleteSoundPermanently,
  apiGetDefaultLibraryPath,
  apiGetSettings,
  apiImportAudioFiles,
  apiImportBrowserFileObjects,
  apiListCollections,
  apiListLibrarySounds,
  apiOpenSoundFileLocation,
  apiPlaySound,
  apiRemoveSoundReference,
  apiRenameSoundItem,
  apiSaveCustomSoundOrder,
  apiSeedStarterAudioPack,
  apiSetSoundHotkey,
  apiStopAllSounds,
  apiStopAppAudioCapture,
  apiStopSound,
  apiToggleFavorite,
  apiToggleSoundCollection,
  apiUpdateSettings,
  apiUpdateSoundGainAndSpeed,
  isTauriRuntime,
} from "@/services/soundpadApi";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import { useUpdaterStore } from "@/stores/useUpdaterStore";
import { AppSettings, SoundRecord } from "@/types/soundpad";
import { formatHotkeyCompact } from "@/utils/hotkey";

export const App: React.FC = () => {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastNonZeroMonitorVolRef = useRef<number>(1.0);
  const monitorVolTimerRef = useRef<number | null>(null);

  const { t } = useI18n();
  const activeTab = useSoundpadStore((s) => s.activeTab);
  const activeVoiceCount = useSoundpadStore(
    (s) => Object.keys(s.activeVoices).length
  );
  const activeOutputDevice = useSoundpadStore((s) => s.activeOutputDevice);
  const appCaptureStatus = useSoundpadStore((s) => s.appCaptureStatus);
  const setAppCaptureStatus = useSoundpadStore((s) => s.setAppCaptureStatus);
  const collapseOtherCards = useSoundpadStore((s) => s.collapseOtherCards);
  const upsertActiveVoice = useSoundpadStore((s) => s.upsertActiveVoice);
  const removeActiveVoice = useSoundpadStore((s) => s.removeActiveVoice);
  const clearActiveVoices = useSoundpadStore((s) => s.clearActiveVoices);
  const setLanguage = useSoundpadStore((s) => s.setLanguage);
  const notifications = useSoundpadStore((s) => s.notifications);
  const dismissNotification = useSoundpadStore((s) => s.dismissNotification);
  const pushNotification = useSoundpadStore((s) => s.pushNotification);

  const { data: settings, isLoading: isLoadingSettings } = useQuery({
    queryKey: ["settings"],
    queryFn: apiGetSettings,
  });

  const { data: sounds = [], isLoading: isLoadingSounds } = useQuery({
    queryKey: ["sounds"],
    queryFn: apiListLibrarySounds,
  });

  const { data: collections = [] } = useQuery({
    queryKey: ["collections"],
    queryFn: apiListCollections,
  });

  useEngineSyncAndShortcuts(settings, sounds);
  useAutoUpdater();
  const updaterStatus = useUpdaterStore((s) => s.status);
  const availableVersion = useUpdaterStore((s) => s.availableVersion);
  const updaterProgress = useUpdaterStore((s) => s.progress);
  const bannerDismissedVersion = useUpdaterStore((s) => s.bannerDismissedVersion);
  const downloadAndInstallUpdate = useUpdaterStore(
    (s) => s.downloadAndInstallUpdate
  );
  const dismissUpdateBanner = useUpdaterStore((s) => s.dismissBanner);

  const showUpdateAvailablePill =
    updaterStatus === "available" &&
    Boolean(availableVersion) &&
    bannerDismissedVersion !== availableVersion;
  const showUpdateProgressPill =
    (updaterStatus === "downloading" || updaterStatus === "installing") &&
    Boolean(availableVersion);

  // Sync persisted language setting into Zustand i18n store & HTML lang attribute
  useEffect(() => {
    const resolved = resolveLocale(settings?.language);
    setLanguage(resolved);
    document.documentElement.lang = resolved;
  }, [settings?.language, setLanguage]);

  // CRITICAL SAFETY: Immediately disable app-to-mic capture whenever leaving the App Mic tab
  useEffect(() => {
    if (activeTab !== "app_bridge" && appCaptureStatus.active) {
      apiStopAppAudioCapture()
        .then((stopped) => {
          setAppCaptureStatus(stopped);
          pushNotification({
            type: "info",
            title: t("toast.appBridgeAutoStopped"),
            message: t("toast.appBridgeAutoStoppedMsg"),
          });
        })
        .catch(() => {});
    }
  }, [activeTab, appCaptureStatus.active, setAppCaptureStatus, pushNotification, t]);

  // Also ensure capture stops cleanly if window unloads/reloads
  useEffect(() => {
    const onUnload = () => {
      if (useSoundpadStore.getState().appCaptureStatus.active) {
        apiStopAppAudioCapture().catch(() => {});
      }
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, []);

  useEffect(() => {
    const mode = settings?.theme || "dark";
    const root = document.documentElement;

    const applyTheme = (isDark: boolean) => {
      if (isDark) {
        root.classList.add("dark");
      } else {
        root.classList.remove("dark");
      }
    };

    if (mode === "dark") {
      applyTheme(true);
    } else if (mode === "light") {
      applyTheme(false);
    } else {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      applyTheme(mq.matches);
      const listener = (e: MediaQueryListEvent) => applyTheme(e.matches);
      mq.addEventListener("change", listener);
      return () => mq.removeEventListener("change", listener);
    }
  }, [settings?.theme]);

  const handleUpdateSettings = async (next: AppSettings) => {
    setLanguage(resolveLocale(next.language));
    await apiUpdateSettings(next);
    queryClient.setQueryData(["settings"], next);
  };

  const handleTriggerImportFiles = async () => {
    if (isTauriRuntime()) {
      try {
        const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
        const selected = await openDialog({
          multiple: true,
          title: t("toast.importDialogTitle"),
          filters: [
            {
              name: t("toast.importFilterName"),
              extensions: ["mp3", "wav", "flac", "ogg", "m4a", "aac"],
            },
          ],
        });
        if (selected) {
          const paths = Array.isArray(selected) ? selected : [selected];
          const imported = await apiImportAudioFiles(paths);
          await queryClient.invalidateQueries({ queryKey: ["sounds"] });
          pushNotification({
            type: "success",
            title: t("toast.importedCount", { count: imported.length }),
          });
        }
      } catch (err) {
        pushNotification({
          type: "error",
          title: t("toast.importError"),
          message: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleBrowserFileSelection = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    try {
      const imported = await apiImportBrowserFileObjects(files);
      await queryClient.invalidateQueries({ queryKey: ["sounds"] });
      pushNotification({
        type: "success",
        title: t("toast.importedCount", { count: imported.length }),
      });
    } catch (err) {
      pushNotification({
        type: "error",
        title: t("toast.importDecodeError"),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      e.target.value = "";
    }
  };

  const handlePlayToggle = useCallback(
    async (sound: SoundRecord) => {
      try {
        const existingVoice = useSoundpadStore.getState().activeVoices[sound.id];
        if (existingVoice) {
          await apiStopSound(sound.id);
          removeActiveVoice(sound.id);
        } else {
          collapseOtherCards(sound.id);
          const status = await apiPlaySound(sound.id);
          upsertActiveVoice(status);
        }
      } catch (err) {
        pushNotification({
          type: "error",
          title: t("toast.playError"),
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [collapseOtherCards, pushNotification, removeActiveVoice, t, upsertActiveVoice]
  );

  const handleStopSound = useCallback(
    async (soundId: string) => {
      await apiStopSound(soundId);
      removeActiveVoice(soundId);
    },
    [removeActiveVoice]
  );

  const handleStopAll = useCallback(async () => {
    await apiStopAllSounds();
    clearActiveVoices();
  }, [clearActiveVoices]);

  const handleInvalidateSounds = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["sounds"] });
  }, [queryClient]);

  const handleToggleFavorite = useCallback(
    async (sound: SoundRecord) => {
      await apiToggleFavorite(sound.id, !sound.is_favorite);
      queryClient.invalidateQueries({ queryKey: ["sounds"] });
    },
    [queryClient]
  );

  const handleSetSoundHotkey = useCallback(
    async (soundId: string, hotkey: string | null) => {
      await apiSetSoundHotkey(soundId, hotkey);
      await queryClient.invalidateQueries({ queryKey: ["sounds"] });
      pushNotification({
        type: hotkey ? "success" : "info",
        title: hotkey ? t("toast.hotkeyUpdated") : t("toast.hotkeyRemoved"),
        message: hotkey ? formatHotkeyCompact(hotkey) : undefined,
      });
    },
    [pushNotification, queryClient, t]
  );

  const handleChangeGainAndSpeed = useCallback(
    async (soundId: string, gain?: number, speed?: number) => {
      // Optimistically update React Query cache in-place without triggering a full list refetch
      queryClient.setQueryData<SoundRecord[]>(["sounds"], (prev) => {
        if (!prev) return prev;
        return prev.map((s) =>
          s.id === soundId
            ? {
                ...s,
                volume_gain: gain !== undefined ? gain : s.volume_gain,
                speed_ratio: speed !== undefined ? speed : s.speed_ratio,
              }
            : s
        );
      });
      await apiUpdateSoundGainAndSpeed(soundId, gain, speed);
    },
    [queryClient]
  );

  const handleRenameSound = async (soundId: string, newTitle: string) => {
    try {
      await apiRenameSoundItem(soundId, newTitle, true);
      queryClient.invalidateQueries({ queryKey: ["sounds"] });
      pushNotification({
        type: "success",
        title: t("toast.renamed"),
        message: newTitle,
      });
    } catch (err) {
      pushNotification({
        type: "error",
        title: t("toast.renameError"),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleRemoveFromLibrary = useCallback(
    async (soundId: string) => {
      await apiRemoveSoundReference(soundId);
      queryClient.invalidateQueries({ queryKey: ["sounds"] });
      pushNotification({
        type: "info",
        title: t("toast.removedTitle"),
        message: t("toast.removedMsg"),
      });
    },
    [pushNotification, queryClient, t]
  );

  const handleDeletePermanently = async (soundId: string) => {
    try {
      await apiDeleteSoundPermanently(soundId);
      queryClient.invalidateQueries({ queryKey: ["sounds"] });
      pushNotification({
        type: "info",
        title: t("toast.trashedTitle"),
      });
    } catch (err) {
      pushNotification({
        type: "error",
        title: t("toast.trashError"),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleReorderCustom = async (orderedIds: string[]) => {
    await apiSaveCustomSoundOrder(orderedIds);
    queryClient.invalidateQueries({ queryKey: ["sounds"] });
  };

  const handleCreateCollection = async (name: string) => {
    await apiCreateCollection(name);
    queryClient.invalidateQueries({ queryKey: ["collections"] });
    pushNotification({
      type: "success",
      title: t("toast.collectionCreated", { name }),
    });
  };

  const handleToggleCollection = useCallback(
    async (collectionId: string, soundId: string) => {
      const added = await apiToggleSoundCollection(collectionId, soundId);
      queryClient.invalidateQueries({ queryKey: ["collections"] });
      pushNotification({
        type: "info",
        title: added ? t("toast.collectionAdded") : t("toast.collectionRemoved"),
      });
    },
    [pushNotification, queryClient, t]
  );

  const handleSeedSamplePack = async () => {
    const folder =
      settings?.library_path || (await apiGetDefaultLibraryPath());
    await apiSeedStarterAudioPack(folder);
    queryClient.invalidateQueries({ queryKey: ["sounds"] });
    pushNotification({
      type: "success",
      title: t("toast.samplePackLoaded"),
    });
  };

  const effectiveSettings: AppSettings = settings || {
    theme: "dark",
    library_path: null,
    start_with_windows: false,
    minimize_to_tray: false,
    language: "pt-BR",
    routing_mode: "vb_cable",
    apo_mic_endpoint_guid: null,
    output_device_name: null,
    monitor_device_name: null,
    enable_local_monitoring: true,
    monitor_volume: 1.0,
    input_mic_device_name: null,
    enable_mic_passthrough: true,
    mic_volume: 1.0,
    master_volume: 1.0,
    allow_concurrent_playback: true,
    max_concurrent_voices: 8,
    clipping_policy: "soft_limiter",
    persist_individual_volume: true,
    persist_individual_speed: true,
    stop_all_hotkey: "Alt+Shift+S",
  };

  const showOnboarding =
    isTauriRuntime() && settings !== undefined && !settings.library_path;
  const outputLabel =
    activeOutputDevice ||
    effectiveSettings.output_device_name ||
    "CABLE Input (VB-Audio Virtual Cable)";
  const isCaptureApoMode = effectiveSettings.routing_mode === "capture_apo";
  const isVbCable =
    isCaptureApoMode ||
    outputLabel.toLowerCase().includes("cable") ||
    outputLabel.toLowerCase().includes("vb-audio");

  const monitorVolPct = Math.max(
    0,
    Math.min(200, Math.round((effectiveSettings.monitor_volume ?? 1.0) * 100))
  );

  const handleMonitorVolumeChange = (percent: number, immediate = false) => {
    const clampedPct = Math.max(0, Math.min(200, Math.round(percent)));
    const nextVol = clampedPct / 100;
    if (nextVol > 0.01) {
      lastNonZeroMonitorVolRef.current = nextVol;
    }
    const nextSettings: AppSettings = {
      ...effectiveSettings,
      monitor_volume: nextVol,
    };
    queryClient.setQueryData(["settings"], nextSettings);
    if (monitorVolTimerRef.current !== null) {
      window.clearTimeout(monitorVolTimerRef.current);
      monitorVolTimerRef.current = null;
    }
    if (immediate) {
      apiUpdateSettings(nextSettings).catch(() => {});
    } else {
      monitorVolTimerRef.current = window.setTimeout(() => {
        monitorVolTimerRef.current = null;
        apiUpdateSettings(nextSettings).catch(() => {});
      }, 25);
    }
  };

  const handleToggleMonitorMute = () => {
    if (monitorVolPct > 0) {
      lastNonZeroMonitorVolRef.current = monitorVolPct / 100;
      handleMonitorVolumeChange(0, true);
    } else {
      const restored = Math.round(
        Math.max(0.1, Math.min(2.0, lastNonZeroMonitorVolRef.current || 1.0)) *
          100
      );
      handleMonitorVolumeChange(restored, true);
    }
  };

  useEffect(() => {
    return () => {
      if (monitorVolTimerRef.current !== null) {
        window.clearTimeout(monitorVolTimerRef.current);
      }
    };
  }, []);

  return (
    <div className="app-shell h-screen w-screen flex flex-col bg-app-bg text-app-text overflow-hidden">
      <StartupSplash ready={!isLoadingSettings && !isLoadingSounds} />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".mp3,.wav,.flac,.ogg,.m4a,.aac,audio/*"
        onChange={handleBrowserFileSelection}
        className="hidden"
      />

      <OnboardingModal
        open={showOnboarding}
        onCompleted={() => {
          queryClient.invalidateQueries({ queryKey: ["settings"] });
          queryClient.invalidateQueries({ queryKey: ["sounds"] });
        }}
      />

      {/* Top App Bar */}
      <header className="h-10 shrink-0 px-3.5 bg-app-topbar border-b border-app-border flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="w-2 h-2 rounded-full bg-app-accent shadow-lime-sm shrink-0" />
          <span className="text-[12px] font-extrabold tracking-[0.14em] text-app-text uppercase">
            {t("app.brand")}
          </span>
          <span className="px-2 py-0.5 rounded-md bg-app-card border border-app-border text-[10px] font-mono text-app-muted tabular-nums">
            {sounds.length}{" "}
            {sounds.length === 1 ? t("app.soundSingular") : t("app.soundPlural")}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          {showUpdateAvailablePill && availableVersion && (
            <div className="h-7 pl-2.5 pr-1 rounded-lg bg-app-accent/15 border border-app-accent/45 text-app-accent text-[11px] font-semibold flex items-center gap-1.5 shadow-[0_0_12px_rgba(163,230,53,0.12)]">
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-app-accent opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-app-accent" />
              </span>
              <span className="whitespace-nowrap">
                {t("updater.newVersionPill", { version: availableVersion })}
              </span>
              <button
                type="button"
                onClick={() => downloadAndInstallUpdate()}
                className="h-5 px-2 rounded-md bg-app-accent text-[#090c05] text-[10px] font-extrabold hover:brightness-110 transition-all flex items-center gap-1"
              >
                <Download className="w-2.5 h-2.5" />
                <span>{t("updater.updateNowBtn")}</span>
              </button>
              <button
                type="button"
                onClick={dismissUpdateBanner}
                title={t("updater.dismissBanner")}
                aria-label={t("updater.dismissBanner")}
                className="p-0.5 rounded hover:bg-app-accent/20 text-app-accent/80 hover:text-app-accent transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {showUpdateProgressPill && availableVersion && (
            <div className="h-7 px-2.5 rounded-lg bg-app-accent/15 border border-app-accent/40 text-app-accent text-[11px] font-semibold flex items-center gap-1.5">
              <Download className="w-3 h-3 animate-bounce" />
              <span className="whitespace-nowrap">
                {updaterStatus === "installing"
                  ? t("updater.installing", { version: availableVersion })
                  : updaterProgress !== null
                    ? t("updater.downloading", {
                        version: availableVersion,
                        progress: updaterProgress,
                      })
                    : t("updater.downloadingIndeterminate", {
                        version: availableVersion,
                      })}
              </span>
            </div>
          )}

          {effectiveSettings.enable_local_monitoring && (
            <div
              title={t("app.monitorVolumeTooltip")}
              className="h-7 px-2.5 rounded-lg bg-app-card border border-app-border flex items-center gap-2"
            >
              <button
                type="button"
                onClick={handleToggleMonitorMute}
                title={t("app.monitorMuteTooltip")}
                aria-label={t("app.monitorMuteTooltip")}
                className={`flex items-center justify-center transition-colors ${
                  monitorVolPct === 0
                    ? "text-red-400 hover:text-red-300"
                    : "text-app-accent hover:brightness-110"
                }`}
              >
                {monitorVolPct === 0 ? (
                  <VolumeX className="w-3.5 h-3.5" />
                ) : (
                  <Headphones className="w-3.5 h-3.5" />
                )}
              </button>
              <span className="hidden md:inline text-[10px] font-semibold text-app-muted whitespace-nowrap">
                {t("app.monitorVolumeLabel")}
              </span>
              <div className="relative w-20 sm:w-24 flex items-center">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[1.5px] h-2.5 bg-app-border-strong/90 rounded-full"
                />
                <input
                  type="range"
                  min={0}
                  max={200}
                  step={1}
                  value={monitorVolPct}
                  aria-label={t("app.monitorVolumeLabel")}
                  aria-valuetext={`${monitorVolPct}%`}
                  onChange={(e) =>
                    handleMonitorVolumeChange(Number(e.target.value))
                  }
                  onDoubleClick={() => handleMonitorVolumeChange(100, true)}
                  style={
                    {
                      "--slider-pct": `${(monitorVolPct / 200) * 100}%`,
                    } as React.CSSProperties
                  }
                  className="soundpad-slider relative z-10 w-full"
                />
              </div>
              <button
                type="button"
                onClick={() => handleMonitorVolumeChange(100, true)}
                title={t("app.monitorResetTooltip")}
                className={`w-9 text-right text-[10px] font-mono font-semibold tabular-nums transition-colors ${
                  monitorVolPct > 100
                    ? "text-app-accent hover:brightness-110"
                    : "text-app-muted hover:text-app-text"
                }`}
              >
                {monitorVolPct}%
              </button>
            </div>
          )}

          {appCaptureStatus.active && (
            <button
              type="button"
              onClick={async () => {
                const stopped = await apiStopAppAudioCapture();
                setAppCaptureStatus(stopped);
                pushNotification({
                  type: "info",
                  title: t("toast.appBridgeStopped"),
                });
              }}
              title={t("app.liveMicStopTooltip")}
              className="h-7 px-2.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/50 text-red-400 text-[11px] font-bold flex items-center gap-1.5 shadow-[0_0_14px_rgba(239,68,68,0.2)] transition-colors"
            >
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500" />
              </span>
              <Radio className="w-3 h-3" />
              <span className="max-w-[160px] truncate">
                {t("app.liveMicPill", { app: appCaptureStatus.app_name || "" })}
              </span>
              <X className="w-3 h-3 opacity-80" />
            </button>
          )}

          {activeVoiceCount > 0 && (
            <button
              type="button"
              onClick={handleStopAll}
              title={t("app.stopAllTitle", {
                hotkey: effectiveSettings.stop_all_hotkey,
              })}
              className="h-7 px-2.5 rounded-lg bg-red-500/12 hover:bg-red-500/20 border border-red-500/35 text-red-400 text-[11px] font-semibold flex items-center gap-1.5 transition-colors"
            >
              <Square className="w-2.5 h-2.5 fill-current" />
              <span>{t("app.stopAll", { count: activeVoiceCount })}</span>
              <kbd className="hidden sm:inline px-1 py-[1px] rounded bg-black/30 text-[9px] font-mono text-red-300">
                {formatHotkeyCompact(effectiveSettings.stop_all_hotkey)}
              </kbd>
            </button>
          )}
        </div>
      </header>

      {/* Main Workspace: Sidebar + Content */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Sidebar
          sounds={sounds}
          collections={collections}
          settings={effectiveSettings}
          onUpdateSettings={handleUpdateSettings}
          onCreateCollection={handleCreateCollection}
          onTriggerImportFiles={handleTriggerImportFiles}
          onStopAll={handleStopAll}
        />

        <main
          key={activeTab}
          className="view-enter flex-1 flex min-w-0 min-h-0 overflow-hidden bg-app-bg"
        >
          {activeTab === "app_bridge" ? (
            <AppAudioBridgeView
              settings={effectiveSettings}
              outputDeviceName={outputLabel}
              isVbCableActive={isVbCable}
              onUpdateSettings={handleUpdateSettings}
            />
          ) : activeTab === "downloader" ? (
            <MediaDownloaderView
              libraryPath={effectiveSettings.library_path}
              onSoundImported={handleInvalidateSounds}
              onPlaySound={handlePlayToggle}
            />
          ) : activeTab === "editor" ? (
            <WaveformEditorView
              sounds={sounds}
              onExportSuccess={() => {
                queryClient.invalidateQueries({ queryKey: ["sounds"] });
              }}
            />
          ) : activeTab === "tutorial" ? (
            <TutorialView />
          ) : activeTab === "about" ? (
            <AboutTermsView />
          ) : activeTab === "settings" ? (
            <SettingsView
              settings={effectiveSettings}
              sounds={sounds}
              onUpdateSettings={handleUpdateSettings}
              onSetSoundHotkey={handleSetSoundHotkey}
              onLibraryFolderChanged={() => {
                queryClient.invalidateQueries({ queryKey: ["sounds"] });
              }}
            />
          ) : (
            <LibraryView
              sounds={sounds}
              collections={collections}
              outputDeviceName={outputLabel}
              isVbCableActive={isVbCable}
              stopAllHotkey={effectiveSettings.stop_all_hotkey}
              onPlayToggle={handlePlayToggle}
              onStopSound={handleStopSound}
              onToggleFavorite={handleToggleFavorite}
              onSetSoundHotkey={handleSetSoundHotkey}
              onChangeGainAndSpeed={handleChangeGainAndSpeed}
              onRenameSound={handleRenameSound}
              onRemoveFromLibrary={handleRemoveFromLibrary}
              onDeletePermanently={handleDeletePermanently}
              onOpenLocation={apiOpenSoundFileLocation}
              onReorderCustom={handleReorderCustom}
              onCreateCollection={handleCreateCollection}
              onToggleCollection={handleToggleCollection}
              onAddSoundFiles={handleTriggerImportFiles}
              onSeedSamplePack={handleSeedSamplePack}
            />
          )}
        </main>
      </div>

      {/* Toast Notifications (swipe sideways or click X to dismiss) */}
      <ToastStack
        notifications={notifications}
        onDismiss={dismissNotification}
      />
    </div>
  );
};
