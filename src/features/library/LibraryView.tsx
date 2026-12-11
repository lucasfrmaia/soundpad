import React, { useCallback, useMemo, useState } from "react";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import {
  Disc3,
  SearchX,
  Star,
  Plus,
  Download,
  Sparkles,
} from "lucide-react";
import { RenameSoundModal } from "@/components/audio/RenameSoundModal";
import { SoundCard } from "@/components/audio/SoundCard";
import { SoundHotkeyModal } from "@/components/audio/SoundHotkeyModal";
import { SoundInfoModal } from "@/components/audio/SoundInfoModal";
import { LibraryHeader } from "@/components/layout/LibraryHeader";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useI18n } from "@/i18n";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import { CollectionRecord, SoundRecord } from "@/types/soundpad";
import { normalizeSearchText } from "@/utils/format";

interface LibraryViewProps {
  sounds: SoundRecord[];
  collections: CollectionRecord[];
  outputDeviceName: string;
  isVbCableActive: boolean;
  stopAllHotkey: string;
  onPlayToggle: (sound: SoundRecord) => void;
  onStopSound: (soundId: string) => void;
  onToggleFavorite: (sound: SoundRecord) => void;
  onSetSoundHotkey: (soundId: string, hotkey: string | null) => Promise<void>;
  onChangeGainAndSpeed: (
    soundId: string,
    gain?: number,
    speed?: number
  ) => void;
  onRenameSound: (soundId: string, newTitle: string) => void;
  onRemoveFromLibrary: (soundId: string) => void;
  onDeletePermanently: (soundId: string) => void;
  onOpenLocation: (soundId: string) => void;
  onReorderCustom: (orderedIds: string[]) => void;
  onCreateCollection: (name: string) => Promise<void>;
  onToggleCollection: (collectionId: string, soundId: string) => void;
  onAddSoundFiles: () => void;
  onSeedSamplePack: () => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  sounds,
  collections,
  outputDeviceName,
  isVbCableActive,
  stopAllHotkey,
  onPlayToggle,
  onStopSound,
  onToggleFavorite,
  onSetSoundHotkey,
  onChangeGainAndSpeed,
  onRenameSound,
  onRemoveFromLibrary,
  onDeletePermanently,
  onOpenLocation,
  onReorderCustom,
  onCreateCollection,
  onToggleCollection,
  onAddSoundFiles,
  onSeedSamplePack,
}) => {
  const { t, locale } = useI18n();
  const activeTab = useSoundpadStore((s) => s.activeTab);
  const selectedCollectionId = useSoundpadStore((s) => s.selectedCollectionId);
  const selectedSoundId = useSoundpadStore((s) => s.selectedSoundId);
  const searchQuery = useSoundpadStore((s) => s.searchQuery);
  const sortMode = useSoundpadStore((s) => s.sortMode);
  const viewMode = useSoundpadStore((s) => s.viewMode);
  const expandedCardIds = useSoundpadStore((s) => s.expandedCardIds);
  const activeVoices = useSoundpadStore((s) => s.activeVoices);
  const setSelectedSoundId = useSoundpadStore((s) => s.setSelectedSoundId);
  const toggleCardControls = useSoundpadStore((s) => s.toggleCardControls);
  const openInEditor = useSoundpadStore((s) => s.openInEditor);
  const setActiveTab = useSoundpadStore((s) => s.setActiveTab);
  const openSettingsTab = useSoundpadStore((s) => s.openSettingsTab);
  const setSearchQuery = useSoundpadStore((s) => s.setSearchQuery);

  const [soundPendingDelete, setSoundPendingDelete] =
    useState<SoundRecord | null>(null);
  const [soundPendingRename, setSoundPendingRename] =
    useState<SoundRecord | null>(null);
  const [soundPendingHotkey, setSoundPendingHotkey] =
    useState<SoundRecord | null>(null);
  const [soundPendingInfo, setSoundPendingInfo] =
    useState<SoundRecord | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  );

  const activeCollection = useMemo(
    () => collections.find((c) => c.id === selectedCollectionId) || null,
    [collections, selectedCollectionId]
  );

  const sectionSounds = useMemo(() => {
    if (activeTab === "favorites") {
      return sounds.filter((s) => s.is_favorite);
    }
    if (activeTab === "collection" && activeCollection) {
      const idSet = new Set(activeCollection.sound_ids);
      return sounds.filter((s) => idSet.has(s.id));
    }
    return sounds;
  }, [sounds, activeTab, activeCollection]);

  const searchedSounds = useMemo(() => {
    const q = normalizeSearchText(searchQuery);
    if (!q) return sectionSounds;
    return sectionSounds.filter((s) =>
      normalizeSearchText(s.title).includes(q)
    );
  }, [sectionSounds, searchQuery]);

  const displayedSounds = useMemo(() => {
    const copy = [...searchedSounds];
    switch (sortMode) {
      case "name_asc":
        return copy.sort((a, b) =>
          a.title.localeCompare(b.title, locale, { sensitivity: "base" })
        );
      case "name_desc":
        return copy.sort((a, b) =>
          b.title.localeCompare(a.title, locale, { sensitivity: "base" })
        );
      case "newest":
        return copy.sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        );
      case "oldest":
        return copy.sort(
          (a, b) =>
            new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        );
      case "duration_asc":
        return copy.sort((a, b) => a.duration_ms - b.duration_ms);
      case "duration_desc":
        return copy.sort((a, b) => b.duration_ms - a.duration_ms);
      case "most_played":
        return copy.sort((a, b) => b.play_count - a.play_count);
      case "custom_order":
      default:
        return copy.sort((a, b) => a.custom_order - b.custom_order);
    }
  }, [searchedSounds, sortMode, locale]);

  const sortableIds = useMemo(
    () => displayedSounds.map((s) => s.id),
    [displayedSounds]
  );

  const handleRemoveSoundCard = useCallback(
    (s: SoundRecord) => onRemoveFromLibrary(s.id),
    [onRemoveFromLibrary]
  );

  const handleOpenSettings = useCallback(
    () => openSettingsTab("general"),
    [openSettingsTab]
  );

  const headerTitle = useMemo(() => {
    if (activeTab === "favorites") return t("sidebar.favorites");
    if (activeTab === "collection" && activeCollection)
      return activeCollection.name;
    return `${t("header.soundWord")} ${t("header.boardWord")}`;
  }, [activeTab, activeCollection, t]);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = displayedSounds.findIndex((s) => s.id === active.id);
    const newIndex = displayedSounds.findIndex((s) => s.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;

    const reordered = arrayMove(displayedSounds, oldIndex, newIndex);
    onReorderCustom(reordered.map((s) => s.id));
  };

  return (
    <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden bg-app-bg">
      <LibraryHeader
        title={headerTitle}
        totalCount={displayedSounds.length}
        collections={collections}
        outputDeviceName={outputDeviceName}
        isVbCableActive={isVbCableActive}
        onAddSoundFiles={onAddSoundFiles}
        onCreateCollection={onCreateCollection}
        onOpenFolderSettings={handleOpenSettings}
      />

      <div className="flex-1 overflow-y-auto px-6 pb-8 pt-1">
        {displayedSounds.length === 0 ? (
          <div className="h-full min-h-[340px] flex flex-col items-center justify-center text-center max-w-md mx-auto select-none">
            {searchQuery ? (
              <div className="p-8 rounded-2xl bg-app-card border border-app-border w-full flex flex-col items-center">
                <SearchX className="w-8 h-8 text-app-accent mb-3" />
                <h3 className="text-sm font-bold text-app-text">
                  {t("library.noSearchResults", { query: searchQuery })}
                </h3>
                <button
                  onClick={() => setSearchQuery("")}
                  className="mt-4 h-9 px-4 rounded-xl bg-app-hover hover:bg-app-border-strong border border-app-border text-xs font-bold text-app-text"
                >
                  {t("library.clearFilter")}
                </button>
              </div>
            ) : activeTab === "favorites" ? (
              <div className="p-8 rounded-2xl bg-app-card border border-app-border w-full flex flex-col items-center">
                <Star className="w-8 h-8 text-app-accent mb-3" />
                <h3 className="text-sm font-bold text-app-text">
                  {t("library.noFavoritesTitle")}
                </h3>
                <p className="mt-1 text-xs text-app-muted">
                  {t("library.noFavoritesDesc")}
                </p>
                <button
                  onClick={() => setActiveTab("all_sounds")}
                  className="mt-4 h-9 px-4 rounded-xl bg-app-hover border border-app-border text-xs font-bold text-app-text"
                >
                  {t("library.backToAll")}
                </button>
              </div>
            ) : (
              <div className="p-8 rounded-2xl bg-app-card border border-app-border w-full flex flex-col items-center">
                <div className="w-12 h-12 rounded-2xl bg-app-accent/12 border border-app-accent/30 flex items-center justify-center text-app-accent mb-3.5">
                  <Disc3 className="w-6 h-6" />
                </div>
                <h3 className="text-base font-extrabold text-app-text">
                  {t("library.emptyTitle")}
                </h3>
                <p className="mt-1 text-xs text-app-muted">
                  {t("library.emptyDesc")}
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <button
                    onClick={onAddSoundFiles}
                    className="h-9 px-4 rounded-xl bg-app-accent-bright hover:brightness-105 text-[#090c05] font-extrabold text-xs flex items-center gap-1.5 shadow-lime"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5]" />
                    {t("header.addSound")}
                  </button>
                  <button
                    onClick={() => setActiveTab("downloader")}
                    className="h-9 px-4 rounded-xl bg-app-inset hover:bg-app-hover border border-app-border text-xs font-bold text-app-text flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-app-accent" />
                    {t("library.importUrl")}
                  </button>
                  <button
                    onClick={onSeedSamplePack}
                    className="h-9 px-4 rounded-xl bg-app-inset hover:bg-app-hover border border-app-border text-xs font-bold text-app-text flex items-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-app-accent" />
                    {t("library.loadSamplePack")}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={sortableIds}
              strategy={
                viewMode === "grid"
                  ? rectSortingStrategy
                  : verticalListSortingStrategy
              }
            >
              <div className={viewMode === "grid" ? "sound-grid" : "sound-list"}>
                {displayedSounds.map((sound, idx) => (
                  <SoundCard
                    key={sound.id}
                    index={idx}
                    sound={sound}
                    viewMode={viewMode}
                    isCustomOrder={sortMode === "custom_order" && !searchQuery}
                    isExpanded={Boolean(expandedCardIds[sound.id])}
                    isSelected={selectedSoundId === sound.id}
                    activeVoice={activeVoices[sound.id]}
                    collections={collections}
                    onSelect={setSelectedSoundId}
                    onPlayToggle={onPlayToggle}
                    onStop={onStopSound}
                    onToggleFavorite={onToggleFavorite}
                    onToggleExpandControls={toggleCardControls}
                    onChangeGainAndSpeed={onChangeGainAndSpeed}
                    onEditInWaveform={openInEditor}
                    onRequestHotkey={setSoundPendingHotkey}
                    onRequestRename={setSoundPendingRename}
                    onShowInfo={setSoundPendingInfo}
                    onRemoveFromLibrary={handleRemoveSoundCard}
                    onDeletePermanently={setSoundPendingDelete}
                    onOpenLocation={onOpenLocation}
                    onToggleCollection={onToggleCollection}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(soundPendingDelete)}
        title={t("library.deleteTitle")}
        description={
          soundPendingDelete
            ? t("library.deleteDesc", { title: soundPendingDelete.title })
            : ""
        }
        confirmLabel={t("library.deleteConfirm")}
        secondaryActionLabel={t("library.deleteSecondary")}
        variant="danger"
        onConfirm={() => {
          if (soundPendingDelete) {
            onDeletePermanently(soundPendingDelete.id);
            setSoundPendingDelete(null);
          }
        }}
        onSecondaryAction={() => {
          if (soundPendingDelete) {
            onRemoveFromLibrary(soundPendingDelete.id);
            setSoundPendingDelete(null);
          }
        }}
        onCancel={() => setSoundPendingDelete(null)}
      />

      <RenameSoundModal
        sound={soundPendingRename}
        onConfirm={onRenameSound}
        onCancel={() => setSoundPendingRename(null)}
      />

      <SoundHotkeyModal
        sound={soundPendingHotkey}
        allSounds={sounds}
        stopAllHotkey={stopAllHotkey}
        onSave={onSetSoundHotkey}
        onClose={() => setSoundPendingHotkey(null)}
      />

      <SoundInfoModal
        sound={soundPendingInfo}
        collections={collections}
        onOpenLocation={onOpenLocation}
        onClose={() => setSoundPendingInfo(null)}
      />
    </div>
  );
};
