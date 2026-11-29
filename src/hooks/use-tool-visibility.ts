/**
 * Copyright (c) 2026 Micelclaw (Víctor García Valdunciel)
 * All rights reserved.
 *
 * This file is part of Micelclaw OS and is proprietary software.
 * Unauthorized copying, modification, distribution, or use of this
 * file, via any medium, is strictly prohibited.
 *
 * See LICENSE in the root of this repository for full terms.
 * https://micelclaw.com
 */

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { DEFAULT_VISIBILITY, type ToolVisibility, type Preset } from '@/config/tool-rendering';
import { useAuthStore } from '@/stores/auth.store';

const LS_KEY = 'claw-tool-visibility';

export type VisibilityProfile = {
  id: string;
  name: string;
  visibility: ToolVisibility;
};

type VisibilityStorage = {
  visibility: ToolVisibility;
  activeProfileId: string | null;
  profiles: VisibilityProfile[];
  transcript: TranscriptView;
};
type TranscriptView = { reasoning: boolean; tools: boolean; commentary: boolean; progress: boolean; collapseProgress: boolean };
const DEFAULT_TRANSCRIPT: TranscriptView = { reasoning: true, tools: true, commentary: true, progress: true, collapseProgress: false };

const DEFAULT_STORAGE: VisibilityStorage = {
  visibility: DEFAULT_VISIBILITY,
  activeProfileId: null,
  profiles: [],
  transcript: DEFAULT_TRANSCRIPT,
};

function isVisibility(value: unknown): value is ToolVisibility {
  if (!value || typeof value !== 'object') return false;
  const preset = (value as { preset?: unknown }).preset;
  return preset === 'minimal' || preset === 'default' || preset === 'verbose' || preset === 'custom';
}

function normalizedVisibility(value: ToolVisibility): ToolVisibility {
  const names = (items: unknown) => Array.isArray(items)
    ? [...new Set(items.filter((item): item is string => typeof item === 'string' && item.length > 0 && item.length <= 240)
      .map((item) => item.toLowerCase()))]
    : undefined;
  return {
    preset: value.preset,
    enabledOverrides: names(value.enabledOverrides),
    disabledOverrides: names(value.disabledOverrides),
  };
}

function readFromStorage(key: string | null): string | null {
  if (!key) return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function parseStorage(raw: string | null): VisibilityStorage {
  if (!raw) return DEFAULT_STORAGE;
  try {
    const parsed = JSON.parse(raw) as Partial<VisibilityStorage>;
    if (!parsed || typeof parsed !== 'object' || !isVisibility(parsed.visibility)) return DEFAULT_STORAGE;
    const profiles = Array.isArray(parsed.profiles)
      ? parsed.profiles.filter((profile): profile is VisibilityProfile => Boolean(
        profile && typeof profile === 'object'
        && typeof (profile as VisibilityProfile).id === 'string'
        && typeof (profile as VisibilityProfile).name === 'string'
        && isVisibility((profile as VisibilityProfile).visibility),
      )).map((profile) => ({ ...profile, visibility: normalizedVisibility(profile.visibility) }))
      : [];
    const activeProfileId = typeof parsed.activeProfileId === 'string' && profiles.some((profile) => profile.id === parsed.activeProfileId)
      ? parsed.activeProfileId
      : null;
    const transcript = parsed.transcript;
    return { visibility: normalizedVisibility(parsed.visibility), profiles, activeProfileId,
      transcript: { reasoning: transcript?.reasoning !== false, tools: transcript?.tools !== false, commentary: transcript?.commentary !== false,
        progress: transcript?.progress !== false, collapseProgress: transcript?.collapseProgress === true } };
  } catch {
    return DEFAULT_STORAGE;
  }
}

const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function writeToStorage(key: string, value: VisibilityStorage): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    return false;
  }
  listeners.forEach((listener) => listener());
  return true;
}

function storageKey(owner: string | null): string | null {
  // The original preference did not record a principal.
  return owner ? `${LS_KEY}:v2:${encodeURIComponent(owner)}` : null;
}

