import { useEffect, useRef, useState } from "react";
import {
  apiStopAllSounds,
  apiStopAppAudioCapture,
  isTauriRuntime,
} from "@/services/soundpadApi";

export type AutoUpdaterStatus = "idle" | "downloading" | "installing";

export interface AutoUpdaterState {
  status: AutoUpdaterStatus;
  version: string | null;
  progress: number | null;
}

const INITIAL_DELAY_MS = 3_000;
const RECHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours

export function useAutoUpdater(): AutoUpdaterState {
  const [state, setState] = useState<AutoUpdaterState>({
    status: "idle",
    version: null,
    progress: null,
  });
  const runningRef = useRef(false);

  useEffect(() => {
    if (!isTauriRuntime() || import.meta.env.DEV) {
      return;
    }

    let cancelled = false;

    const runUpdateCheck = async () => {
      if (runningRef.current || cancelled) return;
      runningRef.current = true;

      try {
        const { check } = await import("@tauri-apps/plugin-updater");
        const update = await check({ timeout: 15_000 });
        if (!update || cancelled) {
          return;
        }

        let totalBytes = 0;
        let downloadedBytes = 0;

        setState({
          status: "downloading",
          version: update.version,
          progress: 0,
        });

        await update.download((event) => {
          if (cancelled) return;
          if (event.event === "Started") {
            totalBytes = event.data.contentLength ?? 0;
            downloadedBytes = 0;
            setState({
              status: "downloading",
              version: update.version,
              progress: totalBytes > 0 ? 0 : null,
            });
          } else if (event.event === "Progress") {
            downloadedBytes += event.data.chunkLength;
            const pct =
              totalBytes > 0
                ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
                : null;
            setState({
              status: "downloading",
              version: update.version,
              progress: pct,
            });
          } else if (event.event === "Finished") {
            setState({
              status: "installing",
              version: update.version,
              progress: 100,
            });
          }
        });

        if (cancelled) {
          await update.close().catch(() => {});
          return;
        }

        setState({
          status: "installing",
          version: update.version,
          progress: 100,
        });

        // Stop active audio & capture cleanly before the installer restarts the app
        await Promise.allSettled([
          apiStopAllSounds(),
          apiStopAppAudioCapture(),
        ]);

        await update.install({ restartAfterInstall: true });

        // Fallback relaunch for platforms where install() does not exit automatically
        const { relaunch } = await import("@tauri-apps/plugin-process");
        await relaunch();
      } catch {
        // Silently ignore offline / missing-release / transient network errors
        if (!cancelled) {
          setState({ status: "idle", version: null, progress: null });
        }
      } finally {
        runningRef.current = false;
      }
    };

    const initialTimer = window.setTimeout(runUpdateCheck, INITIAL_DELAY_MS);
    const intervalTimer = window.setInterval(
      runUpdateCheck,
      RECHECK_INTERVAL_MS
    );

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalTimer);
    };
  }, []);

  return state;
}
