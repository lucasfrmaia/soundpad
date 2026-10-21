import React, { useEffect, useRef, useState } from "react";
import {
  Search,
  ArrowUpDown,
  LayoutGrid,
  List,
  Plus,
  X,
  Check,
  ChevronDown,
  FolderPlus,
  Star,
  Clock,
  Disc3,
} from "lucide-react";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import { CollectionRecord, SortMode } from "@/types/soundpad";

interface LibraryHeaderProps {
  title: string;
  totalCount: number;
  collections?: CollectionRecord[];
  outputDeviceName: string;
  isVbCableActive: boolean;
  onAddSoundFiles: () => void;
  onCreateCollection?: (name: string) => Promise<void>;
  onOpenFolderSettings: () => void;
}

const SORT_OPTIONS: { value: SortMode; label: string; badge: string }[] = [
  { value: "custom_order", label: "Ordem Manual (Drag)", badge: "Livre" },
  { value: "name_asc", label: "Nome (A → Z)", badge: "ABC" },
  { value: "name_desc", label: "Nome (Z → A)", badge: "ZYX" },
  { value: "newest", label: "Mais Recentes", badge: "Novo" },
  { value: "oldest", label: "Mais Antigos", badge: "Antigo" },
  { value: "duration_asc", label: "Menor Duração", badge: "Curto" },
  { value: "duration_desc", label: "Maior Duração", badge: "Longo" },
  { value: "most_played", label: "Mais Tocados", badge: "Hot" },
];

