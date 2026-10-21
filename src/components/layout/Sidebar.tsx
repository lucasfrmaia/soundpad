import React, { useState } from "react";
import { Disc3, Star, Clock, Plus, Download, AudioWaveform, Settings2, Sun, Moon, Waves, Folder, Check, X, Square, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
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

export const Sidebar: React.FC<SidebarProps> = ({ sounds, collections, settings, onUpdateSettings, onCreateCollection, onTriggerImportFiles, onStopAll }) => {
  const { activeTab, selectedCollectionId, setActiveTab, isSidebarCompact, toggleSidebarCompact, activeVoices, pushNotification } = useSoundpadStore();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const createCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      await onCreateCollection(name.trim());
      setName("");
      setCreating(false);
    } catch {
      pushNotification({ type: "error", title: "Não foi possível criar a coleção" });
    } finally { setSaving(false); }
  };
  const items = [
    { id: "all_sounds", label: "Todos os áudios", icon: Disc3, count: sounds.length },
    { id: "favorites", label: "Favoritos", icon: Star, count: sounds.filter(s => s.is_favorite).length },
    { id: "recent", label: "Recentes", icon: Clock },
    { id: "downloader", label: "Importar de link", icon: Download },
    { id: "editor", label: "Editor de áudio", icon: AudioWaveform },
  ] as const;
  return (
    <aside className={"sidebar " + (isSidebarCompact ? "sidebar-compact" : "")} aria-label="Navegação principal">
      <div className="sidebar-brand">
        <div className="brand-icon"><Waves size={23} /></div>
        <div className="sidebar-label"><span className="brand-name">aura<span>.</span></span><span className="brand-caption">Seu espaço de sons</span></div>
      </div>
      <button className="import-button" onClick={onTriggerImportFiles} title="Importar áudio"><Plus size={18} /><span className="sidebar-label">Importar áudio</span></button>
      <nav className="sidebar-scroll">
        <p className="nav-heading sidebar-label">BIBLIOTECA</p>
        {items.map(item => <button key={item.id} title={item.label} aria-current={activeTab === item.id ? "page" : undefined} onClick={() => setActiveTab(item.id)} className={"nav-item " + (activeTab === item.id ? "nav-item-active" : "")}>
          <item.icon size={18} /><span className="sidebar-label nav-item-label">{item.label}</span>{"count" in item && <span className="nav-count sidebar-label">{item.count}</span>}
        </button>)}
        <div className="collections-heading"><p className="nav-heading sidebar-label">COLEÇÕES</p><button title="Criar coleção" aria-label="Criar coleção" onClick={() => { if (isSidebarCompact) toggleSidebarCompact(); setCreating(true); }}><Plus size={16} /></button></div>
        {creating && <form onSubmit={createCollection} className="collection-form"><input aria-label="Nome da coleção" autoFocus placeholder="Nome da coleção" value={name} onChange={e => setName(e.target.value)} maxLength={80} /><button disabled={saving || !name.trim()} aria-label="Salvar coleção"><Check size={15} /></button><button type="button" onClick={() => setCreating(false)} aria-label="Cancelar"><X size={15} /></button></form>}
        {collections.map(col => <button key={col.id} title={col.name} aria-current={activeTab === "collection" && selectedCollectionId === col.id ? "page" : undefined} className={"nav-item " + (activeTab === "collection" && selectedCollectionId === col.id ? "nav-item-active" : "")} onClick={() => setActiveTab("collection", col.id)}><Folder size={17} /><span className="sidebar-label nav-item-label">{col.name}</span><span className="sidebar-label nav-count">{col.sound_ids.length}</span></button>)}
        {!collections.length && <p className="collection-hint sidebar-label">Organize seus sons do seu jeito.</p>}
      </nav>
      <div className="sidebar-bottom">
        <button className="stop-button" onClick={onStopAll} disabled={!Object.keys(activeVoices).length} title={"Parar tudo · " + settings.stop_all_hotkey}><Square size={14} fill="currentColor" /><span className="sidebar-label">Parar tudo</span></button>
        <button className={"nav-item " + (activeTab === "settings" ? "nav-item-active" : "")} onClick={() => setActiveTab("settings")} title="Configurações"><Settings2 size={18} /><span className="sidebar-label">Configurações</span></button>
        <div className="sidebar-footer"><button title="Alternar tema" aria-label="Alternar tema" onClick={() => onUpdateSettings({ ...settings, theme: settings.theme === "light" ? "dark" : "light" })}>{settings.theme === "light" ? <Moon size={17} /> : <Sun size={17} />}</button><span className="sidebar-label">Feito para dar o play.</span><button onClick={toggleSidebarCompact} aria-label={isSidebarCompact ? "Expandir navegação" : "Recolher navegação"} title={isSidebarCompact ? "Expandir navegação" : "Recolher navegação"}>{isSidebarCompact ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button></div>
      </div>
    </aside>
  );
};
