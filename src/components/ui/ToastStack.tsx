import React, { useRef, useState } from "react";
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from "lucide-react";
import { useI18n } from "@/i18n";
import { ToastNotification } from "@/stores/useSoundpadStore";

interface ToastItemProps {
  notification: ToastNotification;
  onDismiss: (id: string) => void;
}

const SWIPE_DISMISS_THRESHOLD = 72;

const SwipeableToast: React.FC<ToastItemProps> = ({
  notification,
  onDismiss,
}) => {
  const { t } = useI18n();
  const [offsetX, setOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const startXRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);

  const triggerDismiss = (direction: 1 | -1 = 1) => {
    if (isExiting) return;
    setIsExiting(true);
    setIsDragging(false);
    setOffsetX(direction * 360);
    window.setTimeout(() => {
      onDismiss(notification.id);
    }, 170);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Allow clicking close button or selecting text inside without fighting pointer capture unless dragged
    if (e.button !== 0 || isExiting) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button")) return;
    startXRef.current = e.clientX;
    startTimeRef.current = performance.now();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || startXRef.current === null || isExiting) return;
    const deltaX = e.clientX - startXRef.current;
    setOffsetX(deltaX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || startXRef.current === null) return;
    const deltaX = e.clientX - startXRef.current;
    const elapsed = Math.max(1, performance.now() - startTimeRef.current);
    const velocity = Math.abs(deltaX) / elapsed; // px per ms
    startXRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (
      Math.abs(deltaX) >= SWIPE_DISMISS_THRESHOLD ||
      (Math.abs(deltaX) >= 32 && velocity > 0.45)
    ) {
      triggerDismiss(deltaX < 0 ? -1 : 1);
    } else {
      setIsDragging(false);
      setOffsetX(0);
    }
  };

  const handlePointerCancel = () => {
    startXRef.current = null;
    setIsDragging(false);
    if (!isExiting) setOffsetX(0);
  };

  const opacity = isExiting
    ? 0
    : Math.max(0.18, 1 - Math.abs(offsetX) / 220);

  const barColorClass =
    notification.type === "error"
      ? "bg-red-400/70"
      : notification.type === "warning"
        ? "bg-amber-400/75"
        : "bg-app-accent/80";

  return (
    <div
      role="status"
      title={t("toast.swipeToClose")}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      style={{
        transform: `translate3d(${offsetX}px, 0, 0)`,
        opacity,
        transition: isDragging
          ? "none"
          : "transform 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease",
        touchAction: "pan-y",
      }}
      className={`toast-enter pointer-events-auto relative overflow-hidden p-3.5 rounded-xl bg-app-card/95 backdrop-blur-md border border-app-border-strong shadow-popover flex items-start justify-between gap-3 ${
        isDragging ? "cursor-grabbing select-none" : "cursor-grab"
      }`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {notification.type === "success" ? (
          <CheckCircle2 className="w-4 h-4 text-app-accent shrink-0 mt-0.5" />
        ) : notification.type === "error" ? (
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
        ) : notification.type === "warning" ? (
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        ) : (
          <Info className="w-4 h-4 text-app-accent shrink-0 mt-0.5" />
        )}
        <div className="text-xs min-w-0">
          <div className="font-semibold text-app-text break-words">
            {notification.title}
          </div>
          {notification.message && (
            <div className="text-app-muted mt-0.5 break-words">
              {notification.message}
            </div>
          )}
        </div>
      </div>

      <button
        type="button"
        aria-label={t("app.closeNotification")}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          triggerDismiss(1);
        }}
        className="p-1 -m-1 rounded-lg text-app-subtle hover:text-app-text hover:bg-app-hover transition-colors shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>

      {/* Subtle countdown bar */}
      <span
        aria-hidden="true"
        style={{
          animationDuration: `${notification.durationMs}ms`,
        }}
        className={`toast-progress-bar pointer-events-none absolute bottom-0 left-0 h-[2px] w-full origin-left ${barColorClass}`}
      />
    </div>
  );
};

interface ToastStackProps {
  notifications: ToastNotification[];
  onDismiss: (id: string) => void;
}

export const ToastStack: React.FC<ToastStackProps> = ({
  notifications,
  onDismiss,
}) => {
  if (notifications.length === 0) return null;

  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none overflow-x-visible">
      {notifications.map((n) => (
        <SwipeableToast key={n.id} notification={n} onDismiss={onDismiss} />
      ))}
    </div>
  );
};
