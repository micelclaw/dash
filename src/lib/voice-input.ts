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
    return true;
  } catch {
    return false;
  }
}
