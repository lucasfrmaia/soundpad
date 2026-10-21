import React, { useState, useRef, useEffect, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Play, Pause, Square, Star, MoreHorizontal, SlidersHorizontal, Volume2, Gauge, RotateCcw, AudioWaveform, Edit3, FolderOpen, Trash2, XCircle, GripVertical, Check, X, FolderPlus } from "lucide-react";
import { CollectionRecord, PlaybackVoiceStatus, SoundRecord, ViewMode } from "@/types/soundpad";
import { formatDuration } from "@/utils/format";

interface SoundCardProps {
  index: number;
  sound: SoundRecord;
  viewMode: ViewMode;
  isCustomOrder: boolean;
  isExpanded: boolean;
  isSelected?: boolean;
  activeVoice?: PlaybackVoiceStatus;
  collections: CollectionRecord[];
  onSelect?: (soundId: string) => void;
  onPlayToggle: (sound: SoundRecord) => void;
  onStop: (soundId: string) => void;
  onToggleFavorite: (sound: SoundRecord) => void;
  onToggleExpandControls: (soundId: string) => void;
  onChangeGainAndSpeed: (
    soundId: string,
    gain?: number,
    speed?: number
  ) => void;
  onEditInWaveform: (soundId: string) => void;
  onRename: (soundId: string, newTitle: string) => void;
  onRemoveFromLibrary: (sound: SoundRecord) => void;
  onDeletePermanently: (sound: SoundRecord) => void;
  onOpenLocation: (soundId: string) => void;
  onToggleCollection: (collectionId: string, soundId: string) => void;
}


