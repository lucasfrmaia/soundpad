import React from "react";
import {
  Disc3,
  Star,
  Clock,
  Upload,
  Download,
  AudioWaveform,
  Settings2,
  Radio,
  Sun,
  Moon,
  Waves,
} from "lucide-react";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import { AppSettings, CollectionRecord, SoundRecord } from "@/types/soundpad";

interface SidebarProps {
  sounds: SoundRecord[];
  collections: CollectionRecord[];
  settings?: AppSettings;
  onUpdateSettings?: (next: AppSettings) => void;
  onCreateCollection: (name: string) => Promise<void>;
  onTriggerImportFiles: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  sounds,
  settings,
  onUpdateSettings,
  onTriggerImportFiles,
}) => {
  const { activeTab, activeOutputDevice, setActiveTab } = useSoundpadStore();

  const favoriteCount = sounds.filter((s) => s.is_favorite).length;
  const isVbCable =
    activeOutputDevice.toLowerCase().includes("cable") ||
    activeOutputDevice.toLowerCase().includes("vb-audio");

  const toggleTheme = () => {
    if (!settings || !onUpdateSettings) return;
    onUpdateSettings({
      ...settings,
      theme: settings.theme === "light" ? "dark" : "light",
    });
  };

  return (
    <header className="h-16 px-6 bg-app-surface/90 backdrop-blur-xl border-b border-app-border flex items-center justify-between gap-4 shrink-0 z-30 select-none">
      {/* Left: Brand Identity */}
      <div className="flex items-center gap-3">
        <div className="relative w-10 h-10 rounded-2xl bg-gradient-to-br from-cyan-500 via-indigo-500 to-violet-600 p-[1px] shadow-cyan">
          <div className="w-full h-full rounded-[15px] bg-app-bg flex items-center justify-center">
            <Waves className="w-5 h-5 text-cyan-400" />
          </div>
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="font-black text-sm tracking-[0.16em] bg-gradient-to-r from-cyan-400 via-sky-300 to-violet-400 bg-clip-text text-transparent">
              AURA
            </span>
            <span className="px-1.5 py-0.5 rounded-md text-[9px] font-mono font-bold uppercase bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              DSP STUDIO
            </span>
          </div>
          <div className="text-[10px] font-mono text-app-subtle tracking-wider">
            VIRTUAL AUDIO WORKSTATION
          </div>
        </div>
      </div>

      {/* Center: Floating Glass Navigation Dock */}
      <nav className="flex items-center p-1 rounded-2xl bg-app-bg/90 border border-app-border-strong shadow-glass gap-1">
        {(
          [
            {
              id: "all_sounds",
              label: "Sampler Deck",
              icon: Disc3,
              badge: sounds.length,
            },
            {
              id: "favorites",
              label: "Favoritos",
              icon: Star,
              badge: favoriteCount,
            },
            {
              id: "recent",
              label: "Recentes",
              icon: Clock,
            },
            {
              id: "editor",
              label: "Waveform DAW",
              icon: AudioWaveform,
            },
            {
              id: "downloader",
              label: "URL Studio",
              icon: Download,
            },
            {
              id: "settings",
              label: "Hardware & Config",
              icon: Settings2,
            },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active =
            activeTab === item.id ||
            (item.id === "all_sounds" && activeTab === "collection");

          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`h-9 px-3.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
                active
                  ? "bg-gradient-to-r from-cyan-500/20 via-indigo-500/20 to-violet-500/20 text-app-text border border-cyan-400/50 shadow-cyan"
                  : "text-app-muted hover:text-app-text hover:bg-app-hover/60 border border-transparent"
              }`}
            >
              <Icon
                className={`w-3.5 h-3.5 ${
                  active ? "text-cyan-400" : "text-app-subtle"
                }`}
              />
              <span className="hidden md:inline">{item.label}</span>
              {"badge" in item && item.badge !== undefined && (
                <span
                  className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono tabular-nums ${
                    active
                      ? "bg-cyan-400/20 text-cyan-300"
                      : "bg-app-surface text-app-subtle"
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Right: VB-CABLE Status + Theme Switch + Import Trigger */}
      <div className="flex items-center gap-2.5">
        <button
          onClick={() => setActiveTab("settings")}
          title="Roteamento de Saída Principal"
          className="hidden xl:flex items-center gap-2 h-9 px-3 rounded-xl bg-app-card border border-app-border hover:border-cyan-500/40 text-xs transition-all"
        >
          <span
            className={`w-2 h-2 rounded-full ${
              isVbCable
                ? "bg-emerald-400 shadow-[0_0_10px_#10B981]"
                : "bg-cyan-400"
            }`}
          />
          <Radio className="w-3.5 h-3.5 text-cyan-400" />
          <span className="font-mono text-[11px] text-app-muted max-w-[165px] truncate">
            {activeOutputDevice}
          </span>
        </button>

        {settings && onUpdateSettings && (
          <button
            onClick={toggleTheme}
            title="Alternar Tema Escuro / Claro"
            className="w-9 h-9 rounded-xl bg-app-card hover:bg-app-hover border border-app-border flex items-center justify-center text-app-muted hover:text-cyan-400 transition-colors"
          >
            {settings.theme === "light" ? (
              <Moon className="w-4 h-4" />
            ) : (
              <Sun className="w-4 h-4" />
            )}
          </button>
        )}

        <button
          onClick={onTriggerImportFiles}
          className="h-9 px-4 rounded-xl bg-gradient-to-r from-cyan-500 to-violet-600 hover:brightness-110 active:scale-[0.98] text-white font-bold text-xs flex items-center gap-2 shadow-cyan transition-all"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Importar Áudio</span>
        </button>
      </div>
    </header>
  );
};
