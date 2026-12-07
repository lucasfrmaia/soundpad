import React, { useEffect, useRef, useState } from "react";
import { Edit3, X, Check } from "lucide-react";
import { useI18n } from "@/i18n";
import { SoundRecord } from "@/types/soundpad";

interface RenameSoundModalProps {
  sound: SoundRecord | null;
  onConfirm: (soundId: string, newTitle: string) => void;
  onCancel: () => void;
}

export const RenameSoundModal: React.FC<RenameSoundModalProps> = ({
  sound,
  onConfirm,
  onCancel,
}) => {
  const { t } = useI18n();
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!sound) return;
    setValue(sound.title);
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [sound]);

  useEffect(() => {
    if (!sound) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sound, onCancel]);

  if (!sound) return null;

  const trimmed = value.trim();
  const canSave = trimmed.length > 0 && trimmed !== sound.title;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed) return;
    if (trimmed !== sound.title) {
      onConfirm(sound.id, trimmed);
    }
    onCancel();
  };

  return (
    <div
      onClick={onCancel}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-sound-dialog-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-app-card border border-app-border-strong shadow-popover p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-app-accent/14 border border-app-accent/35 text-app-accent flex items-center justify-center shrink-0">
              <Edit3 className="w-4 h-4" />
            </div>
            <div>
              <h3
                id="rename-sound-dialog-title"
                className="text-sm font-bold text-app-text"
              >
                {t("rename.title")}
              </h3>
              <p className="text-[11px] text-app-muted mt-0.5">
                {t("rename.desc")}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label={t("common.cancel")}
            className="p-1.5 rounded-lg text-app-muted hover:text-app-text hover:bg-app-hover transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="rename-sound-input"
              className="block text-[11px] font-semibold uppercase tracking-wider text-app-subtle mb-1.5"
            >
              {t("rename.label")}
            </label>
            <div className="flex items-center gap-2">
              <input
                ref={inputRef}
                id="rename-sound-input"
                type="text"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                aria-label={t("card.renameInput")}
                className="flex-1 min-w-0 h-10 px-3.5 rounded-xl bg-app-inset border border-app-border-strong focus:border-app-accent text-sm font-semibold text-app-text placeholder:text-app-subtle focus:outline-none transition-colors"
              />
              {sound.format && (
                <span className="h-10 px-3 rounded-xl bg-app-inset border border-app-border text-xs font-mono uppercase text-app-subtle flex items-center shrink-0">
                  .{sound.format.toLowerCase()}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="h-9 px-4 rounded-xl text-xs font-medium text-app-muted hover:text-app-text bg-app-inset hover:bg-app-hover border border-app-border transition-colors"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={!trimmed}
              className={`h-9 px-4 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition-all ${
                canSave
                  ? "bg-app-accent-bright hover:brightness-105 text-[#090c05] shadow-lime"
                  : "bg-app-accent/80 hover:bg-app-accent text-[#090c05] disabled:opacity-40"
              }`}
            >
              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>{t("rename.save")}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
