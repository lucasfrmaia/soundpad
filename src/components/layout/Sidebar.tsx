import React, { useMemo, useState } from "react";
import {
  Mic,
  Radio,
  Clapperboard,
  Scissors,
  BookOpen,
  Info,
  Settings,
  Headphones,
  Library,
  Star,
  Folder,
  Plus,
  Search,
  Music,
  Check,
  X,
} from "lucide-react";
import { useI18n } from "@/i18n";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import { useUpdaterStore } from "@/stores/useUpdaterStore";
import { AppSettings, CollectionRecord, SoundRecord } from "@/types/soundpad";

interface SidebarProps {
  sounds: SoundRecord[];
  collections: CollectionRecord[];
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onCreateCollection: (name: string) => Promise<void>;
  onTriggerImportFiles: () => void;
  onStopAll: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  sounds,
  collections,
  onCreateCollection,
}) => {
  const { t } = useI18n();
  const activeTab = useSoundpadStore((s) => s.activeTab);
  const selectedCollectionId = useSoundpadStore((s) => s.selectedCollectionId);
  const appCaptureStatus = useSoundpadStore((s) => s.appCaptureStatus);
  const setActiveTab = useSoundpadStore((s) => s.setActiveTab);
  const pushNotification = useSoundpadStore((s) => s.pushNotification);
  const updaterStatus = useUpdaterStore((s) => s.status);
  const availableVersion = useUpdaterStore((s) => s.availableVersion);
  const hasAvailableUpdate =
    updaterStatus === "available" && Boolean(availableVersion);

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [collectionSearch, setCollectionSearch] = useState("");

  const isSoundsSection =
    activeTab === "all_sounds" ||
    activeTab === "favorites" ||
    activeTab === "collection";

  const favoritesCount = useMemo(
    () => sounds.filter((s) => s.is_favorite).length,
    [sounds]
  );

  const filteredCollections = useMemo(() => {
    const q = collectionSearch.trim().toLowerCase();
    if (!q) return collections;
    return collections.filter((c) => c.name.toLowerCase().includes(q));
  }, [collections, collectionSearch]);

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      await onCreateCollection(name.trim());
      setName("");
      setCreating(false);
    } catch {
      pushNotification({
        type: "error",
        title: t("sidebar.collectionCreateError"),
      });
    } finally {
      setSaving(false);
    }
  };

  const railItems = [
    {
      id: "sounds",
      label: t("nav.sounds"),
      icon: Mic,
      active: isSoundsSection,
      isLiveBadge: false,
      onClick: () => setActiveTab("all_sounds"),
    },
    {
      id: "app_bridge",
      label: t("nav.appMic"),
      icon: Radio,
      active: activeTab === "app_bridge",
      isLiveBadge: appCaptureStatus.active,
      onClick: () => setActiveTab("app_bridge"),
    },
    {
      id: "media",
      label: t("nav.media"),
      icon: Clapperboard,
      active: activeTab === "downloader",
      isLiveBadge: false,
      onClick: () => setActiveTab("downloader"),
    },
    {
      id: "audio",
      label: t("nav.audio"),
      icon: Scissors,
      active: activeTab === "editor",
      isLiveBadge: false,
      onClick: () => setActiveTab("editor"),
    },
    {
      id: "tutorial",
      label: t("nav.tutorial"),
      icon: BookOpen,
      active: activeTab === "tutorial",
      isLiveBadge: false,
      onClick: () => setActiveTab("tutorial"),
    },
  ];

  return (
    <div className="flex h-full shrink-0">
      {/* Column 1: Slim Icon Rail */}
      <nav
        aria-label={t("nav.mainAria")}
        className="w-[62px] h-full bg-app-rail border-r border-app-border flex flex-col items-center justify-between py-3 px-1.5 shrink-0"
      >
        <div className="flex flex-col items-center gap-2 w-full">
          {railItems.map((item) => {
            const Icon = item.icon;
            const isHighlighted = item.active;
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                title={
                  item.isLiveBadge && appCaptureStatus.app_name
                    ? t("nav.liveTooltip", { app: appCaptureStatus.app_name })
                    : item.label
                }
                aria-current={isHighlighted ? "page" : undefined}
                className={`relative w-[50px] py-2 rounded-xl flex flex-col items-center justify-center gap-1 border transition-all ${
                  item.isLiveBadge
                    ? "bg-red-500/15 border-red-500/65 text-red-400 shadow-[0_0_18px_rgba(239,68,68,0.28)]"
                    : isHighlighted
                      ? "bg-app-accent/12 border-app-accent/40 text-app-accent shadow-[0_0_16px_rgba(163,230,53,0.12)]"
                      : "bg-transparent border-transparent text-app-subtle hover:text-app-text hover:bg-app-hover/60"
                }`}
              >
                <span className="relative inline-flex items-center justify-center">
                  <Icon
                    className="w-[18px] h-[18px]"
                    strokeWidth={isHighlighted || item.isLiveBadge ? 2.2 : 1.8}
                  />
                  {item.isLiveBadge && (
                    <span
                      aria-label="Ativo"
                      className="absolute -top-1 -right-1.5 flex h-2.5 w-2.5"
                    >
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-85" />
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500 ring-2 ring-app-rail shadow-[0_0_8px_rgba(239,68,68,0.9)]" />
                    </span>
                  )}
                </span>
                <span
                  className={`text-[10px] leading-none font-medium tracking-tight ${
                    item.isLiveBadge
                      ? "text-red-400 font-bold"
                      : isHighlighted
                        ? "text-app-accent font-semibold"
                        : ""
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>

        {/* Bottom Rail Actions: About / Terms & Settings */}
        <div className="flex flex-col items-center gap-2 w-full">
          <button
            type="button"
            onClick={() => setActiveTab("about")}
            title={
              hasAvailableUpdate && availableVersion
                ? t("updater.navTooltipAvailable", { version: availableVersion })
                : t("nav.about")
            }
            aria-current={activeTab === "about" ? "page" : undefined}
            className={`relative w-[50px] py-2 rounded-xl flex flex-col items-center justify-center gap-1 border transition-all ${
              activeTab === "about"
                ? "bg-app-accent/12 border-app-accent/40 text-app-accent shadow-[0_0_16px_rgba(163,230,53,0.12)]"
                : "bg-transparent border-transparent text-app-subtle hover:text-app-text hover:bg-app-hover/60"
            }`}
          >
            <span className="relative inline-flex items-center justify-center">
              <Info
                className="w-[18px] h-[18px]"
                strokeWidth={activeTab === "about" ? 2.2 : 1.8}
              />
              {hasAvailableUpdate && (
                <span className="absolute -top-1 -right-1.5 flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-app-accent opacity-80" />
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-app-accent ring-2 ring-app-rail" />
                </span>
              )}
            </span>
            <span
              className={`text-[10px] leading-none font-medium tracking-tight ${
                activeTab === "about" ? "text-app-accent font-semibold" : ""
              }`}
            >
              {t("nav.about")}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("settings")}
            title={t("nav.settings")}
            aria-current={activeTab === "settings" ? "page" : undefined}
            className={`w-[50px] py-2 rounded-xl flex flex-col items-center justify-center gap-1 border transition-all ${
              activeTab === "settings"
                ? "bg-app-accent/12 border-app-accent/40 text-app-accent shadow-[0_0_16px_rgba(163,230,53,0.12)]"
                : "bg-transparent border-transparent text-app-subtle hover:text-app-text hover:bg-app-hover/60"
            }`}
          >
            <Settings
              className="w-[18px] h-[18px]"
              strokeWidth={activeTab === "settings" ? 2.2 : 1.8}
            />
            <span
              className={`text-[10px] leading-none font-medium tracking-tight ${
                activeTab === "settings" ? "text-app-accent font-semibold" : ""
              }`}
            >
              {t("nav.settings")}
            </span>
          </button>
        </div>
      </nav>

      {/* Column 2: Library & Collections Panel (Visible on Soundboard views) */}
      {isSoundsSection && (
        <aside
          aria-label={t("nav.libraryAria")}
          className="library-sidebar-panel w-[242px] h-full border-r border-app-border hidden md:flex flex-col shrink-0 overflow-hidden"
        >
          {/* Library Header */}
          <div className="px-4 pt-5 pb-4 flex items-center gap-3 shrink-0">
            <div className="w-9 h-9 rounded-xl bg-app-accent/12 border border-app-accent/30 flex items-center justify-center text-app-accent shadow-[0_0_18px_rgba(163,230,53,0.14)]">
              <Headphones className="w-[18px] h-[18px]" />
            </div>
            <span className="text-[15px] font-bold text-app-text tracking-tight">
              {t("sidebar.library")}
            </span>
          </div>

          {/* Primary Library Links */}
          <div className="px-3 space-y-1 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab("all_sounds")}
              aria-current={activeTab === "all_sounds" ? "page" : undefined}
              className={`relative w-full h-10 px-3 rounded-xl flex items-center gap-3 text-[13px] transition-all overflow-hidden ${
                activeTab === "all_sounds"
                  ? "bg-app-hover text-app-text font-semibold"
                  : "text-app-muted hover:text-app-text hover:bg-app-hover/50 font-medium"
              }`}
            >
              {activeTab === "all_sounds" && (
                <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-app-accent shadow-lime-sm" />
              )}
              <Library
                className={`w-4 h-4 shrink-0 ${
                  activeTab === "all_sounds" ? "text-app-accent" : "text-app-subtle"
                }`}
              />
              <span className="flex-1 text-left truncate">
                {t("sidebar.allSounds")}
              </span>
              <span
                className={`text-xs font-mono tabular-nums ${
                  activeTab === "all_sounds"
                    ? "text-app-text font-semibold"
                    : "text-app-subtle"
                }`}
              >
                {sounds.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("favorites")}
              aria-current={activeTab === "favorites" ? "page" : undefined}
              className={`relative w-full h-10 px-3 rounded-xl flex items-center gap-3 text-[13px] transition-all overflow-hidden ${
                activeTab === "favorites"
                  ? "bg-app-hover text-app-text font-semibold"
                  : "text-app-muted hover:text-app-text hover:bg-app-hover/50 font-medium"
              }`}
            >
              {activeTab === "favorites" && (
                <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-app-accent shadow-lime-sm" />
              )}
              <Star
                className={`w-4 h-4 shrink-0 ${
                  activeTab === "favorites"
                    ? "text-app-accent fill-current"
                    : "text-app-subtle"
                }`}
              />
              <span className="flex-1 text-left truncate">
                {t("sidebar.favorites")}
              </span>
              <span
                className={`text-xs font-mono tabular-nums ${
                  activeTab === "favorites"
                    ? "text-app-text font-semibold"
                    : "text-app-subtle"
                }`}
              >
                {favoritesCount}
              </span>
            </button>
          </div>

          {/* Collections Section */}
          <div className="mt-7 px-3 flex-1 flex flex-col min-h-0">
            <div className="px-1 flex items-center justify-between mb-2.5 shrink-0">
              <div className="flex items-center gap-2 text-[10px] font-bold tracking-[0.14em] text-app-muted uppercase">
                <Folder className="w-3.5 h-3.5 text-app-subtle" />
                <span>{t("sidebar.collections")}</span>
              </div>
              <button
                type="button"
                title={t("sidebar.createCollection")}
                aria-label={t("sidebar.createCollection")}
                onClick={() => setCreating((v) => !v)}
                className="w-6 h-6 rounded-md bg-app-card hover:bg-app-hover border border-app-border hover:border-app-accent/50 flex items-center justify-center text-app-muted hover:text-app-accent transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {creating && (
              <form
                onSubmit={handleCreateCollection}
                className="mb-2.5 flex items-center gap-1 p-1 rounded-lg bg-app-inset border border-app-accent/50 shrink-0"
              >
                <input
                  aria-label={t("sidebar.createCollection")}
                  autoFocus
                  placeholder={t("sidebar.collectionNamePlaceholder")}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={80}
                  className="min-w-0 flex-1 bg-transparent px-2 py-1 text-xs text-app-text placeholder:text-app-subtle focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={saving || !name.trim()}
                  aria-label={t("sidebar.saveCollection")}
                  className="p-1 rounded text-app-accent hover:bg-app-accent/15"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreating(false);
                    setName("");
                  }}
                  aria-label={t("sidebar.cancel")}
                  className="p-1 rounded text-app-muted hover:text-app-text hover:bg-app-hover"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            )}

            {/* Find Collection Input */}
            <div className="relative mb-3 shrink-0">
              <Search className="w-3.5 h-3.5 text-app-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={collectionSearch}
                onChange={(e) => setCollectionSearch(e.target.value)}
                placeholder={t("sidebar.findCollection")}
                aria-label={t("sidebar.findCollection")}
                className="w-full h-9 pl-8 pr-7 rounded-lg bg-app-inset border border-app-border focus:border-app-accent/50 text-xs text-app-text placeholder:text-app-subtle focus:outline-none transition-colors"
              />
              {collectionSearch && (
                <button
                  type="button"
                  onClick={() => setCollectionSearch("")}
                  aria-label={t("sidebar.clearCollectionSearch")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-app-subtle hover:text-app-text"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Collections List or Empty State */}
            <div className="flex-1 overflow-y-auto min-h-0 pb-4">
              {collections.length === 0 ? (
                <div className="pt-10 px-3 flex flex-col items-center text-center">
                  <Music
                    className="w-7 h-7 text-app-subtle/60 mb-2.5"
                    strokeWidth={1.6}
                  />
                  <p className="text-xs font-semibold text-app-muted">
                    {t("sidebar.noCollectionsTitle")}
                  </p>
                  <p className="text-[11px] text-app-subtle mt-1 leading-relaxed">
                    {t("sidebar.noCollectionsDesc")}
                  </p>
                </div>
              ) : filteredCollections.length === 0 ? (
                <div className="pt-8 px-3 text-center text-xs text-app-subtle">
                  {t("sidebar.noMatchingCollections")}
                </div>
              ) : (
                <div className="space-y-1">
                  {filteredCollections.map((col) => {
                    const isColActive =
                      activeTab === "collection" && selectedCollectionId === col.id;
                    return (
                      <button
                        key={col.id}
                        type="button"
                        onClick={() => setActiveTab("collection", col.id)}
                        aria-current={isColActive ? "page" : undefined}
                        className={`relative w-full h-9 px-3 rounded-xl flex items-center gap-2.5 text-xs transition-all overflow-hidden ${
                          isColActive
                            ? "bg-app-hover text-app-text font-semibold"
                            : "text-app-muted hover:text-app-text hover:bg-app-hover/50 font-medium"
                        }`}
                      >
                        {isColActive && (
                          <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-app-accent shadow-lime-sm" />
                        )}
                        <Folder
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isColActive ? "text-app-accent" : "text-app-subtle"
                          }`}
                        />
                        <span className="flex-1 text-left truncate">
                          {col.name}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-app-subtle">
                          {col.sound_ids.length}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </aside>
      )}
    </div>
  );
};
