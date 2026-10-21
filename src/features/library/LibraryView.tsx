import React, { useMemo, useState } from "react";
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
import { SoundCard } from "@/components/audio/SoundCard";
import { LibraryHeader } from "@/components/layout/LibraryHeader";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import { CollectionRecord, SoundRecord } from "@/types/soundpad";
import { normalizeSearchText } from "@/utils/format";

interface LibraryViewProps {
  sounds: SoundRecord[];
  collections: CollectionRecord[];
  outputDeviceName: string;
  isVbCableActive: boolean;
  onPlayToggle: (sound: SoundRecord) => void;
  onStopSound: (soundId: string) => void;
  onToggleFavorite: (sound: SoundRecord) => void;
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
  onPlayToggle,
  onStopSound,
  onToggleFavorite,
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
  const {
    activeTab,
    selectedCollectionId,
    selectedSoundId,
    searchQuery,
    sortMode,
    viewMode,
    expandedCardIds,
    activeVoices,
    setSelectedSoundId,
    toggleCardControls,
    openInEditor,
    setActiveTab,
    setSearchQuery,
  } = useSoundpadStore();

  const [soundPendingDelete, setSoundPendingDelete] =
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
    if (activeTab === "recent") {
      return [...sounds]
        .sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        )
        .slice(0, 20);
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
          a.title.localeCompare(b.title, "pt-BR", { sensitivity: "base" })
        );
      case "name_desc":
        return copy.sort((a, b) =>
          b.title.localeCompare(a.title, "pt-BR", { sensitivity: "base" })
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
  }, [searchedSounds, sortMode]);

  const headerTitle = useMemo(() => {
    if (activeTab === "favorites") return "Favoritos";
    if (activeTab === "recent") return "Recentes";
    if (activeTab === "collection" && activeCollection)
      return activeCollection.name;
    return "Sampler Deck";
  }, [activeTab, activeCollection]);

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
        onOpenFolderSettings={() => setActiveTab("settings")}
      />

      <div className="flex-1 overflow-y-auto p-6">
        {displayedSounds.length === 0 ? (
          <div className="h-full min-h-[340px] flex flex-col items-center justify-center text-center max-w-md mx-auto select-none">
            {searchQuery ? (
              <div className="p-8 rounded-3xl bg-app-surface/70 border border-app-border w-full flex flex-col items-center">
                <SearchX className="w-8 h-8 text-cyan-400 mb-3" />
                <h3 className="text-sm font-bold text-app-text">
                  Nenhum Pad encontrado para "{searchQuery}"
                </h3>
                <button
                  onClick={() => setSearchQuery("")}
                  className="mt-4 h-8 px-4 rounded-xl bg-app-card hover:bg-app-hover border border-app-border text-xs font-bold text-cyan-300"
                >
                  Limpar Filtro
                </button>
              </div>
            ) : activeTab === "favorites" ? (
              <div className="p-8 rounded-3xl bg-app-surface/70 border border-app-border w-full flex flex-col items-center">
                <Star className="w-8 h-8 text-violet-400 mb-3" />
                <h3 className="text-sm font-bold text-app-text">
                  Nenhum Pad marcado como Favorito
                </h3>
                <p className="mt-1 text-xs text-app-muted">
                  Clique no ícone de estrela em qualquer Pad para fixá-lo aqui.
                </p>
                <button
                  onClick={() => setActiveTab("all_sounds")}
                  className="mt-4 h-8 px-4 rounded-xl bg-app-card border border-app-border text-xs font-bold text-app-text"
                >
                  Voltar ao Sampler Deck
                </button>
              </div>
            ) : (
              <div className="p-8 rounded-3xl bg-app-surface/70 border border-app-border w-full flex flex-col items-center">
                <Disc3 className="w-10 h-10 text-cyan-400 mb-3" />
                <h3 className="text-base font-extrabold text-app-text">
                  Sampler Deck Vazio
                </h3>
                <p className="mt-1 text-xs text-app-muted">
                  Importe arquivos de áudio ou gere o pacote de estúdio WAV PCM.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <button
                    onClick={onAddSoundFiles}
                    className="h-9 px-4 rounded-xl bg-gradient-to-r from-cyan-500 to-violet-600 text-white font-bold text-xs flex items-center gap-1.5 shadow-cyan"
                  >
                    <Plus className="w-4 h-4" />
                    Importar Arquivos
                  </button>
                  <button
                    onClick={() => setActiveTab("downloader")}
                    className="h-9 px-4 rounded-xl bg-app-card border border-app-border text-xs font-bold text-app-text flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-cyan-400" />
                    Importar de URL
                  </button>
                  <button
                    onClick={onSeedSamplePack}
                    className="h-9 px-4 rounded-xl bg-app-card border border-app-border text-xs font-bold text-violet-300 flex items-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Carregar Pack WAV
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
              items={displayedSounds.map((s) => s.id)}
              strategy={
                viewMode === "grid"
                  ? rectSortingStrategy
                  : verticalListSortingStrategy
              }
            >
              <div
                className={
                  viewMode === "grid"
                    ? "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-3.5 items-start"
                    : "flex flex-col gap-2.5 max-w-5xl mx-auto"
                }
              >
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
                    onRename={onRenameSound}
                    onRemoveFromLibrary={(s) => onRemoveFromLibrary(s.id)}
                    onDeletePermanently={(s) => setSoundPendingDelete(s)}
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
        title="Mover arquivo para a Lixeira?"
        description={
          soundPendingDelete
            ? `Tem certeza que deseja excluir "${soundPendingDelete.title}" do disco? Para apenas tirá-lo do Soundpad sem apagar o arquivo do computador, clique em "Apenas Remover da Biblioteca".`
            : ""
        }
        confirmLabel="Mover para a Lixeira"
        secondaryActionLabel="Apenas Remover da Biblioteca"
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
    </div>
  );
};