function createProfileId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `visibility-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Display profiles are local: they only decide how this user sees tool cards. */
export function useToolVisibility(): {
  visibility: ToolVisibility;
  visibilityProfiles: VisibilityProfile[];
  activeVisibilityProfileId: string | null;
  setPreset: (preset: Preset) => void;
  selectVisibilityProfile: (id: string) => void;
  createVisibilityProfile: (name: string) => VisibilityProfile | null;
  toggleTool: (name: string, enabled: boolean) => void;
  clearToolOverride: (name: string) => void;
  transcript: TranscriptView;
  setTranscriptView: (key: keyof TranscriptView, show: boolean) => void;
  reset: () => void;
} {
  const owner = useAuthStore((state) =>
    state.isAuthenticated && state.logoutState === 'idle' ? state.user?.id ?? null : null,
  );
  const generation = useAuthStore(state => state.sessionGeneration);
  const key = storageKey(owner);
  const getSnapshot = useCallback(() => readFromStorage(key), [key]);
  const raw = useSyncExternalStore(subscribe, getSnapshot, () => null);
  const storage = useMemo(() => parseStorage(raw), [raw]);

  const persist = useCallback((change: (current: VisibilityStorage) => VisibilityStorage | undefined) => {
    const current = useAuthStore.getState();
    if (!key || !current.isAuthenticated || current.user?.id !== owner || current.logoutState !== 'idle' ||
        current.sessionGeneration !== generation) return false;
    const next = change(parseStorage(readFromStorage(key)));
    return next ? writeToStorage(key, next) : false;
  }, [generation, key, owner]);

  const updateVisibility = useCallback((change: (visibility: ToolVisibility) => ToolVisibility, detachProfile = false) => {
    persist(current => {
      const visibility = change(current.visibility);
      const activeProfileId = detachProfile ? null : current.activeProfileId;
      const profiles = current.profiles.map(profile => profile.id === activeProfileId ? { ...profile, visibility } : profile);
      return { ...current, visibility, profiles, activeProfileId };
    });
  }, [persist]);

  const setPreset = useCallback((preset: Preset) => {
    updateVisibility(visibility => ({ ...visibility, preset }), true);
  }, [updateVisibility]);

  const selectVisibilityProfile = useCallback((id: string) => {
    persist(current => {
      const profile = current.profiles.find(item => item.id === id);
      return profile ? { ...current, visibility: profile.visibility, activeProfileId: profile.id } : undefined;
    });
  }, [persist]);

  const createVisibilityProfile = useCallback((name: string): VisibilityProfile | null => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    let created: VisibilityProfile | undefined;
    const saved = persist(current => {
      created = { id: createProfileId(), name: trimmed, visibility: current.visibility };
      return { ...current, activeProfileId: created.id, profiles: [...current.profiles, created] };
    });
    return saved ? created ?? null : null;
  }, [persist]);

  const toggleTool = useCallback((name: string, enabled: boolean) => {
    const lower = name.toLowerCase();
    updateVisibility(visibility => {
      const enabledOverrides = new Set(visibility.enabledOverrides ?? []);
      const disabledOverrides = new Set(visibility.disabledOverrides ?? []);
      if (enabled) {
        enabledOverrides.add(lower);
        disabledOverrides.delete(lower);
      } else {
        disabledOverrides.add(lower);
        enabledOverrides.delete(lower);
      }
      return { ...visibility, enabledOverrides: [...enabledOverrides], disabledOverrides: [...disabledOverrides] };
    });
  }, [updateVisibility]);

  const clearToolOverride = useCallback((name: string) => {
    const lower = name.toLowerCase();
    updateVisibility(visibility => ({
      ...visibility,
      enabledOverrides: (visibility.enabledOverrides ?? []).filter(item => item !== lower),
      disabledOverrides: (visibility.disabledOverrides ?? []).filter(item => item !== lower),
    }));
  }, [updateVisibility]);

  const reset = useCallback(() => { persist(current => ({ ...DEFAULT_STORAGE, transcript: current.transcript })); }, [persist]);
  const setTranscriptView = useCallback((key: keyof TranscriptView, show: boolean) => {
    persist(current => ({ ...current, transcript: { ...current.transcript, [key]: show } }));
  }, [persist]);

  return {
    visibility: storage.visibility,
    visibilityProfiles: storage.profiles,
    activeVisibilityProfileId: storage.activeProfileId,
    setPreset,
    selectVisibilityProfile,
    createVisibilityProfile,
    toggleTool,
    clearToolOverride,
    transcript: storage.transcript,
    setTranscriptView,
    reset,
  };
}
