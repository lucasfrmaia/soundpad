import React, { useState } from "react";
import { FolderOpen, FolderPlus, Radio, Sparkles, CheckCircle2, Disc3 } from "lucide-react";
import {
  apiSeedStarterAudioPack,
  apiSelectOrChangeLibraryFolder,
  isTauriRuntime,
} from "@/services/soundpadApi";
import { useSoundpadStore } from "@/stores/useSoundpadStore";

interface OnboardingModalProps {
  open: boolean;
  onCompleted: () => void;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  open,
  onCompleted,
}) => {
  const [folderPath, setFolderPath] = useState("C:\\Users\\Public\\Music\\VortexSoundpad");
  const [includeStarterPack, setIncludeStarterPack] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const pushNotification = useSoundpadStore((s) => s.pushNotification);

  if (!open) return null;

  const handleBrowseNativeFolder = async () => {
    setErrorMsg(null);
    if (isTauriRuntime()) {
      try {
        const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
        const selected = await openDialog({
          directory: true,
          multiple: false,
          title: "Selecionar Pasta Padrão de Áudios do Soundpad",
        });
        if (typeof selected === "string" && selected.trim()) {
          setFolderPath(selected);
        }
      } catch (err) {
        setErrorMsg(String(err));
      }
    }
  };

  const handleConfirmSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderPath.trim()) {
      setErrorMsg("Informe ou selecione um caminho de pasta válido.");
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      const scanned = await apiSelectOrChangeLibraryFolder(folderPath.trim(), false);
      if (includeStarterPack && scanned.length === 0 && !isTauriRuntime()) {
        await apiSeedStarterAudioPack(folderPath.trim());
      }
      pushNotification({
        type: "success",
        title: "Biblioteca configurada",
        message: `Pasta padrão definida em ${folderPath.trim()}`,
      });
      onCompleted();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="w-full max-w-xl rounded-3xl bg-app-card border border-app-border shadow-card overflow-hidden">
        {/* Top Accent Banner */}
        <div className="relative px-8 pt-8 pb-6 bg-gradient-to-br from-app-surface via-app-card to-app-card border-b border-app-border">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-app-accent/15 border border-app-accent/40 flex items-center justify-center text-app-accent shadow-lime">
              <Radio className="w-6 h-6" />
            </div>
            <div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wider bg-app-accent/15 text-app-accent border border-app-accent/30">
                <Sparkles className="w-3 h-3" /> Configuração Inicial
              </span>
              <h2 className="mt-1 text-xl font-bold text-app-text tracking-tight">
                Bem-vindo ao Vortex Soundpad
              </h2>
            </div>
          </div>
          <p className="mt-3 text-sm text-app-muted leading-relaxed">
            Selecione ou crie uma pasta padrão no seu computador onde seus arquivos de áudio
            (<code className="text-app-text font-mono text-xs">.mp3, .wav, .flac, .ogg, .m4a</code>)
            serão armazenados e sincronizados automaticamente.
          </p>
        </div>

        <form onSubmit={handleConfirmSetup} className="p-8 space-y-5">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-app-muted mb-2">
              Pasta Padrão da Biblioteca
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={folderPath}
                onChange={(e) => setFolderPath(e.target.value)}
                placeholder="Ex: C:\Users\SeuNome\Music\Soundpad"
                className="flex-1 px-4 py-2.5 rounded-xl bg-app-bg border border-app-border text-sm text-app-text font-mono focus:outline-none focus:border-app-accent transition-colors"
              />
              {isTauriRuntime() && (
                <button
                  type="button"
                  onClick={handleBrowseNativeFolder}
                  className="px-4 py-2.5 rounded-xl bg-app-surface hover:bg-app-hover border border-app-border text-xs font-semibold text-app-text flex items-center gap-2 transition-colors"
                >
                  <FolderOpen className="w-4 h-4 text-app-accent" />
                  Procurar...
                </button>
              )}
            </div>
            <p className="mt-2 text-xs text-app-muted flex items-center gap-1.5">
              <FolderPlus className="w-3.5 h-3.5 text-app-accent shrink-0" />
              Se a pasta ainda não existir, ela será criada automaticamente.
            </p>
          </div>

          {!isTauriRuntime() && (
            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-app-surface/70 border border-app-border cursor-pointer hover:border-app-accent/40 transition-colors">
              <input
                type="checkbox"
                checked={includeStarterPack}
                onChange={(e) => setIncludeStarterPack(e.target.checked)}
                className="mt-0.5 rounded accent-[#A3E635]"
              />
              <div className="text-xs">
                <div className="font-semibold text-app-text flex items-center gap-1.5">
                  <Disc3 className="w-3.5 h-3.5 text-app-accent" />
                  Gerar pacote inicial de áudios WAV PCM reais para avaliação imediata
                </div>
                <p className="text-app-muted mt-0.5">
                  Cria amostras reais decodificadas em 48 kHz para testar reprodução simultânea, WSOLA Speed (0.5x–2.0x) e corte no Editor de Waveform.
                </p>
              </div>
            </label>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-400">
              {errorMsg}
            </div>
          )}

          <div className="pt-2 flex items-center justify-between gap-4">
            <div className="text-[11px] text-app-muted">
              Você poderá alterar ou migrar esta pasta a qualquer momento nas Configurações.
            </div>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-2.5 rounded-xl bg-app-accent hover:brightness-110 disabled:opacity-50 text-black font-bold text-xs flex items-center gap-2 shadow-lime transition-all shrink-0"
            >
              <CheckCircle2 className="w-4 h-4" />
              {isSubmitting ? "Sincronizando..." : "Iniciar Biblioteca"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
