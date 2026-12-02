import React, { useEffect, useState } from "react";
import {
  Sun,
  Moon,
  Monitor,
  FolderOpen,
  Radio,
  Headphones,
  Sliders,
  Keyboard,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Volume2,
  Gauge,
  Check,
  Mic,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  apiGetAudioDevices,
  apiGetInputAudioDevices,
  apiGetVbCableStatus,
  apiSelectOrChangeLibraryFolder,
  isTauriRuntime,
} from "@/services/soundpadApi";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import {
  AppSettings,
  AudioDeviceInfo,
  ClippingPolicy,
  ThemeMode,
  VbCableStatus,
} from "@/types/soundpad";

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onLibraryFolderChanged: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onLibraryFolderChanged,
}) => {
  const [devices, setDevices] = useState<AudioDeviceInfo[]>([]);
  const [inputDevices, setInputDevices] = useState<AudioDeviceInfo[]>([]);
  const [vbStatus, setVbStatus] = useState<VbCableStatus | null>(null);
  const [folderInput, setFolderInput] = useState(settings.library_path || "");
  const [pendingFolderMigration, setPendingFolderMigration] = useState<
    string | null
  >(null);
  const [isRecordingHotkey, setIsRecordingHotkey] = useState(false);

  const pushNotification = useSoundpadStore((s) => s.pushNotification);

  const refreshDevices = async () => {
    try {
      const [devList, inList, vb] = await Promise.all([
        apiGetAudioDevices(),
        apiGetInputAudioDevices(),
        apiGetVbCableStatus(),
      ]);
      setDevices(devList);
      setInputDevices(inList.filter((d) => !d.is_vb_cable));
      setVbStatus(vb);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    refreshDevices();
  }, []);

  useEffect(() => {
    setFolderInput(settings.library_path || "");
  }, [settings.library_path]);

  useEffect(() => {
    if (!isRecordingHotkey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;

      const mods: string[] = [];
      if (e.ctrlKey) mods.push("Ctrl");
      if (e.altKey) mods.push("Alt");
      if (e.shiftKey) mods.push("Shift");
      const keyName = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      const combo = [...mods, keyName].join("+");

      onUpdateSettings({ ...settings, stop_all_hotkey: combo });
      setIsRecordingHotkey(false);
      pushNotification({
        type: "success",
        title: "Atalho global registrado",
        message: combo,
      });
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isRecordingHotkey, settings, onUpdateSettings, pushNotification]);

  const handleBrowseFolder = async () => {
    if (isTauriRuntime()) {
      const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: "Escolher Nova Pasta Padrão da Biblioteca",
      });
      if (typeof selected === "string" && selected.trim()) {
        setFolderInput(selected);
        setPendingFolderMigration(selected);
      }
    } else if (
      folderInput.trim() &&
      folderInput.trim() !== settings.library_path
    ) {
      setPendingFolderMigration(folderInput.trim());
    }
  };

  const applyFolderChange = async (migrateExisting: boolean) => {
    if (!pendingFolderMigration) return;
    try {
      await apiSelectOrChangeLibraryFolder(
        pendingFolderMigration,
        migrateExisting
      );
      onUpdateSettings({ ...settings, library_path: pendingFolderMigration });
      onLibraryFolderChanged();
      pushNotification({
        type: "success",
        title: migrateExisting
          ? "Pasta alterada e áudios migrados"
          : "Nova pasta padrão ativada",
        message: pendingFolderMigration,
      });
    } catch (err) {
      pushNotification({
        type: "error",
        title: "Falha ao alterar pasta",
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPendingFolderMigration(null);
    }
  };

  return (
    <div className="flex-1 h-full overflow-y-auto px-6 py-6 bg-app-bg select-none">
      <div className="max-w-4xl mx-auto space-y-5 pb-10">
        <div className="flex items-center justify-between pb-3 border-b border-app-border">
          <div>
            <h1 className="text-base font-extrabold text-app-text tracking-tight uppercase">
              Configurações
            </h1>
            <p className="text-xs text-app-muted">
              Escolha sua saída de áudio e ajuste suas preferências.
            </p>
          </div>
          <button
            onClick={refreshDevices}
            className="h-8 px-3 rounded-lg bg-app-surface hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5 text-app-accent" />
            <span>Atualizar dispositivos</span>
          </button>
        </div>

        {/* 1. Roteamento de Áudio & VB-CABLE */}
        <section className="p-5 rounded-xl bg-app-surface/70 border border-app-border space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-app-text">
            <Radio className="w-4 h-4 text-app-accent" />
            <span>Roteamento de Saída & VB-CABLE</span>
          </div>

          {vbStatus && (
            <div
              className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs ${
                vbStatus.detected
                  ? "bg-app-accent/10 border-app-accent/35 text-app-text"
                  : "bg-amber-500/10 border-amber-500/35 text-amber-200"
              }`}
            >
              <div className="flex items-start gap-3 flex-1 min-w-[240px]">
                {vbStatus.detected ? (
                  <CheckCircle2 className="w-4 h-4 text-app-accent shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <div className="font-bold">
                    {vbStatus.detected
                      ? "VB-CABLE (CABLE Input) Detectado"
                      : "Driver VB-CABLE Não Encontrado"}
                  </div>
                  <p className="text-app-muted mt-0.5 leading-relaxed">
                    {vbStatus.diagnostic_message}
                  </p>
                </div>
              </div>
              {vbStatus.detected &&
                vbStatus.cable_input_device &&
                settings.output_device_name !== vbStatus.cable_input_device.name && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        ...settings,
                        output_device_name: vbStatus.cable_input_device!.name,
                      })
                    }
                    className="h-8 px-3.5 rounded-lg bg-app-accent-bright text-[#090c05] font-extrabold text-xs shrink-0 shadow-lime"
                  >
                    Ativar VB-CABLE Agora
                  </button>
                )}
            </div>
          )}

          {/* Selectable Hardware Endpoint Cards (No ugly native <select>!) */}
          <div className="space-y-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-app-subtle block">
              Dispositivo de Saída Principal (Para onde o Soundpad envia o som)
            </span>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {devices.map((d) => {
                const selected =
                  settings.output_device_name === d.name ||
                  (!settings.output_device_name && d.is_vb_cable);
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        ...settings,
                        output_device_name: d.name,
                      })
                    }
                    className={`p-3 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                      selected
                        ? "bg-app-card border-app-accent shadow-pad"
                        : "bg-app-card/50 border-app-border hover:border-app-border-strong"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {d.is_vb_cable && (
                          <span className="px-1.5 py-[1px] rounded bg-app-accent/15 text-app-accent text-[9px] font-mono font-bold">
                            VB-CABLE
                          </span>
                        )}
                        <span className="text-xs font-bold text-app-text truncate">
                          {d.name}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-app-subtle block mt-0.5">
                        {d.sample_rate} Hz • {d.channels} Canais
                      </span>
                    </div>
                    {selected && (
                      <div className="w-5 h-5 rounded-full bg-app-accent text-black flex items-center justify-center shrink-0">
                        <Check className="w-3 h-3 stroke-[3]" />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-app-border">
            <div className="flex items-center justify-between gap-4 mb-2">
              <label htmlFor="master-volume" className="text-xs font-semibold text-app-text flex items-center gap-2"><Volume2 className="w-4 h-4 text-app-accent" />Volume geral</label>
              <span className="text-xs font-mono font-semibold text-app-accent tabular-nums">{Math.round(Math.min(2, settings.master_volume) * 100)}%</span>
            </div>
            <input id="master-volume" className="soundpad-slider" style={{ "--slider-pct": `${(Math.round(Math.min(2, settings.master_volume) * 100) / 200) * 100}%` } as React.CSSProperties} type="range" min={0} max={200} step={1} value={Math.round(Math.min(2, settings.master_volume) * 100)} onChange={e => onUpdateSettings({ ...settings, master_volume: Number(e.target.value) / 100 })} aria-valuetext={Math.round(Math.min(2, settings.master_volume) * 100) + "%"} />
            <div className="flex justify-between text-[10px] font-mono text-app-subtle mt-1"><span>0%</span><span>100%</span><span>200%</span></div>
          </div>

          {/* Physical Microphone Passthrough into VB-CABLE */}
          <div className="pt-3 border-t border-app-border space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Mic className="w-4 h-4 text-app-accent" />
                <div>
                  <div className="text-xs font-bold text-app-text">
                    Mixar seu Microfone Físico no VB-CABLE (Sua Voz + Soundpad)
                  </div>
                  <div className="text-[11px] text-app-muted">
                    Envia sua voz junto com os sons do Soundpad para o CABLE Output (sem eco nos seus fones)
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    enable_mic_passthrough: !(settings.enable_mic_passthrough ?? true),
                  })
                }
                className={`h-8 px-3.5 rounded-lg text-xs font-bold border transition-all ${
                  (settings.enable_mic_passthrough ?? true)
                    ? "bg-app-accent text-black border-app-accent shadow-lime"
                    : "bg-app-card text-app-muted border-app-border"
                }`}
              >
                {(settings.enable_mic_passthrough ?? true) ? "Microfone Ativo" : "Desativado"}
              </button>
            </div>

            {(settings.enable_mic_passthrough ?? true) && (
              <div className="space-y-3 pl-1">
                {inputDevices.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {inputDevices.map((mic) => {
                      const selected =
                        settings.input_mic_device_name === mic.name ||
                        (!settings.input_mic_device_name && mic.is_default);
                      return (
                        <button
                          key={mic.id}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              ...settings,
                              input_mic_device_name: mic.name,
                            })
                          }
                          className={`p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                            selected
                              ? "bg-app-card border-app-accent"
                              : "bg-app-inset border-app-border hover:border-app-border-strong"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-app-text truncate">
                              {mic.name}
                            </div>
                            <span className="text-[10px] font-mono text-app-subtle block mt-0.5">
                              {mic.sample_rate} Hz • {mic.channels} ch
                            </span>
                          </div>
                          {selected && (
                            <div className="w-5 h-5 rounded-full bg-app-accent text-black flex items-center justify-center shrink-0">
                              <Check className="w-3 h-3 stroke-[3]" />
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between gap-4 mb-1">
                    <span className="text-[11px] font-semibold text-app-muted">Volume do seu Microfone</span>
                    <span className="text-xs font-mono font-semibold text-app-accent tabular-nums">
                      {Math.round(Math.min(2, settings.mic_volume ?? 1.0) * 100)}%
                    </span>
                  </div>
                  <input
                    className="soundpad-slider"
                    style={{ "--slider-pct": `${(Math.round(Math.min(2, settings.mic_volume ?? 1.0) * 100) / 200) * 100}%` } as React.CSSProperties}
                    type="range"
                    min={0}
                    max={200}
                    step={1}
                    value={Math.round(Math.min(2, settings.mic_volume ?? 1.0) * 100)}
                    onChange={(e) =>
                      onUpdateSettings({
                        ...settings,
                        mic_volume: Number(e.target.value) / 100,
                      })
                    }
                  />
                </div>
              </div>
            )}
          </div>

          {/* Local Monitoring Switch & Endpoint */}
          <div className="pt-3 border-t border-app-border space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Headphones className="w-4 h-4 text-app-accent" />
                <div>
                  <div className="text-xs font-bold text-app-text">
                    Monitoramento Local (Escutar nos seus fones)
                  </div>
                  <div className="text-[11px] text-app-muted">
                    Duplica apenas os sons do Soundpad para seus fones sem causar loop no microfone
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    enable_local_monitoring: !settings.enable_local_monitoring,
                  })
                }
                className={`h-8 px-3.5 rounded-lg text-xs font-bold border transition-all ${
                  settings.enable_local_monitoring
                    ? "bg-app-accent text-black border-app-accent shadow-lime"
                    : "bg-app-card text-app-muted border-app-border"
                }`}
              >
                {settings.enable_local_monitoring ? "Monitoramento Ativo" : "Desativado"}
              </button>
            </div>

            {settings.enable_local_monitoring && devices.filter((d) => !d.is_vb_cable).length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pl-1">
                {devices
                  .filter((d) => !d.is_vb_cable)
                  .map((d) => {
                    const selected =
                      settings.monitor_device_name === d.name ||
                      (!settings.monitor_device_name && d.is_default);
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() =>
                          onUpdateSettings({
                            ...settings,
                            monitor_device_name: d.name,
                          })
                        }
                        className={`p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                          selected
                            ? "bg-app-card border-app-accent"
                            : "bg-app-inset border-app-border hover:border-app-border-strong"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-app-text truncate">
                            {d.name}
                          </div>
                          <span className="text-[10px] font-mono text-app-subtle block mt-0.5">
                            {d.sample_rate} Hz • {d.channels} Canais
                          </span>
                        </div>
                        {selected && (
                          <div className="w-5 h-5 rounded-full bg-app-accent text-black flex items-center justify-center shrink-0">
                            <Check className="w-3 h-3 stroke-[3]" />
                          </div>
                        )}
                      </button>
                    );
                  })}
              </div>
            )}
          </div>
        </section>

        {/* 2. Motor DSP, Simultaneidade & Anti-Clipping */}
        <section className="p-5 rounded-xl bg-app-surface/70 border border-app-border space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-app-text">
            <ShieldCheck className="w-4 h-4 text-app-accent" />
            <span>Mixer Multivoz & Proteção Anti-Clipping</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-app-card border border-app-border flex items-center justify-between">
              <div>
                <div className="text-xs font-bold text-app-text">
                  Permitir Reprodução Simultânea
                </div>
                <div className="text-[11px] text-app-muted">
                  Tocar múltiplos sons ao mesmo tempo no mixer
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    allow_concurrent_playback: !settings.allow_concurrent_playback,
                  })
                }
                className={`w-11 h-6 rounded-full p-0.5 transition-colors ${
                  settings.allow_concurrent_playback
                    ? "bg-app-accent"
                    : "bg-app-border-strong"
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-black transition-transform ${
                    settings.allow_concurrent_playback
                      ? "translate-x-5"
                      : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-app-card border border-app-border flex items-center justify-between">
              <div>
                <div className="text-xs font-bold text-app-text">
                  Limite de Vozes Simultâneas
                </div>
                <div className="text-[11px] text-app-muted">
                  Evita sobrecarga de CPU e saturação
                </div>
              </div>
              <div className="inline-flex p-0.5 rounded-lg bg-app-surface border border-app-border">
                {[4, 8, 12, 16].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        ...settings,
                        max_concurrent_voices: n,
                      })
                    }
                    className={`px-2.5 py-1 rounded-md text-xs font-mono font-bold ${
                      settings.max_concurrent_voices === n
                        ? "bg-app-card text-app-accent"
                        : "text-app-muted hover:text-app-text"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Anti-Clipping Policy Segmented Selector */}
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-app-subtle block mb-2">
              Política de Prevenção de Clipping (Para Ganhos de até 200%)
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  {
                    id: "soft_limiter",
                    title: "Limitação suave",
                    desc: "Compressão suave Tanh sem distorção metálica",
                  },
                  {
                    id: "hard_clamp",
                    title: "Limitação estrita",
                    desc: "Corte estrito nos limites -1.0 a +1.0 dBFS",
                  },
                  {
                    id: "auto_normalize",
                    title: "Normalização automática",
                    desc: "Escala automática conforme o número de vozes",
                  },
                ] as { id: ClippingPolicy; title: string; desc: string }[]
              ).map((pol) => {
                const active = settings.clipping_policy === pol.id;
                return (
                  <button
                    key={pol.id}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        ...settings,
                        clipping_policy: pol.id,
                      })
                    }
                    className={`p-3 rounded-xl border text-left transition-all ${
                      active
                        ? "bg-app-card border-app-accent shadow-pad"
                        : "bg-app-card/50 border-app-border hover:border-app-border-strong"
                    }`}
                  >
                    <div className="text-xs font-bold text-app-text flex items-center justify-between">
                      <span>{pol.title}</span>
                      {active && <Check className="w-3.5 h-3.5 text-app-accent" />}
                    </div>
                    <p className="text-[11px] text-app-muted mt-0.5">
                      {pol.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* 3. Persistência Independente de Volume e Velocidade (Section 13) */}
        <section className="p-5 rounded-xl bg-app-surface/70 border border-app-border space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-app-text">
            <Sliders className="w-4 h-4 text-app-accent" />
            <span>Persistência Independente de Volume e Velocidade</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Volume Policy */}
            <div className="p-4 rounded-xl bg-app-card border border-app-border space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-app-text">
                <Volume2 className="w-3.5 h-3.5 text-app-accent" />
                <span>Volume Individual (0%–200%)</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-app-surface border border-app-border">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      ...settings,
                      persist_individual_volume: true,
                    })
                  }
                  className={`py-1.5 px-2 rounded-md text-[11px] font-bold transition-all ${
                    settings.persist_individual_volume
                      ? "bg-app-card text-app-accent shadow-sm"
                      : "text-app-muted hover:text-app-text"
                  }`}
                >
                  Manter Último
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      ...settings,
                      persist_individual_volume: false,
                    })
                  }
                  className={`py-1.5 px-2 rounded-md text-[11px] font-bold transition-all ${
                    !settings.persist_individual_volume
                      ? "bg-app-card text-app-accent shadow-sm"
                      : "text-app-muted hover:text-app-text"
                  }`}
                >
                  Resetar p/ 100%
                </button>
              </div>
            </div>

            {/* Speed Policy */}
            <div className="p-4 rounded-xl bg-app-card border border-app-border space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-app-text">
                <Gauge className="w-3.5 h-3.5 text-app-accent" />
                <span>Velocidade (50%–200%)</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-app-inset border border-app-border">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      ...settings,
                      persist_individual_speed: true,
                    })
                  }
                  className={`py-1.5 px-2 rounded-md text-[11px] font-bold transition-all ${
                    settings.persist_individual_speed
                      ? "bg-app-hover text-app-accent shadow-sm"
                      : "text-app-muted hover:text-app-text"
                  }`}
                >
                  Manter Última
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      ...settings,
                      persist_individual_speed: false,
                    })
                  }
                  className={`py-1.5 px-2 rounded-md text-[11px] font-bold transition-all ${
                    !settings.persist_individual_speed
                      ? "bg-app-hover text-app-accent shadow-sm"
                      : "text-app-muted hover:text-app-text"
                  }`}
                >
                  Resetar p/ 1.00x
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Aparência, Pasta Padrão e Atalho Global */}
        <section className="p-5 rounded-xl bg-app-surface/70 border border-app-border space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-app-text">
                Tema da Interface Desktop
              </div>
              <div className="text-[11px] text-app-muted">
                Modo Escuro Obsidian, Claro ou automático pelo Windows
              </div>
            </div>
            <div className="inline-flex p-1 rounded-xl bg-app-card border border-app-border gap-1">
              {(
                [
                  { id: "dark", label: "Escuro", icon: Moon },
                  { id: "light", label: "Claro", icon: Sun },
                  { id: "system", label: "Sistema", icon: Monitor },
                ] as { id: ThemeMode; label: string; icon: React.ElementType }[]
              ).map((t) => {
                const Icon = t.icon;
                const active = settings.theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ ...settings, theme: t.id })
                    }
                    className={`h-7 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                      active
                        ? "bg-app-accent text-black"
                        : "text-app-muted hover:text-app-text"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-app-border">
            <label className="block text-xs font-bold text-app-text mb-1.5">
              Diretório Sincronizado da Biblioteca
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                className="flex-1 min-w-[240px] h-8 px-3 rounded-lg bg-app-bg border border-app-border text-xs font-mono text-app-text focus:outline-none focus:border-app-accent"
              />
              <button
                type="button"
                onClick={() => {
                  if (
                    folderInput.trim() &&
                    folderInput.trim() !== settings.library_path
                  ) {
                    setPendingFolderMigration(folderInput.trim());
                  } else {
                    handleBrowseFolder();
                  }
                }}
                className="h-8 px-3.5 rounded-lg bg-app-card hover:bg-app-hover border border-app-border text-xs font-bold text-app-text flex items-center gap-1.5 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5 text-app-accent" />
                <span>Alterar Pasta...</span>
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-app-border flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Keyboard className="w-4 h-4 text-app-accent" />
              <div>
                <div className="text-xs font-bold text-app-text">
                  Atalho Global de Emergência (Parar Todos os Áudios)
                </div>
                <div className="text-[11px] text-app-muted">
                  Clique no botão ao lado e pressione a combinação desejada
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsRecordingHotkey((v) => !v)}
              className={`h-8 px-4 rounded-lg font-mono text-xs font-bold border transition-all ${
                isRecordingHotkey
                  ? "bg-app-accent text-black border-app-accent animate-pulse"
                  : "bg-app-card hover:bg-app-hover text-app-text border-app-border-strong"
              }`}
            >
              {isRecordingHotkey
                ? "Pressione as teclas..."
                : settings.stop_all_hotkey}
            </button>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={Boolean(pendingFolderMigration)}
        title="Alterar diretório da biblioteca"
        description={`Como deseja configurar a nova pasta "${pendingFolderMigration}"? Você pode copiar automaticamente os arquivos atuais para a nova pasta ou apenas abrir os arquivos já presentes nela.`}
        confirmLabel="Migrar e Copiar Arquivos"
        secondaryActionLabel="Apenas Usar Nova Pasta"
        variant="lime"
        onConfirm={() => applyFolderChange(true)}
        onSecondaryAction={() => applyFolderChange(false)}
        onCancel={() => setPendingFolderMigration(null)}
      />
    </div>
  );
};
