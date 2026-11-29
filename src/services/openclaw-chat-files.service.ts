import { ApiError, api } from './api';
import { isChatArtifactId } from '@/lib/openclaw-chat-artifact';
import { useAuthStore } from '@/stores/auth.store';

export type ChatFileScope = { conversationId: string; sessionId: string };
export type ChatFileEntry = { path: string; name: string; kind: 'file' | 'directory'; size?: number };
export type ChatFileActivity = 'modified' | 'read' | 'mixed';
export type ChatFileList = { path: string; entries: ChatFileEntry[]; activity?: (ChatFileEntry & { activity: ChatFileActivity })[]; truncated: boolean };
export type ChatSessionArtifact = { id: string; name: string; mime_type?: string; size?: number; downloadable: boolean };
export type ChatArtifactReference = Pick<ChatSessionArtifact, 'id' | 'name'> & { playback?: 'transcode'; voiceNote?: true };
export type ChatSessionArtifacts = { artifacts: ChatSessionArtifact[]; truncated: boolean };
export type ChatFilePreview = {
  path: string; name: string; size?: number; mime_type?: string; preview_kind?: string;
  content?: string; content_encoding?: 'utf8' | 'base64'; edit_revision?: string; edit_identity?: string;
  artifact_id?: string; downloadable?: boolean;
};
const fileRoute = ({ conversationId }: ChatFileScope) => `/conversations/threads/${encodeURIComponent(conversationId)}/native-files`;

const safeImages = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif']);
export function chatFileImageSource(file?: ChatFilePreview): string | undefined {
  if (file?.content_encoding !== 'base64' || !file.mime_type || !safeImages.has(file.mime_type) || !file.content) return;
  return `data:${file.mime_type};base64,${file.content}`;
}

export function saveChatFileDownload(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function confirmed<T>(expected: ChatFileScope, response: { data?: { session_id: string; result?: T } }): T {
  if (response.data?.session_id !== expected.sessionId || response.data.result === undefined) {
    throw new ApiError('NATIVE_FILE_SESSION_CHANGED', 'El archivo ya no pertenece a esta sesión.');
  }
  return response.data.result;
}

async function readWithTransientRetry<T>(read: () => Promise<T>, signal: AbortSignal): Promise<T> {
  const generation = useAuthStore.getState().sessionGeneration;
  signal.throwIfAborted();
  try {
    return await read();
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof ApiError) || error.status === undefined || ![502, 503, 504].includes(error.status)) throw error;
  }
  await new Promise<void>(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, 450);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted) done();
  });
  signal.throwIfAborted();
  if (useAuthStore.getState().sessionGeneration !== generation) throw new ApiError('SESSION_CHANGED', 'La sesión cambió mientras se consultaba el archivo.');
  return read();
}

export async function listChatFiles(scope: ChatFileScope, path: string, search: string, signal: AbortSignal) {
  const response = await readWithTransientRetry(() => api.get<{ data: { session_id: string; result: ChatFileList } }>(fileRoute(scope),
    { view: 'list', path, search, session_id: scope.sessionId }, { signal }), signal);
  signal.throwIfAborted();
  const list = confirmed(scope, response);
  if (list.path !== path || !Array.isArray(list.entries)) {
    throw new ApiError('NATIVE_FILE_FOLDER_CHANGED', 'La carpeta cambió durante la lectura.');
  }
  return list;
}

export async function readChatFile(scope: ChatFileScope, path: string, signal: AbortSignal) {
  const response = await readWithTransientRetry(() => api.get<{ data: { session_id: string; result: ChatFilePreview } }>(fileRoute(scope),
    { view: 'file', path, session_id: scope.sessionId }, { signal }), signal);
  signal.throwIfAborted();
  const file = confirmed(scope, response);
  if (file.path !== path) throw new ApiError('NATIVE_FILE_TARGET_CHANGED', 'El resultado pertenece a otro archivo.');
  return file;
}