export const LibraryHeader: React.FC<LibraryHeaderProps> = ({
  totalCount,
  collections = [],
  onCreateCollection,
}) => {
  const {
    activeTab,
    selectedCollectionId,
    searchQuery,
    sortMode,
    viewMode,
    setActiveTab,
    setSearchQuery,
    setSortMode,
    setViewMode,
  } = useSoundpadStore();

  const [sortDropdownOpen, setSortDropdownOpen] = useState(false);
  const [creatingCol, setCreatingCol] = useState(false);
  const [newColName, setNewColName] = useState("");
  const sortRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!sortDropdownOpen) return;
    const onClickOutside = (e: MouseEvent) => {
      if (sortRef.current && !sortRef.current.contains(e.target as Node)) {
        setSortDropdownOpen(false);
      }
    };
    window.addEventListener("mousedown", onClickOutside);
    return () => window.removeEventListener("mousedown", onClickOutside);
  }, [sortDropdownOpen]);

  const handleCreateCol = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName.trim() || !onCreateCollection) return;
    await onCreateCollection(newColName.trim());
    setNewColName("");
    setCreatingCol(false);
  };

  const currentSort =
    SORT_OPTIONS.find((o) => o.value === sortMode) || SORT_OPTIONS[0];

  return (
    <div className="px-6 py-3 bg-app-surface/50 border-b border-app-border flex flex-wrap items-center justify-between gap-3 shrink-0 z-20 select-none">
      {/* Left: Category & Collection Filter Ribbon */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          onClick={() => setActiveTab("all_sounds")}
          className={`h-8 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all ${
            activeTab === "all_sounds"
              ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/40"
              : "bg-app-card/60 text-app-muted hover:text-app-text border-app-border"
          }`}
        >
          <Disc3 className="w-3.5 h-3.5" />
          <span>Todos</span>
          <span className="font-mono text-[10px] opacity-75">({totalCount})</span>
        </button>

        <button
          onClick={() => setActiveTab("favorites")}
          className={`h-8 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all ${
            activeTab === "favorites"
              ? "bg-violet-500/15 text-violet-300 border-violet-500/40"
              : "bg-app-card/60 text-app-muted hover:text-app-text border-app-border"
          }`}
        >
          <Star className="w-3.5 h-3.5" />
          <span>Favoritos</span>
        </button>

        <button
          onClick={() => setActiveTab("recent")}
          className={`h-8 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all ${
            activeTab === "recent"
              ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/40"
              : "bg-app-card/60 text-app-muted hover:text-app-text border-app-border"
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          <span>Recentes</span>
        </button>

        <div className="h-4 w-px bg-app-border mx-1" />

        {/* Custom Collection Pills */}
        {collections.map((col) => {
          const isSelected =
            activeTab === "collection" && selectedCollectionId === col.id;
          return (
            <button
              key={col.id}
              onClick={() => setActiveTab("collection", col.id)}
              className={`h-8 px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-all ${
                isSelected
                  ? "bg-violet-500/20 text-violet-300 border-violet-400/50"
                  : "bg-app-card/60 text-app-muted hover:text-app-text border-app-border"
              }`}
            >
              <span>{col.name}</span>
              <span className="font-mono text-[10px] opacity-70">
                {col.sound_ids.length}
              </span>
            </button>
          );
        })}

        {creatingCol ? (
          <form onSubmit={handleCreateCol} className="flex items-center gap-1">
            <input
              type="text"
              value={newColName}
              onChange={(e) => setNewColName(e.target.value)}
              placeholder="Nome da coleção..."
              autoFocus
              className="h-8 w-36 px-2.5 rounded-xl bg-app-bg border border-cyan-400 text-xs text-app-text focus:outline-none"
            />
            <button
              type="submit"
              className="h-8 px-2 rounded-xl bg-cyan-500 text-black font-bold text-xs"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setCreatingCol(false)}
              className="h-8 px-2 rounded-xl bg-app-card text-app-muted"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </form>
        ) : (
          <button
            onClick={() => setCreatingCol(true)}
            className="h-8 px-2.5 rounded-xl bg-app-card/40 hover:bg-app-card border border-dashed border-app-border-strong text-xs font-medium text-app-muted hover:text-cyan-400 flex items-center gap-1 transition-colors"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>+ Coleção</span>
          </button>
        )}
      </div>

      {/* Right: Search + Sort + View Mode */}
      <div className="flex items-center gap-2">
        <div className="relative w-52 sm:w-64">
          <Search className="w-3.5 h-3.5 text-app-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filtrar pads (Ctrl+F)..."
            className="w-full h-8 pl-8 pr-7 rounded-xl bg-app-card border border-app-border focus:border-cyan-400 text-xs text-app-text placeholder:text-app-subtle focus:outline-none transition-colors"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-app-muted hover:text-app-text"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Custom Sort Menu */}
        <div className="relative" ref={sortRef}>
          <button
            onClick={() => setSortDropdownOpen((v) => !v)}
            className="h-8 px-3 rounded-xl bg-app-card hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden sm:inline">{currentSort.label}</span>
            <ChevronDown className="w-3.5 h-3.5 text-app-subtle" />
          </button>

          {sortDropdownOpen && (
            <div className="absolute right-0 top-10 w-60 rounded-2xl bg-app-card border border-app-border-strong shadow-glass py-1.5 z-50">
              {SORT_OPTIONS.map((opt) => {
                const selected = opt.value === sortMode;
                return (
                  <button
                    key={opt.value}
                    onClick={() => {
                      setSortMode(opt.value);
                      setSortDropdownOpen(false);
                    }}
                    className={`w-full px-3.5 py-2 flex items-center justify-between text-xs transition-colors ${
                      selected
                        ? "bg-cyan-500/15 text-cyan-300 font-bold"
                        : "text-app-text hover:bg-app-hover"
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span className="text-[10px] font-mono text-app-subtle">
                      {opt.badge}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* View Mode Switcher */}
        <div className="h-8 p-0.5 rounded-xl bg-app-card border border-app-border flex items-center">
          <button
            onClick={() => setViewMode("grid")}
            title="Matriz de Pads"
            className={`h-full px-2 rounded-lg flex items-center justify-center transition-all ${
              viewMode === "grid"
                ? "bg-cyan-500/20 text-cyan-300"
                : "text-app-muted hover:text-app-text"
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setViewMode("list")}
            title="Lista de Faixas"
            className={`h-full px-2 rounded-lg flex items-center justify-center transition-all ${
              viewMode === "list"
                ? "bg-cyan-500/20 text-cyan-300"
                : "text-app-muted hover:text-app-text"
            }`}
          >
            <List className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
