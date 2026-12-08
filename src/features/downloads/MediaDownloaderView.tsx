import React, { useEffect, useState } from "react";
import {
  Youtube,
  Instagram,
  Download,
  Music,
  FileAudio,
  Sparkles,
  CheckCircle2,
  XCircle,
  Loader2,
  Play,
  AudioWaveform,
  Search,
  AlertCircle,
  Square,
  Link2,
  FolderOpen,
  Edit3,
  Trash2,
} from "lucide-react";
import { useI18n } from "@/i18n";
import {
  apiCancelMediaDownload,
  apiCheckExternalTools,
  apiClearDownloadHistory,
  apiInstallYtDlp,
  apiListDownloadTasks,
  apiProbeMediaUrl,
  apiStartMediaDownload,
  isTauriRuntime,
} from "@/services/soundpadApi";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import {
  DownloadTaskStatus,
  ExternalToolStatus,
  MediaMetadataPreview,
  SoundRecord,
} from "@/types/soundpad";
import { formatDuration } from "@/utils/format";

interface MediaDownloaderViewProps {
  libraryPath: string | null;
  onSoundImported: (sound?: SoundRecord) => void;
  onPlaySound: (sound: SoundRecord) => void;
}

export const MediaDownloaderView: React.FC<MediaDownloaderViewProps> = ({
  libraryPath,
  onSoundImported,
  onPlaySound,
}) => {
  const { t } = useI18n();
  const [selectedPlatform, setSelectedPlatform] = useState<"youtube" | "instagram">(
    "youtube"
  );
  const [urlInput, setUrlInput] = useState("");
  const [targetFormat, setTargetFormat] = useState<"mp3" | "wav" | "flac">("mp3");
  const [customFilename, setCustomFilename] = useState("");
  const [downloadFolder, setDownloadFolder] = useState(libraryPath || "");
  const [preview, setPreview] = useState<MediaMetadataPreview | null>(null);
  const [isProbing, setIsProbing] = useState(false);
  const [isInstallingYtDlp, setIsInstallingYtDlp] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [tasks, setTasks] = useState<DownloadTaskStatus[]>([]);
  const [toolsStatus, setToolsStatus] = useState<ExternalToolStatus | null>(null);

  const openInEditor = useSoundpadStore((s) => s.openInEditor);
  const pushNotification = useSoundpadStore((s) => s.pushNotification);

  useEffect(() => {
    if (libraryPath && !downloadFolder) {
      setDownloadFolder(libraryPath);
    }
  }, [libraryPath, downloadFolder]);

  useEffect(() => {
    apiCheckExternalTools()
      .then(setToolsStatus)
      .catch(() => {});
  }, []);

  const onSoundImportedRef = React.useRef(onSoundImported);
  onSoundImportedRef.current = onSoundImported;
  const tRef = React.useRef(t);
  tRef.current = t;

  // Load existing session history once on mount (zero idle polling when no downloads run)
  useEffect(() => {
    let mounted = true;
    apiListDownloadTasks()
      .then((list) => {
        if (mounted) setTasks(list);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const hasActiveDownload = tasks.some(
    (item) =>
      item.status === "fetching" ||
      item.status === "downloading" ||
      item.status === "converting"
  );

  // Only poll while a download is actively queued/downloading/converting
  useEffect(() => {
    if (!hasActiveDownload) return;
    let mounted = true;
    const poll = async () => {
      try {
        const list = await apiListDownloadTasks();
        if (!mounted) return;
        setTasks((prev) => {
          for (const item of list) {
            const old = prev.find((p) => p.task_id === item.task_id);
            if (old && old.status !== "completed" && item.status === "completed") {
              onSoundImportedRef.current(item.imported_sound || undefined);
              pushNotification({
                type: "success",
                title: tRef.current("downloader.completedTitle"),
                message: tRef.current("downloader.completedMsg", {
                  title: item.title,
                }),
              });
            }
          }
          return list;
        });
      } catch {
        // ignore
      }
    };

    const timer = window.setInterval(poll, 500);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [hasActiveDownload, pushNotification]);

  const handleUrlChange = (val: string) => {
    setUrlInput(val);
    setErrorMessage(null);
    const lower = val.toLowerCase();
    if (lower.includes("instagram.com")) {
      setSelectedPlatform("instagram");
    } else if (lower.includes("youtube.com") || lower.includes("youtu.be")) {
      setSelectedPlatform("youtube");
    }
  };

  const handleProbeMetadata = async () => {
    if (!urlInput.trim()) {
      setErrorMessage(t("downloader.urlRequiredProbe"));
      return;
    }
    setIsProbing(true);
    setErrorMessage(null);
    try {
      const meta = await apiProbeMediaUrl(urlInput.trim());
      setPreview(meta);
      setCustomFilename((prev) =>
        prev.trim() ? prev : meta.suggested_filename || meta.title
      );
      if (meta.platform === "instagram" || meta.platform === "youtube") {
        setSelectedPlatform(meta.platform);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
      setPreview(null);
    } finally {
      setIsProbing(false);
    }
  };

  const handlePickDownloadFolder = async () => {
    if (!isTauriRuntime()) return;
    try {
      const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: t("downloader.pickFolderTitle"),
      });
      if (typeof selected === "string" && selected.trim()) {
        setDownloadFolder(selected.trim());
      }
    } catch {
      // ignore
    }
  };

  const handleInstallYtDlp = async () => {
    setIsInstallingYtDlp(true);
    setErrorMessage(null);
    try {
      const nextTools = await apiInstallYtDlp();
      setToolsStatus(nextTools);
      pushNotification({
        type: "success",
        title: t("downloader.ytDlpInstalledTitle"),
        message: t("downloader.ytDlpInstalledMsg"),
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setIsInstallingYtDlp(false);
    }
  };

  const handleStartImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) {
      setErrorMessage(t("downloader.urlRequiredDownload"));
      return;
    }

    setErrorMessage(null);
    try {
      const task = await apiStartMediaDownload(
        urlInput.trim(),
        customFilename.trim() || preview?.title,
        targetFormat,
        downloadFolder.trim() || libraryPath || undefined
      );
      setTasks((prev) => [task, ...prev]);
      setUrlInput("");
      setPreview(null);
      setCustomFilename("");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancelTask = async (taskId: string) => {
    await apiCancelMediaDownload(taskId);
    const updated = await apiListDownloadTasks();
    setTasks(updated);
  };

  const handleClearHistory = async () => {
    try {
      const remaining = await apiClearDownloadHistory();
      setTasks(remaining);
    } catch {
      // ignore
    }
  };

  const hasFinishedTasks = tasks.some(
    (item) =>
      item.status === "completed" ||
      item.status === "failed" ||
      item.status === "cancelled"
  );

  const isYoutube = selectedPlatform === "youtube";

  return (
    <div className="flex-1 h-full overflow-y-auto px-6 py-6 bg-app-bg select-none">
      <div className="max-w-3xl mx-auto space-y-5 pb-12">
        {/* Clean Header (matches Settings & Guide) */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center border shrink-0 ${
                isYoutube
                  ? "bg-red-500/10 border-red-500/30 text-red-400"
                  : "bg-pink-500/10 border-pink-500/30 text-pink-400"
              }`}
            >
              {isYoutube ? (
                <Youtube className="w-4 h-4" />
              ) : (
                <Instagram className="w-4 h-4" />
              )}
            </div>
            <div>
              <h1 className="text-lg font-extrabold text-app-text tracking-tight">
                {isYoutube
                  ? t("downloader.youtubeTitle")
                  : t("downloader.instagramTitle")}
              </h1>
              <p className="text-xs text-app-muted mt-0.5">
                {t("downloader.subtitle")}
              </p>
            </div>
          </div>
        </header>

        {/* Segmented Platform Switcher */}
        <div className="inline-flex items-center p-1 rounded-xl bg-app-card/80 border border-app-border gap-1">
          <button
            type="button"
            onClick={() => setSelectedPlatform("youtube")}
            className={`h-8 px-3.5 rounded-lg text-xs font-bold flex items-center gap-2 transition-all ${
              isYoutube
                ? "bg-app-accent text-[#090c05] shadow-sm"
                : "text-app-muted hover:text-app-text"
            }`}
          >
            <Youtube className="w-3.5 h-3.5" />
            <span>{t("downloader.youtubeTab")}</span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedPlatform("instagram")}
            className={`h-8 px-3.5 rounded-lg text-xs font-bold flex items-center gap-2 transition-all ${
              !isYoutube
                ? "bg-app-accent text-[#090c05] shadow-sm"
                : "text-app-muted hover:text-app-text"
            }`}
          >
            <Instagram className="w-3.5 h-3.5" />
            <span>{t("downloader.instagramTab")}</span>
          </button>
        </div>

        {/* Studio Media Extraction Card */}
        <section className="p-5 rounded-2xl bg-app-card/55 border border-app-border space-y-4">
          <form onSubmit={handleStartImport} className="space-y-3">
            <div className="p-1.5 rounded-xl bg-app-bg border border-app-border-strong flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 focus-within:border-app-accent transition-colors">
              <div className="flex items-center flex-1 pl-3 gap-2">
                <Link2 className="w-4 h-4 text-app-subtle shrink-0" />
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => handleUrlChange(e.target.value)}
                  placeholder={
                    isYoutube
                      ? "https://www.youtube.com/watch?v=..."
                      : "https://www.instagram.com/reel/..."
                  }
                  className="w-full py-2 bg-transparent text-xs text-app-text font-mono placeholder:font-sans placeholder:text-app-subtle focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleProbeMetadata}
                  disabled={isProbing || !urlInput.trim()}
                  title={t("downloader.analyzeTooltip")}
                  className="h-9 px-3 rounded-lg bg-app-surface hover:bg-app-hover disabled:opacity-35 border border-app-border text-xs font-semibold text-app-text flex items-center gap-1.5 transition-colors"
                >
                  {isProbing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-app-accent" />
                  ) : (
                    <Search className="w-3.5 h-3.5 text-app-muted" />
                  )}
                  <span>{t("downloader.analyze")}</span>
                </button>

                <button
                  type="submit"
                  className="h-9 px-5 rounded-lg bg-app-accent hover:brightness-110 text-black font-bold text-xs flex items-center justify-center gap-1.5 shadow-lime transition-all"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t("downloader.convert")}</span>
                </button>
              </div>
            </div>

            {/* Always-visible Custom Filename Input */}
            <div className="p-1.5 rounded-xl bg-app-bg border border-app-border flex items-center gap-2 focus-within:border-app-accent transition-colors">
              <div className="flex items-center flex-1 pl-2.5 gap-2 min-w-0">
                <Edit3 className="w-3.5 h-3.5 text-app-accent shrink-0" />
                <input
                  type="text"
                  value={customFilename}
                  onChange={(e) => setCustomFilename(e.target.value)}
                  aria-label={t("downloader.customNameLabel")}
                  placeholder={t("downloader.customNamePlaceholder")}
                  className="w-full py-1.5 bg-transparent text-xs text-app-text placeholder:text-app-subtle focus:outline-none"
                />
              </div>
              <span className="pr-2.5 text-[11px] font-mono text-app-subtle shrink-0">
                .{targetFormat}
              </span>
            </div>

            {/* Codec Selector */}
            <div className="flex items-center justify-center gap-2 pt-1">
              <span className="text-[11px] text-app-subtle font-medium">
                {t("downloader.outputFormat")}
              </span>
              <div className="inline-flex p-0.5 rounded-lg bg-app-bg border border-app-border">
                {(["mp3", "wav", "flac"] as const).map((fmt) => {
                  const active = targetFormat === fmt;
                  return (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setTargetFormat(fmt)}
                      className={`px-3 py-1 rounded-md text-[11px] font-mono font-bold uppercase flex items-center gap-1 transition-all ${
                        active
                          ? "bg-app-card text-app-accent border border-app-border-strong"
                          : "text-app-muted hover:text-app-text"
                      }`}
                    >
                      {fmt === "mp3" ? (
                        <Music className="w-3 h-3" />
                      ) : (
                        <FileAudio className="w-3 h-3" />
                      )}
                      <span>{fmt}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            {/* Destination Folder Selector */}
            <div className="pt-2 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-app-inset border border-app-border text-left">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <FolderOpen className="w-3.5 h-3.5 text-app-accent shrink-0" />
                <div className="min-w-0 flex-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-app-subtle block leading-none">
                    {t("downloader.saveFolderLabel")}
                  </span>
                  <span
                    title={
                      downloadFolder ||
                      libraryPath ||
                      t("downloader.selectFolderPlaceholder")
                    }
                    className="text-[11px] font-mono text-app-text truncate block mt-0.5"
                  >
                    {downloadFolder ||
                      libraryPath ||
                      t("downloader.selectFolderPlaceholder")}
                  </span>
                </div>
              </div>
              {isTauriRuntime() && (
                <button
                  type="button"
                  onClick={handlePickDownloadFolder}
                  className="h-7 px-2.5 rounded-lg bg-app-card hover:bg-app-hover border border-app-border text-[11px] font-semibold text-app-text shrink-0 transition-colors"
                >
                  {t("downloader.changeFolder")}
                </button>
              )}
            </div>
          </form>

          {/* Metadata Preview */}
          {preview && (
            <div className="mt-5 p-3.5 rounded-xl bg-app-inset border border-app-accent/40 text-left space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-app-accent flex items-center gap-1">
                  <Sparkles className="w-3 h-3" /> {t("downloader.previewReady")}
                </span>
                <span className="text-[11px] font-mono text-app-muted">
                  {formatDuration(preview.duration_seconds * 1000)}
                </span>
              </div>
              <div className="text-xs font-bold text-app-text">
                {preview.title}
              </div>
            </div>
          )}

          {errorMessage && (
            <div className="mt-4 p-3 rounded-xl bg-red-500/10 border border-red-500/30 flex items-center gap-2.5 text-left text-xs text-red-400">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {toolsStatus &&
            (!toolsStatus.yt_dlp_available || !toolsStatus.ffmpeg_available) && (
              <div className="mt-4 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3 text-left text-[11px] text-amber-200">
                <div>
                  <span className="font-bold">{t("downloader.missingDep")} </span>
                  {!toolsStatus.yt_dlp_available && "yt-dlp "}
                  {!toolsStatus.ffmpeg_available && "FFmpeg "}
                  {!toolsStatus.yt_dlp_available && (
                    <span className="text-amber-200/80">
                      {t("downloader.missingDepHint")}
                    </span>
                  )}
                </div>
                {!toolsStatus.yt_dlp_available && isTauriRuntime() && (
                  <button
                    type="button"
                    disabled={isInstallingYtDlp}
                    onClick={handleInstallYtDlp}
                    className="h-8 px-3 rounded-lg bg-app-accent-bright text-[#090c05] font-extrabold text-[11px] flex items-center gap-1.5 shrink-0 shadow-lime"
                  >
                    {isInstallingYtDlp ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isInstallingYtDlp
                        ? t("downloader.installingYtDlp")
                        : t("downloader.installYtDlpBtn")}
                    </span>
                  </button>
                )}
              </div>
            )}
        </section>

        {/* Active Queue */}
        {tasks.length > 0 && (
          <div className="mt-6 space-y-2">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-app-subtle">
                {t("downloader.sessionHistory", { count: tasks.length })}
              </div>
              {hasFinishedTasks && (
                <button
                  type="button"
                  onClick={handleClearHistory}
                  className="h-6 px-2.5 rounded-md bg-app-card hover:bg-red-500/15 border border-app-border hover:border-red-500/35 text-[11px] font-semibold text-app-muted hover:text-red-300 flex items-center gap-1.5 transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{t("downloader.clearHistory")}</span>
                </button>
              )}
            </div>

            {tasks.map((task) => {
              const isRunning =
                task.status === "downloading" ||
                task.status === "converting" ||
                task.status === "fetching";
              return (
                <div
                  key={task.task_id}
                  className="p-3.5 rounded-xl bg-app-card border border-app-border space-y-2"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase bg-app-surface border border-app-border text-app-muted">
                          .{task.format}
                        </span>
                        <span className="text-xs font-bold text-app-text truncate">
                          {task.title}
                        </span>
                      </div>
                      <p className="text-[11px] text-app-muted mt-0.5">
                        {task.error_message || task.status_detail}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isRunning && (
                        <button
                          onClick={() => handleCancelTask(task.task_id)}
                          className="h-7 px-2.5 rounded-md bg-red-500/15 hover:bg-red-500/25 text-red-400 text-[11px] font-semibold flex items-center gap-1"
                        >
                          <Square className="w-2.5 h-2.5 fill-current" />
                          {t("downloader.cancel")}
                        </button>
                      )}

                      {task.status === "completed" && task.imported_sound && (
                        <>
                          <button
                            onClick={() => onPlaySound(task.imported_sound!)}
                            className="h-7 px-2.5 rounded-md bg-app-accent text-black text-[11px] font-bold flex items-center gap-1"
                          >
                            <Play className="w-3 h-3 fill-current" />
                            {t("downloader.play")}
                          </button>
                          <button
                            onClick={() =>
                              openInEditor(task.imported_sound!.id)
                            }
                            className="h-7 px-2.5 rounded-md bg-app-surface hover:bg-app-hover border border-app-border text-[11px] font-semibold text-app-text flex items-center gap-1"
                          >
                            <AudioWaveform className="w-3 h-3 text-app-accent" />
                            {t("downloader.trim")}
                          </button>
                        </>
                      )}

                      {task.status === "completed" && (
                        <CheckCircle2 className="w-4 h-4 text-app-accent" />
                      )}
                      {task.status === "failed" && (
                        <XCircle className="w-4 h-4 text-red-400" />
                      )}
                    </div>
                  </div>

                  <div className="w-full h-1 rounded-full bg-app-bg overflow-hidden">
                    <div
                      className={`h-full transition-all duration-200 ${
                        task.status === "failed" || task.status === "cancelled"
                          ? "bg-red-500"
                          : "bg-app-accent"
                      }`}
                      style={{ width: `${Math.max(4, task.progress_percent)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