export async function saveChatFile(scope: ChatFileScope, input: { path: string; revision: string; content: string }, signal: AbortSignal) {
  signal.throwIfAborted();
  const response = await api.put<{ data: { session_id: string; result: { revision: string } } }>(fileRoute(scope),
    { ...input, session_id: scope.sessionId });
  signal.throwIfAborted();
  const receipt = confirmed(scope, response);
  if (typeof receipt.revision !== 'string' || !receipt.revision) {
    throw new ApiError('NATIVE_FILE_WRITE_UNCONFIRMED', 'El Gateway no confirmó la revisión guardada.');
  }
  return receipt;
}

export async function downloadChatFile(scope: ChatFileScope, path: string, signal: AbortSignal, maxBytes?: number) {
  const response = await api.getBlob(`${fileRoute(scope)}/download`, { path, session_id: scope.sessionId }, { signal, maxBytes });
  signal.throwIfAborted();
  return response;
}

export async function listChatArtifacts(scope: ChatFileScope, signal: AbortSignal, messageRole?: 'assistant') {
  const response = await readWithTransientRetry(() => api.get<{ data: { session_id: string; result: ChatSessionArtifacts } }>(`${fileRoute(scope)}/artifacts`,
    { session_id: scope.sessionId, ...(messageRole && { message_role: messageRole }) }, { signal }), signal);
  signal.throwIfAborted();
  const result = confirmed(scope, response);
  if (!Array.isArray(result.artifacts)) throw new ApiError('NATIVE_ARTIFACT_LIST_CHANGED', 'No se pudo comprobar el catálogo de adjuntos.');
  return result;
}

export async function readChatArtifact(scope: ChatFileScope, id: string, signal: AbortSignal): Promise<ChatFilePreview> {
  if (!isChatArtifactId(id)) throw new ApiError('NATIVE_ARTIFACT_ID_INVALID', 'El adjunto no tiene una referencia válida.');
  const response = await api.get<{ data: { session_id: string; result: ChatFilePreview } }>(`${fileRoute(scope)}/artifacts/content`,
    { artifact_id: id, session_id: scope.sessionId, view: 'preview' }, { signal });
  signal.throwIfAborted();
  const file = confirmed(scope, response);
  if (file.path !== id || typeof file.downloadable !== 'boolean') {
    throw new ApiError('NATIVE_FILE_TARGET_CHANGED', 'El resultado pertenece a otro adjunto.');
  }
  return { ...file, artifact_id: id, edit_revision: undefined, edit_identity: undefined };
}

async function transferChatArtifact(scope: ChatFileScope, id: string, view: 'download' | 'playback', signal: AbortSignal, maxBytes?: number) {
  if (!isChatArtifactId(id)) throw new ApiError('NATIVE_ARTIFACT_ID_INVALID', 'El adjunto no tiene una referencia válida.');
  const response = await api.getBlob(`${fileRoute(scope)}/artifacts/content`, { artifact_id: id, session_id: scope.sessionId, view }, { signal, maxBytes });
  signal.throwIfAborted();
  return response;
}

export function downloadChatArtifact(scope: ChatFileScope, id: string, signal: AbortSignal, maxBytes?: number) {
  return transferChatArtifact(scope, id, 'download', signal, maxBytes);
}

export function readChatArtifactPlayback(scope: ChatFileScope, id: string, signal: AbortSignal, maxBytes: number) {
  return transferChatArtifact(scope, id, 'playback', signal, maxBytes);
}

/** Browser byte ranges use the same-origin HttpOnly session on every request. */
export function chatArtifactStreamUrl(scope: ChatFileScope, id: string, transcode: boolean): string | undefined {
  if (!/^artifact_managed_media_[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(id)) return;
  const params = new URLSearchParams({ artifact_id: id, session_id: scope.sessionId, view: transcode ? 'stream-playback' : 'stream' });
  const url = new URL(api.frameUrl(`${fileRoute(scope)}/artifacts/content?${params}`), window.location.origin);
  return url.origin === window.location.origin ? url.href : undefined;
}
