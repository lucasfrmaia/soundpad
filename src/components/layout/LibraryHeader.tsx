import React, { useEffect, useRef } from "react";
import { Search, LayoutGrid, List, Plus, X, ArrowDownWideNarrow } from "lucide-react";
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
  { value: "custom_order", label: "Ordem manual" }, { value: "name_asc", label: "Nome: A → Z" },
  { value: "name_desc", label: "Nome: Z → A" }, { value: "newest", label: "Mais recentes" },
  { value: "oldest", label: "Mais antigos" }, { value: "duration_asc", label: "Menor duração" },
  { value: "duration_desc", label: "Maior duração" }, { value: "most_played", label: "Mais tocados" },
];
export const LibraryHeader: React.FC<LibraryHeaderProps> = ({ title, totalCount, onAddSoundFiles }) => {
  const { searchQuery, sortMode, viewMode, setSearchQuery, setSortMode, setViewMode } = useSoundpadStore();
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return <header className="library-header">
    <div className="library-heading"><div><p className="eyebrow">SUA BIBLIOTECA DE SONS</p><h1>{title}<span className="title-count">{totalCount}</span></h1><p className="heading-description">Seus sons favoritos. Sempre à mão.</p></div><button onClick={onAddSoundFiles} className="header-import"><Plus size={17} />Adicionar áudio</button></div>
    <div className="library-toolbar"><div className="search-field"><Search size={17} /><input ref={searchRef} aria-label="Buscar áudios" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Buscar na biblioteca…" />{searchQuery ? <button aria-label="Limpar busca" onClick={() => setSearchQuery("")}><X size={15} /></button> : <kbd>Ctrl F</kbd>}</div>
      <div className="toolbar-options"><label className="sort-field"><ArrowDownWideNarrow size={16} /><select aria-label="Ordenar áudios" value={sortMode} onChange={e => setSortMode(e.target.value as SortMode)}>{sorts.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label><div className="view-switch" role="group" aria-label="Visualização da biblioteca"><button aria-label="Visualizar em grade" title="Grade" aria-pressed={viewMode === "grid"} onClick={() => setViewMode("grid")}><LayoutGrid size={17} /></button><button aria-label="Visualizar em lista" title="Lista" aria-pressed={viewMode === "list"} onClick={() => setViewMode("list")}><List size={18} /></button></div></div>
    </div>
  </header>;
};
