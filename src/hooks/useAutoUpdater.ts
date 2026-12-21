import { useEffect } from "react";
import { useUpdaterStore } from "@/stores/useUpdaterStore";

const INITIAL_DELAY_MS = 2_500;

/**
 * Triggers the throttled startup update check once shortly after launch
 * and exposes the reactive updater state & actions for the top bar.
 */
export function useAutoUpdater() {
  const loadCurrentVersion = useUpdaterStore((s) => s.loadCurrentVersion);
  const initOnStartup = useUpdaterStore((s) => s.initOnStartup);

  useEffect(() => {
    // Load the real installed app version immediately so About always shows the exact version
    loadCurrentVersion().catch(() => {});

    const timer = window.setTimeout(() => {
      initOnStartup().catch(() => {});
    }, INITIAL_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [initOnStartup, loadCurrentVersion]);
}
