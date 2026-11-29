function preferenceKey(actorId: string) {
  return `micelclaw:voice-input:${actorId}`;
}

export function readVoiceInput(actorId: string): string {
  try {
    return localStorage.getItem(preferenceKey(actorId)) ?? '';
  } catch {
    return '';
  }
}

export function rememberVoiceInput(actorId: string, deviceId: string): boolean {
  try {
    const key = preferenceKey(actorId);
    if (deviceId) localStorage.setItem(key, deviceId);
    else localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function voiceInputConstraints(deviceId: string): MediaTrackConstraints {
  return deviceId ? { deviceId: { exact: deviceId } } : {};
}

const holdPreferenceKey = (actorId: string) => `micelclaw:voice-hold-to-dictate:${actorId}`;
const holdChanged = 'micelclaw:voice-hold-to-dictate-changed';

export function readVoiceHoldToDictate(actorId: string): boolean {
  try {
    return localStorage.getItem(holdPreferenceKey(actorId)) !== 'false';
  } catch {
    return true;
  }
}

export function rememberVoiceHoldToDictate(actorId: string, enabled: boolean): boolean {
  try {
    localStorage.setItem(holdPreferenceKey(actorId), String(enabled));
    window.dispatchEvent(new CustomEvent(holdChanged, { detail: actorId }));
    return true;
  } catch {
    return false;
  }
}

export function subscribeVoiceHoldToDictate(actorId: string, notify: () => void) {
  const local = (event: Event) => {
    if ((event as CustomEvent<string>).detail === actorId) notify();
  };
  const stored = (event: StorageEvent) => {
    if (event.key === null || event.key === holdPreferenceKey(actorId)) notify();
  };
  window.addEventListener(holdChanged, local);
  window.addEventListener('storage', stored);
  return () => {
    window.removeEventListener(holdChanged, local);
    window.removeEventListener('storage', stored);
  };
}
