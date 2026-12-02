import React, { useEffect, useRef, useState } from "react";
import {
  Search,
  LayoutGrid,
  List,
  Plus,
  X,
  ArrowUpDown,
  ChevronDown,
  Star,
  Library,
  Zap,
  FolderOpen,
  Check,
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

const sorts: { value: SortMode; label: string }[] = [
  { value: "custom_order", label: "Custom order" },
  { value: "name_asc", label: "Name: A → Z" },
  { value: "name_desc", label: "Name: Z → A" },
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "duration_asc", label: "Shortest first" },
  { value: "duration_desc", label: "Longest first" },
  { value: "most_played", label: "Most played" },
];

export const LibraryHeader: React.FC<LibraryHeaderProps> = ({
  title,
  totalCount,
  outputDeviceName,
  isVbCableActive,
  onAddSoundFiles,
  onOpenFolderSettings,
}) => {
  const {
    activeTab,
    searchQuery,
    sortMode,
    viewMode,
    setActiveTab,
    setSearchQuery,
    setSortMode,
    setViewMode,
  } = useSoundpadStore();

  const searchRef = useRef<HTMLInputElement>(null);
  const sortRef = useRef<HTMLDivElement>(null);
  const [sortOpen, setSortOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!sortOpen) return;
    const onClickOutside = (e: MouseEvent) => {
      if (!sortRef.current?.contains(e.target as Node)) {
        setSortOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSortOpen(false);
    };
    document.addEventListener("mousedown", onClickOutside);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onClickOutside);
      document.removeEventListener("keydown", onEsc);
    };
  }, [sortOpen]);

  const currentSortLabel =
    sorts.find((s) => s.value === sortMode)?.label || "Custom order";

  const isDefaultBoard = activeTab === "all_sounds";

  return (
    <header className="px-6 pt-5 pb-3 shrink-0 select-none">
      {/* Main Toolbar Row */}
      <div className="flex flex-wrap items-center gap-2.5">
        {/* Title + Count Pill */}
        <div className="flex items-center gap-3 mr-1">
          {isDefaultBoard ? (
            <h1 className="text-[16px] font-black tracking-[0.06em] leading-[1.05] text-app-text uppercase">
              SOUND
              <br />
              BOARD
            </h1>
          ) : (
            <h1 className="text-[17px] font-black tracking-[0.04em] leading-tight text-app-text uppercase max-w-[180px] truncate">
              {title}
            </h1>
          )}

          <span className="px-2.5 py-1 rounded-full bg-app-card border border-app-border text-[11px] font-medium text-app-muted leading-none text-center tabular-nums">
            {totalCount} {totalCount === 1 ? "sound" : "sounds"}
          </span>
        </div>

        {/* Search Input */}
        <div className="relative flex-1 min-w-[165px] max-w-[260px]">
          <Search className="w-3.5 h-3.5 text-app-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchRef}
            type="text"
            aria-label="Search sounds"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search sounds..."
            className="w-full h-9 pl-9 pr-7 rounded-xl bg-app-inset border border-app-border focus:border-app-accent/60 text-xs text-app-text placeholder:text-app-subtle focus:outline-none transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-app-subtle hover:text-app-text"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="hidden lg:block h-5 w-px bg-app-border mx-0.5" />

        {/* Sort Dropdown */}
        <div ref={sortRef} className="relative flex items-center gap-2">
          <ArrowUpDown className="w-3.5 h-3.5 text-app-subtle hidden sm:block shrink-0" />
          <button
            type="button"
            onClick={() => setSortOpen((v) => !v)}
            aria-haspopup="listbox"
            aria-expanded={sortOpen}
            className="h-9 px-3 rounded-xl bg-app-inset hover:bg-app-card border border-app-border hover:border-app-border-strong text-xs font-medium text-app-text flex items-center gap-2.5 transition-colors"
          >
            <span className="whitespace-nowrap">{currentSortLabel}</span>
            <ChevronDown className="w-3.5 h-3.5 text-app-subtle" />
          </button>

          {sortOpen && (
            <div
              role="listbox"
              className="absolute left-0 top-11 w-48 rounded-xl bg-app-card border border-app-border-strong shadow-popover py-1.5 z-50"
            >
              {sorts.map((s) => {
                const active = s.value === sortMode;
                return (
                  <button
                    key={s.value}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => {
                      setSortMode(s.value);
                      setSortOpen(false);
                    }}
                    className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between transition-colors ${
                      active
                        ? "bg-app-accent/12 text-app-accent font-semibold"
                        : "text-app-text hover:bg-app-hover"
                    }`}
                  >
                    <span>{s.label}</span>
                    {active && <Check className="w-3.5 h-3.5 text-app-accent" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="hidden lg:block h-5 w-px bg-app-border mx-0.5" />

        {/* View Switcher (Grid / List) */}
        <div
          role="group"
          aria-label="View mode"
          className="h-9 p-1 rounded-xl bg-app-inset border border-app-border flex items-center gap-0.5"
        >
          <button
            type="button"
            aria-label="Grid view"
            title="Grid view"
            aria-pressed={viewMode === "grid"}
            onClick={() => setViewMode("grid")}
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
              viewMode === "grid"
                ? "bg-app-hover text-app-text shadow-sm"
                : "text-app-subtle hover:text-app-text"
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="List view"
            title="List view"
            aria-pressed={viewMode === "list"}
            onClick={() => setViewMode("list")}
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
              viewMode === "list"
                ? "bg-app-hover text-app-text shadow-sm"
                : "text-app-subtle hover:text-app-text"
            }`}
          >
            <List className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Quick Filter Action Pills */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            title="Favorites"
            aria-label="Favorites"
            onClick={() =>
              setActiveTab(activeTab === "favorites" ? "all_sounds" : "favorites")
            }
            className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-all ${
              activeTab === "favorites"
                ? "bg-app-accent/14 border-app-accent/45 text-app-accent"
                : "bg-app-inset border-app-border text-app-subtle hover:text-app-text hover:border-app-border-strong"
            }`}
          >
            <Star
              className={`w-4 h-4 ${
                activeTab === "favorites" ? "fill-current" : ""
              }`}
            />
          </button>

          <button
            type="button"
            title="All Sounds"
            aria-label="All Sounds"
            onClick={() => setActiveTab("all_sounds")}
            className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-all ${
              activeTab === "all_sounds"
                ? "bg-app-accent/14 border-app-accent/45 text-app-accent shadow-[0_0_14px_rgba(163,230,53,0.12)]"
                : "bg-app-inset border-app-border text-app-subtle hover:text-app-text hover:border-app-border-strong"
            }`}
          >
            <Library className="w-4 h-4" />
          </button>

          <button
            type="button"
            title="Recent Sounds"
            aria-label="Recent Sounds"
            onClick={() =>
              setActiveTab(activeTab === "recent" ? "all_sounds" : "recent")
            }
            className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-all ${
              activeTab === "recent"
                ? "bg-app-accent/14 border-app-accent/45 text-app-accent"
                : "bg-app-inset border-app-border text-app-subtle hover:text-app-text hover:border-app-border-strong"
            }`}
          >
            <Zap className="w-4 h-4" />
          </button>

          <div className="hidden sm:block h-5 w-px bg-app-border mx-0.5" />

          <button
            type="button"
            title="Library folder & audio settings"
            aria-label="Library folder settings"
            onClick={onOpenFolderSettings}
            className="w-9 h-9 rounded-xl bg-app-inset border border-app-border hover:border-app-border-strong text-app-subtle hover:text-app-text flex items-center justify-center transition-colors"
          >
            <FolderOpen className="w-4 h-4" />
          </button>
        </div>

        {/* Primary Electric Lime CTA */}
        <button
          type="button"
          onClick={onAddSoundFiles}
          className="ml-auto h-10 px-4 rounded-xl bg-app-accent-bright hover:brightness-105 active:scale-[0.98] text-[#090c05] font-extrabold text-xs tracking-[0.06em] uppercase flex items-center gap-1.5 shadow-lime shrink-0 transition-all"
        >
          <Plus className="w-4 h-4 stroke-[2.6]" />
          <span>ADD SOUND</span>
        </button>
      </div>

      {/* Sub-header Output Status Line */}
      <div className="mt-3 flex items-center">
        <button
          type="button"
          onClick={onOpenFolderSettings}
          title="Configure audio output device"
          className="inline-flex items-center gap-2 text-[11px] font-medium text-app-subtle hover:text-app-muted transition-colors"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              isVbCableActive
                ? "bg-app-accent shadow-lime-sm"
                : "bg-app-amber"
            }`}
          />
          <span className="truncate">Output: {outputDeviceName}</span>
        </button>
      </div>
    </header>
  );
};
