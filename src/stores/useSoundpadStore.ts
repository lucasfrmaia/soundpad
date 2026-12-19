import { create } from "zustand";
import {
  AppCaptureStatus,
  NavigationTab,
  PlaybackVoiceStatus,
  SortMode,
  ViewMode,
} from "@/types/soundpad";

export interface ToastNotification {
  id: string;
  type: "success" | "error" | "info" | "warning";
  title: string;
  message?: string;
  durationMs: number;
}

const toastTimers = new Map<string, number>();

interface SoundpadUIState {
  activeTab: NavigationTab;
  settingsSubTab: "audio" | "playback" | "general";
  selectedCollectionId: string | null;
  isSidebarCompact: boolean;
  searchQuery: string;
  sortMode: SortMode;
  viewMode: ViewMode;
  editingSoundId: string | null;
  selectedSoundId: string | null;
  expandedCardIds: Record<string, boolean>;
  activeVoices: Record<string, PlaybackVoiceStatus>;
  activeOutputDevice: string;
  appCaptureStatus: AppCaptureStatus;
  language: string;
  notifications: ToastNotification[];

  setActiveTab: (tab: NavigationTab, collectionId?: string | null) => void;
  setSettingsSubTab: (subTab: "audio" | "playback" | "general") => void;
  openSettingsTab: (subTab: "audio" | "playback" | "general") => void;
  toggleSidebarCompact: () => void;
  setSearchQuery: (query: string) => void;
  setSortMode: (mode: SortMode) => void;
  setViewMode: (mode: ViewMode) => void;
  openInEditor: (soundId: string) => void;
  setSelectedSoundId: (id: string | null) => void;
  toggleCardControls: (soundId: string) => void;
  collapseOtherCards: (keepSoundId?: string | null) => void;
  setEngineSnapshot: (
    voices: PlaybackVoiceStatus[],
    outputDevice: string
  ) => void;
  upsertActiveVoice: (voice: PlaybackVoiceStatus) => void;
  removeActiveVoice: (soundId: string) => void;
  clearActiveVoices: () => void;
  setAppCaptureStatus: (status: AppCaptureStatus) => void;
  setLanguage: (lang: string) => void;
  pushNotification: (
    n: Omit<ToastNotification, "id" | "durationMs"> & { durationMs?: number }
  ) => void;
  dismissNotification: (id: string) => void;
}

export const useSoundpadStore = create<SoundpadUIState>((set) => ({
  activeTab: "all_sounds",
  settingsSubTab: "audio",
  selectedCollectionId: null,
  isSidebarCompact: false,
  searchQuery: "",
  sortMode: "custom_order",
  viewMode: "grid",
  editingSoundId: null,
  selectedSoundId: null,
  expandedCardIds: {},
  activeVoices: {},
  activeOutputDevice: "CABLE Input (VB-Audio Virtual Cable)",
  appCaptureStatus: {
    active: false,
    pid: null,
    app_name: null,
    volume: 1.0,
    peak_level: 0,
    error: null,
  },
  language: "pt-BR",
  notifications: [],

  setActiveTab: (tab, collectionId = null) =>
    set({ activeTab: tab, selectedCollectionId: collectionId }),

  setSettingsSubTab: (settingsSubTab) => set({ settingsSubTab }),

  openSettingsTab: (settingsSubTab) =>
    set({ activeTab: "settings", settingsSubTab, selectedCollectionId: null }),

  toggleSidebarCompact: () =>
    set((state) => ({ isSidebarCompact: !state.isSidebarCompact })),

  setSearchQuery: (searchQuery) => set({ searchQuery }),

  setSortMode: (sortMode) => set({ sortMode }),

  setViewMode: (viewMode) => set({ viewMode }),

  openInEditor: (soundId) =>
    set({ editingSoundId: soundId, activeTab: "editor" }),

  setSelectedSoundId: (selectedSoundId) => set({ selectedSoundId }),

  toggleCardControls: (soundId) =>
    set((state) => ({
      expandedCardIds: {
        ...state.expandedCardIds,
        [soundId]: !state.expandedCardIds[soundId],
      },
    })),

  collapseOtherCards: (keepSoundId = null) =>
    set((state) => {
      if (keepSoundId && state.expandedCardIds[keepSoundId]) {
        return { expandedCardIds: { [keepSoundId]: true } };
      }
      if (Object.keys(state.expandedCardIds).length === 0) {
        return state;
      }
      return { expandedCardIds: {} };
    }),

  setEngineSnapshot: (voices, outputDevice) =>
    set((state) => {
      const prevKeys = Object.keys(state.activeVoices);
      if (
        voices.length === 0 &&
        prevKeys.length === 0 &&
        state.activeOutputDevice === outputDevice
      ) {
        return state;
      }

      const map: Record<string, PlaybackVoiceStatus> = {};
      let voicesChanged = voices.length !== prevKeys.length;
      for (const v of voices) {
        map[v.sound_id] = v;
        if (!voicesChanged) {
          const prev = state.activeVoices[v.sound_id];
          if (
            !prev ||
            prev.voice_id !== v.voice_id ||
            prev.is_paused !== v.is_paused ||
            prev.progress_ms !== v.progress_ms ||
            prev.duration_ms !== v.duration_ms
          ) {
            voicesChanged = true;
          }
        }
      }

      if (!voicesChanged && state.activeOutputDevice === outputDevice) {
        return state;
      }

      return {
        activeVoices: voicesChanged ? map : state.activeVoices,
        activeOutputDevice: outputDevice,
      };
    }),

  upsertActiveVoice: (voice) =>
    set((state) => ({
      activeVoices: {
        ...state.activeVoices,
        [voice.sound_id]: voice,
      },
    })),

  removeActiveVoice: (soundId) =>
    set((state) => {
      if (!(soundId in state.activeVoices)) return state;
      const next = { ...state.activeVoices };
      delete next[soundId];
      return { activeVoices: next };
    }),

  clearActiveVoices: () =>
    set((state) =>
      Object.keys(state.activeVoices).length === 0
        ? state
        : { activeVoices: {} }
    ),

  setAppCaptureStatus: (appCaptureStatus) => set({ appCaptureStatus }),

  setLanguage: (language) => set({ language }),

  pushNotification: (n) => {
    const id = crypto.randomUUID();
    const durationMs =
      n.durationMs ?? (n.type === "error" || n.type === "warning" ? 3200 : 2400);
    set((state) => ({
      notifications: [...state.notifications.slice(-4), { ...n, id, durationMs }],
    }));
    const timerId = window.setTimeout(() => {
      toastTimers.delete(id);
      set((state) => ({
        notifications: state.notifications.filter((item) => item.id !== id),
      }));
    }, durationMs);
    toastTimers.set(id, timerId);
  },

  dismissNotification: (id) => {
    const timerId = toastTimers.get(id);
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
      toastTimers.delete(id);
    }
    set((state) => ({
      notifications: state.notifications.filter((item) => item.id !== id),
    }));
  },
}));
