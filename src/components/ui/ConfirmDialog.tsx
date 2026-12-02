import React from "react";
import { AlertTriangle, X } from "lucide-react";
import { useI18n } from "@/i18n";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  variant?: "danger" | "lime";
  secondaryActionLabel?: string;
  onConfirm: () => void;
  onSecondaryAction?: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  variant = "danger",
  secondaryActionLabel,
  onConfirm,
  onSecondaryAction,
  onCancel,
}) => {
  const { t } = useI18n();
  if (!open) return null;
  const resolvedCancelLabel = cancelLabel ?? t("common.cancel");

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-app-card border border-app-border shadow-card p-6 animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                variant === "danger"
                  ? "bg-red-500/15 text-red-400 border border-red-500/30"
                  : "bg-app-accent/15 text-app-accent border border-app-accent/30"
              }`}
            >
              <AlertTriangle className="w-5 h-5" />
            </div>
            <h3 className="text-base font-semibold text-app-text">{title}</h3>
          </div>
          <button
            onClick={onCancel}
            className="p-1.5 rounded-lg text-app-muted hover:text-app-text hover:bg-app-hover transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="mt-3 text-sm text-app-muted leading-relaxed">
          {description}
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5">
          <button
            onClick={onCancel}
            className="px-4 py-2 rounded-xl text-xs font-medium text-app-muted hover:text-app-text bg-app-surface hover:bg-app-hover border border-app-border transition-colors"
          >
            {resolvedCancelLabel}
          </button>
          {secondaryActionLabel && onSecondaryAction && (
            <button
              onClick={onSecondaryAction}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-app-text bg-app-surface hover:bg-app-hover border border-app-border transition-colors"
            >
              {secondaryActionLabel}
            </button>
          )}
          <button
            onClick={onConfirm}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              variant === "danger"
                ? "bg-red-500 hover:bg-red-400 text-white shadow-lg shadow-red-500/20"
                : "bg-app-accent hover:brightness-110 text-black shadow-lime"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
