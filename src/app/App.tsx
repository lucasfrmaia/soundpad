import React, { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";
import { Sidebar } from "@/components/layout/Sidebar";
import { GlobalPlayerBar } from "@/components/layout/GlobalPlayerBar";
import { OnboardingModal } from "@/components/audio/OnboardingModal";
import { LibraryView } from "@/features/library/LibraryView";
import { MediaDownloaderView } from "@/features/downloads/MediaDownloaderView";
import { WaveformEditorView } from "@/features/editor/WaveformEditorView";
import { SettingsView } from "@/features/settings/SettingsView";
import { useEngineSyncAndShortcuts } from "@/hooks/useGlobalShortcuts";
import {
  apiCreateCollection,
  apiDeleteSoundPermanently,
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
  apiStopAllSounds,
  apiStopSound,
  apiToggleFavorite,
  apiTogglePauseSound,
  apiToggleSoundCollection,
  apiUpdateSettings,
  apiUpdateSoundGainAndSpeed,
  isTauriRuntime,
} from "@/services/soundpadApi";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import { AppSettings, SoundRecord } from "@/types/soundpad";

export const App: React.FC = () => {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const {
    activeTab,
    activeVoices,
    activeOutputDevice,
    notifications,
    dismissNotification,
    pushNotification,
  } = useSoundpadStore();

  const { data: settings } = useQuery({
    queryKey: ["settings"],
    queryFn: apiGetSettings,
  });

  const { data: sounds = [] } = useQuery({
    queryKey: ["sounds"],
    queryFn: apiListLibrarySounds,
  });

  const { data: collections = [] } = useQuery({
    queryKey: ["collections"],
    queryFn: apiListCollections,
  });

  useEngineSyncAndShortcuts(settings, sounds);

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
    await apiUpdateSettings(next);
    queryClient.setQueryData(["settings"], next);
  };

  const handleTriggerImportFiles = async () => {
    if (isTauriRuntime()) {
      try {
        const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
        const selected = await openDialog({
          multiple: true,
          title: "Importar Arquivos de Áudio para o Soundpad",
          filters: [
            {
              name: "Arquivos de Áudio",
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
            title: `${imported.length} arquivo(s) importado(s)`,
          });
        }
      } catch (err) {
        pushNotification({
          type: "error",
          title: "Erro ao importar arquivos",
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
        title: `${imported.length} áudio(s) importado(s) com sucesso!`,
      });
    } catch (err) {
      pushNotification({
        type: "error",
        title: "Formato não suportado ou falha ao decodificar",
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      e.target.value = "";
    }
  };

  const handlePlayToggle = async (sound: SoundRecord) => {
    try {
      const existingVoice = activeVoices[sound.id];
      if (existingVoice) {
        await apiTogglePauseSound(sound.id);
      } else {
        await apiPlaySound(sound.id);
      }
      queryClient.invalidateQueries({ queryKey: ["sounds"] });
    } catch (err) {
      pushNotification({
        type: "error",
        title: "Erro na reprodução",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleStopSound = async (soundId: string) => {
    await apiStopSound(soundId);
    queryClient.invalidateQueries({ queryKey: ["sounds"] });
  };

  const handleStopAll = async () => {
    await apiStopAllSounds();
    queryClient.invalidateQueries({ queryKey: ["sounds"] });
  };

  const handleToggleFavorite = async (sound: SoundRecord) => {
    await apiToggleFavorite(sound.id, !sound.is_favorite);
    queryClient.invalidateQueries({ queryKey: ["sounds"] });
  };

  const handleChangeGainAndSpeed = async (
    soundId: string,
    gain?: number,
    speed?: number
  ) => {
    await apiUpdateSoundGainAndSpeed(soundId, gain, speed);
    queryClient.invalidateQueries({ queryKey: ["sounds"] });
  };

  const handleRenameSound = async (soundId: string, newTitle: string) => {
    try {
      await apiRenameSoundItem(soundId, newTitle, true);
      queryClient.invalidateQueries({ queryKey: ["sounds"] });
      pushNotification({
        type: "success",
        title: "Áudio renomeado",
        message: newTitle,
      });
    } catch (err) {
      pushNotification({
        type: "error",
        title: "Falha ao renomear",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleRemoveFromLibrary = async (soundId: string) => {
    await apiRemoveSoundReference(soundId);
    queryClient.invalidateQueries({ queryKey: ["sounds"] });
    pushNotification({
      type: "info",
      title: "Removido da biblioteca",
      message: "O arquivo original foi mantido intacto no computador.",
    });
  };

  const handleDeletePermanently = async (soundId: string) => {
    try {
      await apiDeleteSoundPermanently(soundId);
      queryClient.invalidateQueries({ queryKey: ["sounds"] });
      pushNotification({
        type: "info",
        title: "Arquivo enviado para a Lixeira",
      });
    } catch (err) {
      pushNotification({
        type: "error",
        title: "Erro ao excluir arquivo",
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
      title: `Coleção "${name}" criada`,
    });
  };

  const handleToggleCollection = async (
    collectionId: string,
    soundId: string
  ) => {
    const added = await apiToggleSoundCollection(collectionId, soundId);
    queryClient.invalidateQueries({ queryKey: ["collections"] });
    pushNotification({
      type: "info",
      title: added ? "Adicionado à coleção" : "Removido da coleção",
    });
  };

  const handleSeedSamplePack = async () => {
    const folder =
      settings?.library_path || "C:\\Users\\Public\\Music\\AuraSoundpad";
    await apiSeedStarterAudioPack(folder);
    queryClient.invalidateQueries({ queryKey: ["sounds"] });
    pushNotification({
      type: "success",
      title: "Pacote de áudios reais WAV PCM carregado!",
    });
  };

  const effectiveSettings: AppSettings = settings || {
    theme: "dark",
    library_path: "C:\\Users\\Public\\Music\\AuraSoundpad",
    start_with_windows: false,
    minimize_to_tray: false,
    language: "pt-BR",
    output_device_name: "CABLE Input (VB-Audio Virtual Cable)",
    monitor_device_name: null,
    enable_local_monitoring: true,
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
    effectiveSettings.output_device_name ||
    activeOutputDevice ||
    "CABLE Input (VB-Audio Virtual Cable)";
  const isVbCable =
    outputLabel.toLowerCase().includes("cable") ||
    outputLabel.toLowerCase().includes("vb-audio");

  return (
    <div className="h-screen w-screen flex flex-col bg-app-bg text-app-text overflow-hidden">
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

      {/* Top Glass Navigation & Studio Command Bar */}
      <Sidebar
        sounds={sounds}
        collections={collections}
        settings={effectiveSettings}
        onUpdateSettings={handleUpdateSettings}
        onCreateCollection={handleCreateCollection}
        onTriggerImportFiles={handleTriggerImportFiles}
      />

      {/* Main Split Studio Console: Center Stage + Right Channel Strip Rack */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {activeTab === "downloader" ? (
          <MediaDownloaderView
            onSoundImported={() => {
              queryClient.invalidateQueries({ queryKey: ["sounds"] });
            }}
            onPlaySound={handlePlayToggle}
          />
        ) : activeTab === "editor" ? (
          <WaveformEditorView
            sounds={sounds}
            onExportSuccess={() => {
              queryClient.invalidateQueries({ queryKey: ["sounds"] });
            }}
          />
        ) : activeTab === "settings" ? (
          <SettingsView
            settings={effectiveSettings}
            onUpdateSettings={handleUpdateSettings}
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
            onPlayToggle={handlePlayToggle}
            onStopSound={handleStopSound}
            onToggleFavorite={handleToggleFavorite}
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

        {/* Right-Hand Live DSP Channel Strip & Master Bus Rack */}
        <GlobalPlayerBar
          settings={effectiveSettings}
          sounds={sounds}
          onUpdateSettings={handleUpdateSettings}
          onStopAll={handleStopAll}
          onPlayToggle={handlePlayToggle}
          onChangeGainAndSpeed={handleChangeGainAndSpeed}
        />
      </div>

      {/* Toast Notifications */}
      {notifications.length > 0 && (
        <div className="fixed bottom-6 left-6 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none">
          {notifications.map((n) => (
            <div
              key={n.id}
              className="pointer-events-auto p-3.5 rounded-2xl bg-app-card/95 backdrop-blur-md border border-cyan-500/40 shadow-glass flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                {n.type === "success" ? (
                  <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                ) : n.type === "error" ? (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                ) : (
                  <Info className="w-4 h-4 text-violet-400 shrink-0 mt-0.5" />
                )}
                <div className="text-xs">
                  <div className="font-bold text-app-text">{n.title}</div>
                  {n.message && (
                    <div className="text-app-muted mt-0.5">{n.message}</div>
                  )}
                </div>
              </div>
              <button
                onClick={() => dismissNotification(n.id)}
                className="text-app-muted hover:text-app-text"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
