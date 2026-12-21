import { create } from "zustand";
import type { Update } from "@tauri-apps/plugin-updater";
import {
  apiStopAllSounds,
  apiStopAppAudioCapture,
  isTauriRuntime,
} from "@/services/soundpadApi";
import { resolveLocale, translate } from "@/i18n";
import { useSoundpadStore } from "@/stores/useSoundpadStore";

export type UpdaterStatus =
  | "idle"
  | "checking"
  | "up_to_date"
  | "available"
  | "downloading"
  | "installing"
  | "error";

const LAST_CHECK_KEY = "vortex_updater_last_check_v1";
const DISMISSED_VER_KEY = "vortex_updater_dismissed_ver_v1";
const CACHED_AVAILABLE_KEY = "vortex_updater_cached_available_v1";

/** Automatic startup checks run at most once every 12 hours so users aren't nagged every launch. */
const STARTUP_CHECK_COOLDOWN_MS = 12 * 60 * 60 * 1000;

let pendingUpdateHandle: Update | null = null;
let startupInitDone = false;

function readStorageNumber(key: string): number | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function readStorageString(key: string): string | null {
  try {
    const raw = localStorage.getItem(key);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage errors
  }
}

/** Compares two SemVer strings (e.g. "1.0.1" > "1.0.0"). Returns >0 if a > b. */
function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function tNow(
  key: Parameters<typeof translate>[1],
  params?: Record<string, string | number>
): string {
  const lang = resolveLocale(useSoundpadStore.getState().language);
  return translate(lang, key, params);
}

interface UpdaterStoreState {
  currentVersion: string;
  status: UpdaterStatus;
  availableVersion: string | null;
  releaseNotes: string | null;
  progress: number | null;
  errorMessage: string | null;
  lastCheckedAt: number | null;
  bannerDismissedVersion: string | null;

  initOnStartup: () => Promise<void>;
  loadCurrentVersion: () => Promise<string>;
  checkForUpdates: (opts?: { manual?: boolean }) => Promise<void>;
  downloadAndInstallUpdate: () => Promise<void>;
  dismissBanner: () => void;
}

