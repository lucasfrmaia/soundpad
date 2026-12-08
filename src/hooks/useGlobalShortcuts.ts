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
  const hasActiveVoices = useSoundpadStore(
    (s) => Object.keys(s.activeVoices).length > 0
  );
  const setEngineSnapshot = useSoundpadStore((s) => s.setEngineSnapshot);
  const upsertActiveVoice = useSoundpadStore((s) => s.upsertActiveVoice);
  const clearActiveVoices = useSoundpadStore((s) => s.clearActiveVoices);
  const pushNotification = useSoundpadStore((s) => s.pushNotification);

  // One-shot sync on startup and whenever audio routing settings change (zero idle polling!)
  useEffect(() => {
    let active = true;
    const syncOnce = () => {
      apiGetPlaybackSnapshot()
        .then((snap) => {
          if (!active) return;
          setEngineSnapshot(snap.active_voices, snap.active_output_device);
        })
        .catch(() => {});
    };
    syncOnce();
    const settleTimer = window.setTimeout(syncOnce, 450);
    return () => {
      active = false;
      window.clearTimeout(settleTimer);
    };
  }, [
    setEngineSnapshot,
    settings?.routing_mode,
    settings?.output_device_name,
    settings?.monitor_device_name,
    settings?.apo_mic_endpoint_guid,
  ]);

  // Demand-driven playback progress sync: ONLY runs while at least one sound is actively playing.
  // When idle (0 active voices), ZERO timers run and ZERO IPC calls are sent (0% background CPU).
  useEffect(() => {
    if (!hasActiveVoices) return;

    let active = true;
    let inFlight = false;
    let timerId: number | null = null;
    const shouldInvalidateOnFinish =
      settings !== undefined &&
      (!settings.persist_individual_volume ||
        !settings.persist_individual_speed);

    const scheduleNext = () => {
      if (!active) return;
      // Throttle heavily while minimized / behind fullscreen games like League of Legends
      const delay = document.hidden ? 600 : 120;
      timerId = window.setTimeout(tick, delay);
    };

    const tick = async () => {
      if (!active) return;
      if (inFlight) {
        scheduleNext();
        return;
      }
      inFlight = true;
      try {
        const snap = await apiGetPlaybackSnapshot();
        if (!active) return;
        setEngineSnapshot(snap.active_voices, snap.active_output_device);
        if (snap.finished_sound_ids.length > 0 && shouldInvalidateOnFinish) {
          queryClient.invalidateQueries({ queryKey: ["sounds"] });
        }
        if (snap.active_voices.length > 0) {
          scheduleNext();
        }
      } catch {
        scheduleNext();
      } finally {
        inFlight = false;
      }
    };

    scheduleNext();

    return () => {
      active = false;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [
    hasActiveVoices,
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

  // In-window hotkey listener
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
        clearActiveVoices();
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
          const status = await apiPlaySound(s.id);
          upsertActiveVoice(status);
          queryClient.invalidateQueries({ queryKey: ["sounds"] });
          break;
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    settings?.stop_all_hotkey,
    sounds,
    queryClient,
    pushNotification,
    upsertActiveVoice,
    clearActiveVoices,
    t,
  ]);
}
