import { playLocalSpeech } from './local-speech-playback';
import type { ChatSendResult } from '@/stores/chat.store';
import type { ClawWebSocket } from '@/services/websocket';

// A delayed stream final must not start the classic autoplay after Talk stops.
// IDs here select a player only. The server still authorizes every Chat send.
const voiceSubmissions = new Set<string>();

export function isTalkTurnSubmission(id: unknown): boolean {
  return typeof id === 'string' && voiceSubmissions.has(id);
}

export function startTalkTurn(
  client: ClawWebSocket,
  conversationId: string,
  text: string,
  options: {
    submit: (text: string) => ChatSendResult;
    current: () => boolean;
    status: (status: 'thinking' | 'synthesizing' | 'speaking') => void;
    done: (message?: string) => void;
  },
): () => void {
  const abort = new AbortController();
  let submissionId: string | undefined;
  let answered = false;
  const current = () => !abort.signal.aborted && options.current();
  const release = () => {
    if (abort.signal.aborted) return;
    abort.abort();
    clearTimeout(deadline);
    unlistenFinal();
    unlistenError();
  };
  const finish = (message?: string) => {
    const notify = current();
    release();
    if (notify) options.done(message);
  };
  const matches = (data: Record<string, unknown>) =>
    current() && submissionId !== undefined && data.conversation_id === conversationId
      && data.client_temp_id === submissionId;

  const unlistenError = client.on('chat.stream.error', ({ data }) => {
    if (!answered && matches(data)) finish('El turno de voz no se pudo completar.');
  });
  const unlistenFinal = client.on('chat.stream.done', ({ data }) => {
    if (answered || !matches(data)) return;
    answered = true;
    clearTimeout(deadline);
    if (data.error_type || data.model === 'error' || data.model === 'yielded') {
      finish('El turno de voz no se pudo completar.');
      return;
    }
    const answer = typeof data.full_text === 'string' ? data.full_text.trim() : '';
    if (!answer) return finish('El turno terminó sin texto para leer.');
    void playLocalSpeech(answer, abort.signal, state => {
      if (current()) options.status(state);
    }).then(() => finish(), () => finish('No se pudo leer la respuesta con el motor local.'));
  });
  const deadline = setTimeout(() => finish('El turno de voz no terminó a tiempo. Consulta el historial.'), 150_000);

  // Dictated text is conversational input. Reserve slash commands for the
  // ordinary composer where the user can inspect the command before sending.
  if (!current() || text.startsWith('/')) {
    queueMicrotask(() => finish('No se pudo iniciar el turno. Comprueba el estado de la conversación.'));
    return release;
  }
  const send = options.submit(text);
  if (!send.accepted || send.conversation_id !== conversationId || !send.submission_id) {
    queueMicrotask(() => finish('No se confirmó el envío del turno. Consulta el historial.'));
    return release;
  }
  submissionId = send.submission_id;
  voiceSubmissions.add(submissionId);
  if (voiceSubmissions.size > 128) {
    const oldest = voiceSubmissions.values().next().value;
    if (oldest) voiceSubmissions.delete(oldest);
  }
  options.status('thinking');
  return release;
}
