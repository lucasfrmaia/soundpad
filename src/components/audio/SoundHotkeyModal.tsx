import React, { useEffect, useMemo, useState } from "react";
import { Keyboard, X, Check, Trash2, AlertTriangle } from "lucide-react";
import { useI18n } from "@/i18n";
import { apiSetHotkeysSuspended } from "@/services/soundpadApi";
import { SoundRecord } from "@/types/soundpad";
import {
  captureHotkeyFromEvent,
  formatHotkeyTokens,
  normalizeHotkey,
} from "@/utils/hotkey";

interface SoundHotkeyModalProps {
  sound: SoundRecord | null;
  allSounds: SoundRecord[];
  stopAllHotkey: string;
  onSave: (soundId: string, hotkey: string | null) => Promise<void>;
  onClose: () => void;
}

export const SoundHotkeyModal: React.FC<SoundHotkeyModalProps> = ({
  sound,
  allSounds,
  stopAllHotkey,
  onSave,
  onClose,
}) => {
  const { t } = useI18n();
  const [draftHotkey, setDraftHotkey] = useState<string | null>(null);
  const [hintError, setHintError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Sync draft when modal opens for a sound
  useEffect(() => {
    if (!sound) return;
    setDraftHotkey(sound.hotkey ?? null);
    setHintError(null);
    setSaving(false);
  }, [sound]);

  // Suspend OS-level global hotkeys while modal is open so existing combos can be captured cleanly
  useEffect(() => {
    if (!sound) return;
    apiSetHotkeysSuspended(true).catch(() => {});
    return () => {
      apiSetHotkeysSuspended(false).catch(() => {});
    };
  }, [sound]);

  // Capture any key combination directly while modal is open
  useEffect(() => {
    if (!sound) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (saving) return;

      const res = captureHotkeyFromEvent(e);
      if (res.status === "ignore") return;
      if (res.status === "cancel") {
        onClose();
        return;
      }
      if (res.status === "needs_modifier") {
        setHintError(t("hotkeyModal.needsModifier", { key: res.key }));
        return;
      }
      if (res.status === "unsupported") {
        setHintError(t("hotkeyModal.unsupported"));
        return;
      }

      setHintError(null);
      setDraftHotkey(res.combo);
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [sound, saving, onClose, t]);

  const conflictInfo = useMemo(() => {
    if (!sound || !draftHotkey) return null;
    const norm = normalizeHotkey(draftHotkey);
    if (norm && norm === normalizeHotkey(stopAllHotkey)) {
      return { type: "stop_all" as const };
    }
    const other = allSounds.find(
      (s) => s.id !== sound.id && normalizeHotkey(s.hotkey) === norm
    );
    if (other) {
      return { type: "sound" as const, title: other.title };
    }
    return null;
  }, [sound, draftHotkey, stopAllHotkey, allSounds]);

  if (!sound) return null;

  const isStopAllConflict = conflictInfo?.type === "stop_all";
  const tokens = draftHotkey ? formatHotkeyTokens(draftHotkey) : [];
  const canSave = Boolean(draftHotkey) && !isStopAllConflict && !saving;

  const handleSave = async () => {
    if (!canSave || !draftHotkey) return;
    setSaving(true);
    setHintError(null);
    try {
      await onSave(sound.id, draftHotkey);
      onClose();
    } catch (err) {
      setHintError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    if (saving) return;
    setSaving(true);
    setHintError(null);
    try {
      await onSave(sound.id, null);
      onClose();
    } catch (err) {
      setHintError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sound-hotkey-dialog-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-app-card border border-app-border-strong shadow-popover p-6"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-app-accent/14 border border-app-accent/35 text-app-accent flex items-center justify-center shrink-0">
              <Keyboard className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3
                id="sound-hotkey-dialog-title"
                className="text-sm font-bold text-app-text"
              >
                {t("hotkeyModal.title")}
              </h3>
              <p className="text-[11px] text-app-muted mt-0.5 truncate">
                {t("hotkeyModal.desc", { title: sound.title })}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.cancel")}
            className="p-1.5 rounded-lg text-app-muted hover:text-app-text hover:bg-app-hover transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live Key Capture Area */}
        <div className="mt-5 space-y-3">
          <div
            className={`min-h-[96px] px-4 py-5 rounded-xl border-2 border-dashed flex flex-col items-center justify-center text-center transition-all ${
              isStopAllConflict
                ? "bg-red-500/8 border-red-500/50"
                : draftHotkey
                  ? "bg-app-accent/8 border-app-accent/55"
                  : "bg-app-inset border-app-border-strong"
            }`}
          >
            {tokens.length > 0 ? (
              <>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {tokens.map((tok, i) => (
                    <React.Fragment key={`${tok}-${i}`}>
                      {i > 0 && (
                        <span className="text-xs font-bold text-app-subtle">
                          +
                        </span>
                      )}
                      <kbd className="px-3 py-1.5 rounded-lg bg-app-card border border-app-border-strong shadow-sm text-sm font-mono font-extrabold text-app-accent">
                        {tok}
                      </kbd>
                    </React.Fragment>
                  ))}
                </div>
                <span className="text-[11px] text-app-muted mt-2.5">
                  {t("hotkeyModal.clickToRecord")}
                </span>
              </>
            ) : (
              <>
                <span className="text-xs font-bold text-app-accent animate-pulse">
                  {t("hotkeyModal.listening")}
                </span>
                <span className="text-[11px] text-app-muted mt-1.5 leading-relaxed">
                  {t("hotkeyModal.listeningHint")}
                </span>
              </>
            )}
          </div>

          {/* Conflict / Validation Feedback */}
          {hintError && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 text-[11px] text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>{hintError}</span>
            </div>
          )}

          {!hintError && conflictInfo?.type === "stop_all" && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/40 text-[11px] text-red-300 flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
              <span>{t("hotkeyModal.conflictStopAll")}</span>
            </div>
          )}

          {!hintError && conflictInfo?.type === "sound" && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 text-[11px] text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>
                {t("hotkeyModal.conflictSound", { title: conflictInfo.title })}
              </span>
            </div>
          )}

          {tokens.length > 0 && !hintError && !conflictInfo && (
            <p className="text-[11px] text-app-subtle leading-relaxed">
              {t("hotkeyModal.listeningHint")}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="mt-5 pt-4 border-t border-app-border flex flex-wrap items-center justify-between gap-2">
          <div>
            {sound.hotkey && (
              <button
                type="button"
                disabled={saving}
                onClick={handleRemove}
                className="h-9 px-3 rounded-xl text-xs font-semibold text-red-400 hover:bg-red-500/12 border border-red-500/30 flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t("hotkeyModal.remove")}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="h-9 px-4 rounded-xl text-xs font-medium text-app-muted hover:text-app-text bg-app-inset hover:bg-app-hover border border-app-border transition-colors"
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              disabled={!canSave}
              onClick={handleSave}
              className="h-9 px-4 rounded-xl text-xs font-extrabold bg-app-accent-bright hover:brightness-105 text-[#090c05] shadow-lime flex items-center gap-1.5 transition-all disabled:opacity-40 disabled:shadow-none"
            >
              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>
                {saving ? t("hotkeyModal.saving") : t("hotkeyModal.save")}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