export const useUpdaterStore = create<UpdaterStoreState>((set, get) => ({
  currentVersion: "1.0.2",
  status: "idle",
  availableVersion: null,
  releaseNotes: null,
  progress: null,
  errorMessage: null,
  lastCheckedAt: readStorageNumber(LAST_CHECK_KEY),
  bannerDismissedVersion: readStorageString(DISMISSED_VER_KEY),

  loadCurrentVersion: async () => {
    let version = get().currentVersion;
    if (isTauriRuntime()) {
      try {
        const { getVersion } = await import("@tauri-apps/api/app");
        const v = await getVersion();
        if (v) {
          version = v;
          set({ currentVersion: v });
        }
      } catch {
        // ignore
      }
    }
    return version;
  },

  initOnStartup: async () => {
    if (startupInitDone) return;
    startupInitDone = true;

    const version = await get().loadCurrentVersion();

    // Reconcile cached available version against the actually installed version
    const cachedAvail = readStorageString(CACHED_AVAILABLE_KEY);
    if (cachedAvail) {
      if (compareSemver(cachedAvail, version) > 0) {
        set({
          status: "available",
          availableVersion: cachedAvail,
        });
      } else {
        // User already updated to >= cached version
        writeStorage(CACHED_AVAILABLE_KEY, null);
        writeStorage(DISMISSED_VER_KEY, null);
        set({ bannerDismissedVersion: null });
      }
    }

    if (!isTauriRuntime() || import.meta.env.DEV) {
      return;
    }

    // Throttle automatic startup check so it does NOT run every single time the user opens the app
    const lastCheck = readStorageNumber(LAST_CHECK_KEY);
    const now = Date.now();
    if (lastCheck && now - lastCheck < STARTUP_CHECK_COOLDOWN_MS) {
      return;
    }

    await get().checkForUpdates({ manual: false });
  },

  checkForUpdates: async (opts) => {
    const manual = opts?.manual ?? false;
    const currentStatus = get().status;
    if (
      currentStatus === "checking" ||
      currentStatus === "downloading" ||
      currentStatus === "installing"
    ) {
      return;
    }

    set({
      status: "checking",
      errorMessage: null,
      progress: null,
    });

    const pushNotification = useSoundpadStore.getState().pushNotification;

    if (!isTauriRuntime()) {
      const now = Date.now();
      writeStorage(LAST_CHECK_KEY, String(now));
      set({
        status: "up_to_date",
        availableVersion: null,
        releaseNotes: null,
        lastCheckedAt: now,
      });
      if (manual) {
        pushNotification({
          type: "info",
          title: tNow("updater.upToDateTitle"),
          message: tNow("updater.upToDateMsg", {
            version: get().currentVersion,
          }),
        });
      }
      return;
    }

    try {
      const { check } = await import("@tauri-apps/plugin-updater");
      const update = await check({ timeout: 15_000 });
      const now = Date.now();
      writeStorage(LAST_CHECK_KEY, String(now));

      if (update) {
        if (pendingUpdateHandle && pendingUpdateHandle !== update) {
          await pendingUpdateHandle.close().catch(() => {});
        }
        pendingUpdateHandle = update;
        writeStorage(CACHED_AVAILABLE_KEY, update.version);

        // If the user explicitly clicked "Check for updates", un-dismiss the banner for this version
        if (manual && get().bannerDismissedVersion === update.version) {
          writeStorage(DISMISSED_VER_KEY, null);
          set({ bannerDismissedVersion: null });
        }

        set({
          status: "available",
          availableVersion: update.version,
          releaseNotes: update.body ?? null,
          lastCheckedAt: now,
          errorMessage: null,
        });

        if (manual) {
          pushNotification({
            type: "success",
            title: tNow("updater.availableToastTitle", {
              version: update.version,
            }),
            message: tNow("updater.availableToastMsg"),
          });
        }
      } else {
        if (pendingUpdateHandle) {
          await pendingUpdateHandle.close().catch(() => {});
          pendingUpdateHandle = null;
        }
        writeStorage(CACHED_AVAILABLE_KEY, null);
        set({
          status: "up_to_date",
          availableVersion: null,
          releaseNotes: null,
          lastCheckedAt: now,
          errorMessage: null,
        });

        if (manual) {
          pushNotification({
            type: "success",
            title: tNow("updater.upToDateTitle"),
            message: tNow("updater.upToDateMsg", {
              version: get().currentVersion,
            }),
          });
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (manual) {
        set({
          status: "error",
          errorMessage: message,
        });
        pushNotification({
          type: "error",
          title: tNow("updater.checkErrorTitle"),
          message,
        });
      } else {
        // Stay quiet on background startup checks when offline or unreachable
        const prevAvail = get().availableVersion;
        set({
          status: prevAvail ? "available" : "idle",
          errorMessage: null,
        });
      }
    }
  },

  downloadAndInstallUpdate: async () => {
    const currentStatus = get().status;
    if (currentStatus === "downloading" || currentStatus === "installing") {
      return;
    }

    const pushNotification = useSoundpadStore.getState().pushNotification;

    if (!isTauriRuntime()) {
      return;
    }

    try {
      let update = pendingUpdateHandle;
      if (!update) {
        set({ status: "checking", errorMessage: null });
        const { check } = await import("@tauri-apps/plugin-updater");
        update = await check({ timeout: 15_000 });
        if (!update) {
          const now = Date.now();
          writeStorage(LAST_CHECK_KEY, String(now));
          writeStorage(CACHED_AVAILABLE_KEY, null);
          set({
            status: "up_to_date",
            availableVersion: null,
            lastCheckedAt: now,
          });
          pushNotification({
            type: "info",
            title: tNow("updater.upToDateTitle"),
            message: tNow("updater.upToDateMsg", {
              version: get().currentVersion,
            }),
          });
          return;
        }
        pendingUpdateHandle = update;
      }

      let totalBytes = 0;
      let downloadedBytes = 0;

      set({
        status: "downloading",
        availableVersion: update.version,
        progress: 0,
        errorMessage: null,
      });

      await update.download((event) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength ?? 0;
          downloadedBytes = 0;
          set({
            status: "downloading",
            progress: totalBytes > 0 ? 0 : null,
          });
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          const pct =
            totalBytes > 0
              ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
              : null;
          set({
            status: "downloading",
            progress: pct,
          });
        } else if (event.event === "Finished") {
          set({
            status: "installing",
            progress: 100,
          });
        }
      });

      set({
        status: "installing",
        progress: 100,
      });

      // Clear cached available version so next boot starts fresh
      writeStorage(CACHED_AVAILABLE_KEY, null);
      writeStorage(DISMISSED_VER_KEY, null);

      // Stop active audio & app capture cleanly before the installer restarts the app
      await Promise.allSettled([apiStopAllSounds(), apiStopAppAudioCapture()]);

      await update.install({ restartAfterInstall: true });

      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({
        status: "error",
        progress: null,
        errorMessage: message,
      });
      pushNotification({
        type: "error",
        title: tNow("updater.installErrorTitle"),
        message,
      });
    }
  },

  dismissBanner: () => {
    const ver = get().availableVersion;
    if (ver) {
      writeStorage(DISMISSED_VER_KEY, ver);
      set({ bannerDismissedVersion: ver });
    }
  },
}));
