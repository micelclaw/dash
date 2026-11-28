import { api } from './api';

type VoiceModelResource = { model: string; downloaded: boolean; resident: boolean | null };

export type VoiceResources =
  | {
    state: 'observed';
    transcription: VoiceModelResource;
    synthesis: VoiceModelResource & { voices: { id: string; language: string }[] };
  }
  | { state: 'credential_missing' | 'credential_unavailable' | 'credential_rejected' | 'engine_unavailable' | 'invalid_catalog' };

export async function readVoiceResources(signal: AbortSignal): Promise<VoiceResources> {
  const { data } = await api.get<{ data: VoiceResources }>('/voice/resources/speaches', undefined, { signal });
  return data;
}

type WhisperLoadResult = { state: 'resident' | 'listed' | 'not_ready' | 'unconfirmed' };

export async function loadVoiceWhisper(signal: AbortSignal): Promise<WhisperLoadResult> {
  const { data } = await api.post<{ data: WhisperLoadResult }>('/voice/resources/speaches/whisper/load',
    undefined, { signal, timeout: 40_000 });
  return data;
}

export type SpeachesModel = 'whisper' | 'kokoro';

export async function prepareVoiceModel(model: SpeachesModel, signal: AbortSignal) {
  const { data } = await api.post<{ data: {
    state: 'prepared' | 'already_prepared' | 'unconfirmed'; revision: string;
  } }>('/voice/resources/speaches/prepare', { model }, { signal, timeout: 120_000 });
  return data;
}

export type DictationLanguage = 'es' | 'en';
export type LocalDictationSettings = {
  revision: string;
  selected: boolean;
  enabled: boolean;
  applied: boolean;
  language: DictationLanguage | null;
};

export async function readLocalDictationSettings(signal: AbortSignal): Promise<LocalDictationSettings> {
  const { data } = await api.get<{ data: LocalDictationSettings }>('/voice/dictation/settings', undefined, { signal });
  return data;
}

export async function readPersonalDictationStatus(conversationId: string, sessionId: string, signal: AbortSignal) {
  const { data } = await api.get<{ data: { session_id: string; state: 'ready' | 'unavailable' | 'unknown' } }>('/voice/dictation/status',
    { conversation_id: conversationId, session_id: sessionId }, { signal });
  signal.throwIfAborted();
  return data.session_id === sessionId && (data.state === 'ready' || data.state === 'unavailable') ? data.state : 'unknown';
}

export async function readDraftDictationStatus(agent: string, signal: AbortSignal) {
  const { data } = await api.get<{ data: { draft_agent: string; state: 'ready' | 'unavailable' | 'unknown' } }>('/voice/dictation/status',
    { draft_agent: agent }, { signal });
  signal.throwIfAborted();
  return data.draft_agent === agent && (data.state === 'ready' || data.state === 'unavailable') ? data.state : 'unknown';
}

export async function saveLocalDictationLanguage(expected_revision: string, language: DictationLanguage, selectLocal: boolean): Promise<void> {
  await api.put('/voice/dictation/settings', { expected_revision, language, ...(selectLocal ? { select_local: true } : {}) });
}

export type LocalSpeechSettings = {
  revision: string;
  selected: boolean;
  conflict: boolean;
  announced: boolean;
  available: boolean;
};

export async function readLocalSpeechSettings(signal: AbortSignal): Promise<LocalSpeechSettings> {
  const { data } = await api.get<{ data: LocalSpeechSettings }>('/voice/speech/settings', undefined, { signal });
  return data;
}

export async function applyLocalSpeech(expected_revision: string): Promise<void> {
  await api.put('/voice/speech/settings', { expected_revision });
}

export type LocalRealtimeStatus = 'not_configured' | 'not_applied' | 'configured' | 'relay_unreachable' | 'unavailable';

export async function readLocalRealtimeStatus(signal: AbortSignal): Promise<LocalRealtimeStatus> {
  const { data } = await api.get<{ data: { state: LocalRealtimeStatus } }>('/voice/realtime/status', undefined, { signal });
  return data.state;
}

async function requestSpeech(path: string, body: { text: string } | undefined, signal: AbortSignal): Promise<Blob> {
  const { data } = await api.post<{ data: { audio_base64: string; mime_type: 'audio/wav' } }>(
    path, body, { signal },
  );
  return new Blob([Uint8Array.from(atob(data.audio_base64), character => character.charCodeAt(0))], {
    type: data.mime_type,
  });
}

export function requestLocalSpeechPreview(signal: AbortSignal): Promise<Blob> {
  return requestSpeech('/voice/speech/preview', undefined, signal);
}

export function requestLocalSpeech(text: string, signal: AbortSignal): Promise<Blob> {
  return requestSpeech('/voice/speech/local', { text }, signal);
}