export const SoundCard: React.FC<SoundCardProps> = ({ index, sound, viewMode, isCustomOrder, isExpanded, isSelected = false, activeVoice, collections, onSelect, onPlayToggle, onStop, onToggleFavorite, onToggleExpandControls, onChangeGainAndSpeed, onEditInWaveform, onRename, onRemoveFromLibrary, onDeletePermanently, onOpenLocation, onToggleCollection }) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: sound.id, disabled: !isCustomOrder });
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState<React.CSSProperties>({ visibility: "hidden" });
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(sound.title);
  const [localGain, setLocalGain] = useState(Math.min(2, sound.volume_gain));
  const [localSpeed, setLocalSpeed] = useState(Math.min(2, sound.speed_ratio));
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { setLocalGain(Math.min(2, sound.volume_gain)); }, [sound.volume_gain]);
  useEffect(() => { setLocalSpeed(Math.min(2, sound.speed_ratio)); }, [sound.speed_ratio]);
  useLayoutEffect(() => {
    if (!menuOpen || !menuButtonRef.current || !menuRef.current) return;
    const anchor = menuButtonRef.current.getBoundingClientRect();
    const height = Math.min(menuRef.current.scrollHeight, window.innerHeight - 24);
    const top = anchor.bottom + 8 + height <= window.innerHeight - 12 ? anchor.bottom + 8 : Math.max(12, anchor.top - height - 8);
    setMenuPosition({ top, left: Math.max(12, Math.min(window.innerWidth - 252, anchor.right - 240)), maxHeight: window.innerHeight - 24 });
  }, [menuOpen]);
  useLayoutEffect(() => {
    if (menuOpen && menuPosition.visibility !== "hidden") menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [menuOpen, menuPosition]);
  useEffect(() => {
    if (!menuOpen) return;
    const outside = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node) && !menuButtonRef.current?.contains(e.target as Node)) setMenuOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenuOpen(false); menuButtonRef.current?.focus(); } };
    const close = (e: Event) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => { document.removeEventListener("mousedown", outside); document.removeEventListener("keydown", escape); window.removeEventListener("resize", close); window.removeEventListener("scroll", close, true); };
  }, [menuOpen]);
  const handleMenuKey = (e: React.KeyboardEvent) => {
    if (e.key === "Tab") { setMenuOpen(false); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("button") || []);
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : (current + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };
  const isPlaying = Boolean(activeVoice && !activeVoice.is_paused);
  const modified = Math.abs(localGain - 1) > 0.01 || Math.abs(localSpeed - 1) > 0.01;
  const handleRenameSubmit = (e: React.FormEvent) => { e.preventDefault(); if (renameValue.trim()) onRename(sound.id, renameValue.trim()); setIsRenaming(false); };
  const changeGain = (value: number) => { const gain = Math.max(0, Math.min(2, value)); setLocalGain(gain); onChangeGainAndSpeed(sound.id, gain, undefined); };
  const changeSpeed = (value: number) => { const speed = Math.max(0.5, Math.min(2, value)); setLocalSpeed(speed); onChangeGainAndSpeed(sound.id, undefined, speed); };
  return <>
    <article ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.45 : 1, zIndex: isDragging ? 30 : undefined }} onClick={() => onSelect?.(sound.id)} className={"sound-card " + (viewMode === "list" ? "sound-card-list " : "") + (isPlaying ? "sound-card-playing " : "") + (isSelected ? "sound-card-selected" : "")}>
      <div className="sound-card-top"><div className="sound-type">{isCustomOrder && <button {...attributes} {...listeners} onClick={e => e.stopPropagation()} aria-label={"Reordenar " + sound.title} title="Arrastar para reordenar" className="drag-handle"><GripVertical size={14} /></button>}<span>{String(index + 1).padStart(2, "0")}</span><span className="format-tag">{sound.format}</span></div><div className="card-actions" onClick={e => e.stopPropagation()}><button title={sound.is_favorite ? "Remover dos favoritos" : "Adicionar aos favoritos"} aria-label={sound.is_favorite ? "Remover dos favoritos" : "Adicionar aos favoritos"} aria-pressed={sound.is_favorite} className={sound.is_favorite ? "is-favorite" : ""} onClick={() => onToggleFavorite(sound)}><Star size={16} fill={sound.is_favorite ? "currentColor" : "none"} /></button><button ref={menuButtonRef} title="Mais opções" aria-label={"Mais opções de " + sound.title} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(v => !v)}><MoreHorizontal size={19} /></button></div></div>
      <div className="sound-main"><button className={"sound-play " + (isPlaying ? "is-playing" : "")} aria-label={(isPlaying ? "Pausar " : "Reproduzir ") + sound.title} onClick={e => { e.stopPropagation(); onSelect?.(sound.id); onPlayToggle(sound); }}>{isPlaying ? <Pause size={21} fill="currentColor" /> : <Play size={21} fill="currentColor" />}</button><div className="sound-info">{isRenaming ? <form onSubmit={handleRenameSubmit} onClick={e => e.stopPropagation()} className="rename-form"><input aria-label="Nome do áudio" autoFocus value={renameValue} onChange={e => setRenameValue(e.target.value)} onKeyDown={e => { if (e.key === "Escape") { setIsRenaming(false); setRenameValue(sound.title); } }} /><button aria-label="Salvar nome"><Check size={15} /></button><button type="button" aria-label="Cancelar alteração" onClick={() => { setIsRenaming(false); setRenameValue(sound.title); }}><X size={15} /></button></form> : <h2 title={sound.title}>{sound.title}</h2>}<p>{formatDuration(sound.duration_ms / localSpeed)}<span>·</span>{isPlaying ? "Reproduzindo" : activeVoice?.is_paused ? "Pausado" : sound.play_count + (sound.play_count === 1 ? " reprodução" : " reproduções")}</p></div></div>
      <div className="sound-card-footer" onClick={e => e.stopPropagation()}><button className={"adjust-button " + (isExpanded || modified ? "adjust-active" : "")} aria-expanded={isExpanded} title="Ajustar volume e velocidade" onClick={() => onToggleExpandControls(sound.id)}><SlidersHorizontal size={14} /><span>{modified ? Math.round(localGain * 100) + "% · " + Math.round(localSpeed * 100) + "%" : "Ajustar áudio"}</span></button>{activeVoice ? <button className="sound-stop" title="Parar áudio" aria-label={"Parar " + sound.title} onClick={() => onStop(sound.id)}><Square size={12} fill="currentColor" />Parar</button> : <span className="sound-ready"><span />Pronto</span>}</div>
      <div className={"sound-controls " + (isExpanded ? "sound-controls-open" : "")} aria-hidden={!isExpanded}><div><div className="sound-controls-inner" onClick={e => e.stopPropagation()}>
        <div className="control-label"><label htmlFor={"gain-" + sound.id}><Volume2 size={14} />Volume</label><span>{Math.round(localGain * 100)}%<button title="Restaurar volume para 100%" aria-label="Restaurar volume para 100%" onClick={() => changeGain(1)}><RotateCcw size={12} /></button></span></div><input id={"gain-" + sound.id} className="soundpad-slider" type="range" min={0} max={2} step={0.02} value={localGain} aria-valuetext={Math.round(localGain * 100) + "%"} onChange={e => changeGain(Number(e.target.value))} /><div className="range-ticks"><span>0%</span><span>200%</span></div>
        <div className="control-label"><label htmlFor={"speed-" + sound.id}><Gauge size={14} />Velocidade</label><span>{Math.round(localSpeed * 100)}%<button title="Restaurar velocidade para 100%" aria-label="Restaurar velocidade para 100%" onClick={() => changeSpeed(1)}><RotateCcw size={12} /></button></span></div><input id={"speed-" + sound.id} className="soundpad-slider" type="range" min={0.5} max={2} step={0.05} value={localSpeed} aria-valuetext={Math.round(localSpeed * 100) + "%"} onChange={e => changeSpeed(Number(e.target.value))} /><div className="range-ticks"><span>50%</span><span>200%</span></div>
      </div></div></div>
    </article>
    {menuOpen && createPortal(renderContextMenu(), document.body)}
  </>;
  function renderContextMenu() {
    return (
      <div ref={menuRef} role="menu" aria-label={"Ações de " + sound.title} className="sound-context-menu" style={menuPosition} onClick={e => e.stopPropagation()} onKeyDown={handleMenuKey}>
        <button
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onEditInWaveform(sound.id);
          }}
          className="w-full px-3.5 py-2 flex items-center gap-2.5 text-app-text hover:bg-app-hover"
        >
          <AudioWaveform className="w-3.5 h-3.5 text-app-accent" />
          <span>Editar áudio</span>
        </button>

        <button
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            setRenameValue(sound.title);
            setIsRenaming(true);
          }}
          className="w-full px-3.5 py-2 flex items-center gap-2.5 text-app-text hover:bg-app-hover"
        >
          <Edit3 className="w-3.5 h-3.5 text-app-muted" />
          <span>Renomear</span>
        </button>

        <button
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onToggleFavorite(sound);
          }}
          className="w-full px-3.5 py-2 flex items-center gap-2.5 text-app-text hover:bg-app-hover"
        >
          <Star
            className={`w-3.5 h-3.5 ${sound.is_favorite ? "text-app-accent fill-current" : "text-app-muted"
              }`}
          />
          <span>
            {sound.is_favorite ? "Remover dos favoritos" : "Adicionar aos favoritos"}
          </span>
        </button>

        {collections.length > 0 && (
          <div className="my-1 pt-1 border-t border-app-border">
            <div className="px-3.5 py-0.5 text-[10px] font-bold uppercase text-app-subtle flex items-center gap-1">
              <FolderPlus className="w-3 h-3" /> Coleções
            </div>
            {collections.map((col) => {
              const inCol = col.sound_ids.includes(sound.id);
              return (
                <button
                  role="menuitem"
                  key={col.id}
                  onClick={() => {
                    onToggleCollection(col.id, sound.id);
                    setMenuOpen(false);
                  }}
                  className="w-full px-3.5 py-1.5 flex items-center justify-between text-app-text hover:bg-app-hover"
                >
                  <span className="truncate">{col.name}</span>
                  {inCol && <Check className="w-3.5 h-3.5 text-app-accent" />}
                </button>
              );
            })}
          </div>
        )}

        <button
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onOpenLocation(sound.id);
          }}
          className="w-full px-3.5 py-2 flex items-center gap-2.5 text-app-text hover:bg-app-hover"
        >
          <FolderOpen className="w-3.5 h-3.5 text-app-muted" />
          <span>Abrir localização</span>
        </button>

        <div className="my-1 border-t border-app-border" />

        <button
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onRemoveFromLibrary(sound);
          }}
          className="w-full px-3.5 py-2 flex items-center gap-2.5 text-amber-400 hover:bg-amber-500/10"
        >
          <XCircle className="w-3.5 h-3.5" />
          <span>Remover da biblioteca</span>
        </button>

        <button
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onDeletePermanently(sound);
          }}
          className="w-full px-3.5 py-2 flex items-center gap-2.5 text-rose-400 hover:bg-rose-500/10"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Mover para a Lixeira</span>
        </button>
      </div>
    );
  }
};
