import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/i18n";
import {
  apiGetPlaybackSnapshot,
  apiPlaySound,
  apiStopAllSounds,
  isTauriRuntime,
} from "@/services/soundpadApi";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import { AppSettings, SoundRecord } from "@/types/soundpad";

export function useEngineSyncAndShortcuts(
  settings: AppSettings | undefined,
  sounds: SoundRecord[]
) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const setEngineSnapshot = useSoundpadStore((s) => s.setEngineSnapshot);
  const pushNotification = useSoundpadStore((s) => s.pushNotification);

  // Real-time playback state & post-playback volume/speed reset synchronization
  useEffect(() => {
    let active = true;
    let inFlight = false;
    const shouldInvalidateOnFinish =
      settings !== undefined &&
      (!settings.persist_individual_volume || !settings.persist_individual_speed);

    const tick = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const snap = await apiGetPlaybackSnapshot();
        if (!active) return;
        setEngineSnapshot(snap.active_voices, snap.active_output_device);
        if (snap.finished_sound_ids.length > 0 && shouldInvalidateOnFinish) {
          queryClient.invalidateQueries({ queryKey: ["sounds"] });
        }
      } catch {
        // ignore transient polling error
      } finally {
        inFlight = false;
      }
    };

    const interval = window.setInterval(tick, 100);
    tick();

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [
    queryClient,
    setEngineSnapshot,
    settings?.persist_individual_volume,
    settings?.persist_individual_speed,
  ]);

  // Listen to Tauri file-watcher events ("library:updated")
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlistenFn: (() => void) | null = null;

    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen("library:updated", () => {
          queryClient.invalidateQueries({ queryKey: ["sounds"] });
        })
      )
      .then((unlisten) => {
        unlistenFn = unlisten;
      })
      .catch(() => {});

    return () => {
      if (unlistenFn) unlistenFn();
    };
  }, [queryClient]);

  // Register global shortcut & in-window hotkey listener
  useEffect(() => {
    const stopAllCombo = settings?.stop_all_hotkey || "Alt+Shift+S";

    const matchesCombo = (e: KeyboardEvent, combo: string): boolean => {
      const parts = combo.toLowerCase().split("+").map((p) => p.trim());
      const needCtrl = parts.includes("ctrl") || parts.includes("control");
      const needAlt = parts.includes("alt");
      const needShift = parts.includes("shift");
      const keyPart = parts.find(
        (p) => !["ctrl", "control", "alt", "shift"].includes(p)
      );
      if (!keyPart) return false;
      return (
        e.ctrlKey === needCtrl &&
        e.altKey === needAlt &&
        e.shiftKey === needShift &&
        e.key.toLowerCase() === keyPart
      );
    };

    const onKeyDown = async (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (matchesCombo(e, stopAllCombo)) {
        e.preventDefault();
        await apiStopAllSounds();
        queryClient.invalidateQueries({ queryKey: ["sounds"] });
        pushNotification({
          type: "info",
          title: t("toast.stopAllTitle"),
          message: t("toast.stopAllMsg", { hotkey: stopAllCombo }),
        });
        return;
      }

      for (const s of sounds) {
        if (s.hotkey && matchesCombo(e, s.hotkey)) {
          e.preventDefault();
          await apiPlaySound(s.id);
          queryClient.invalidateQueries({ queryKey: ["sounds"] });
          break;
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settings?.stop_all_hotkey, sounds, queryClient, pushNotification]);
}
