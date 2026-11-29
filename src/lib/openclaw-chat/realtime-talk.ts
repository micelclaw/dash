import type { ClawWebSocket } from '@/services/websocket';
import { RealtimeTalkPcmInputPump } from './composer-dictation';

const sampleRate = 24_000;
const queueLimitSeconds = 20;
// Core can wait for relay allocation, provider readiness, and an authority recheck.
const startupDeadlineMs = 90_000;
const notices: Record<string, string> = {
  'not-configured': 'El perfil local para conversar en tiempo real aún no está disponible.',
  denied: 'La sesión ya no autoriza la conversación en tiempo real.',
  expired: 'La sesión de voz terminó. Puedes volver a abrirla en este hilo.',
  busy: 'Ya hay una sesión de voz en tiempo real en esta conexión.',
  'no-audio': 'El motor terminó la respuesta sin audio. Puedes volver a abrir la conversación en este hilo.',
  error: 'La conversación en tiempo real se interrumpió.',
};

export function startRealtimeTalk(input: {
  client: ClawWebSocket;
  conversationId: string;
  expectedSessionId?: string;
  device: MediaTrackConstraints;
  current: () => boolean;
  status: (value: 'checking' | 'listening' | 'speaking') => void;
  ended: (notice?: string) => void;
}): () => void {
  const context = new AudioContext({ sampleRate });
  const lifetime = new AbortController();
  const pump = new RealtimeTalkPcmInputPump();
  const requestId = crypto.randomUUID();
  const sources = new Set<AudioBufferSourceNode>();
  const markTimers = new Set<ReturnType<typeof setTimeout>>();
  const current = () => !lifetime.signal.aborted && input.current();
  let stream: MediaStream | undefined;
  let started = false;
  let requested = false;
  let sequence = 0;
  let scheduledEnd = 0;
  let outputTurn: string | undefined;
  let interruptedTurn: string | undefined;
  let pendingSpeech: { audio: string; timestamp: number } | undefined;

  function send(action: string, data = {}) {
    return input.client.send('voice.realtime.' + action, { request_id: requestId, ...data }).accepted;
  }

  function clearPlayback() {
    for (const timer of markTimers) clearTimeout(timer);
    markTimers.clear();
    for (const source of sources) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    sources.clear();
    scheduledEnd = 0;
    pendingSpeech = undefined;
  }

  function stop(notice?: string) {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    clearTimeout(startupTimer);
    removeEvents();
    if (requested) send('stop');
    clearPlayback();
    pump.stop();
    stream?.getTracks().forEach(track => track.stop());
    void context.close().catch(() => undefined);
    input.ended(notice);
  }

  async function microphone() {
    if (started) return;
    started = true;
    try {
      const opened = await navigator.mediaDevices.getUserMedia({ audio: input.device });
      if (!current()) {
        opened.getTracks().forEach(track => track.stop());
        return;
      }
      stream = opened;
      for (const track of opened.getAudioTracks()) track.addEventListener('ended', () => {
        stop('Se desconectó el micrófono. Selecciona otra entrada y vuelve a abrir la conversación.');
      }, { signal: lifetime.signal });
      input.status('listening');
      pump.start(opened, context, samples => {
        if (!current()) return stop();
        const timestamp = Math.round(context.currentTime * 1000);
        const bytes = new Uint8Array(samples.length * 2);
        const view = new DataView(bytes.buffer);
        samples.forEach((sample, index) => {
          const bounded = Math.max(-1, Math.min(1, sample));
          view.setInt16(index * 2, bounded * (bounded < 0 ? 0x8000 : 0x7fff), true);
        });
        const audio = btoa(String.fromCharCode(...bytes));
        const buffered = pendingSpeech;
        if (outputTurn && sources.size && interruptedTurn !== outputTurn) {
          let power = 0;
          let peak = 0;
          for (const sample of samples) {
            power += sample * sample;
            peak = Math.max(peak, Math.abs(sample));
          }
          if (Math.sqrt(power / samples.length) < 0.02 || peak < 0.08) {
            // Native appendAudio starts a turn even for silence. Keep the
            // preceding turn cancellable while its PCM is still playing.
            pendingSpeech = undefined;
            return;
          }
          if (!buffered) {
            pendingSpeech = { audio, timestamp };
            return;
          }
          interruptedTurn = outputTurn;
          clearPlayback();
          input.status('listening');
          if (!send('interrupt', { turn_id: outputTurn })) return stop(notices.error);
        }
        pendingSpeech = undefined;
        if (buffered && !send('audio', { sequence: sequence++, ...buffered })) return stop(notices.error);
        if (!send('audio', { sequence: sequence++, audio, timestamp })) stop(notices.error);
      });
      clearTimeout(startupTimer);
    } catch (error) {
      if (current()) stop(error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'El navegador denegó el permiso del micrófono.' : 'No se pudo abrir el micrófono.');
    }
  }

  function play(encoded: string, turn: string) {
    if (turn === interruptedTurn) return;
    if (outputTurn && outputTurn !== turn) clearPlayback();
    outputTurn = turn;
    const decoded = atob(encoded);
    if (decoded.length < 2 || decoded.length % 2 !== 0) return stop(notices.error);
    const clip = context.createBuffer(1, decoded.length / 2, sampleRate);
    const samples = clip.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      const pcm = decoded.charCodeAt(i * 2) | (decoded.charCodeAt(i * 2 + 1) << 8);
      samples[i] = ((pcm << 16) >> 16) / 0x8000;
    }
    const scheduledStart = Math.max(context.currentTime, scheduledEnd);
    if (scheduledStart + clip.duration - context.currentTime > queueLimitSeconds) return stop(notices.error);
    const source = context.createBufferSource();
    source.buffer = clip;
    source.connect(context.destination);
    sources.add(source);
    source.onended = () => {
      sources.delete(source);
      source.disconnect();
      if (current() && !sources.size) input.status('listening');
    };
    scheduledEnd = scheduledStart + clip.duration;
    source.start(scheduledStart);
    input.status('speaking');
  }

  const removeEvents = input.client.on('voice.realtime.result', ({ data }) => {
    if (data.request_id !== requestId || !current()) return;
    const state = data.state;
    if (state === 'ready') void microphone();
    else if (state === 'audio' && typeof data.audio === 'string' && typeof data.turn_id === 'string') {
      try { play(data.audio, data.turn_id); } catch { stop(notices.error); }
    } else if (state === 'clear') {
      if (typeof data.turn_id === 'string' && outputTurn && data.turn_id !== outputTurn) return;
      clearPlayback();
      outputTurn = undefined;
      input.status('listening');
    } else if (state === 'mark' && typeof data.mark === 'string') {
      const mark = data.mark;
      const ack = () => {
        if (!current()) return;
        const remaining = scheduledEnd - context.currentTime;
        if (remaining <= 0) {
          if (!send('mark', { mark })) stop(notices.error);
        } else {
          const timer = setTimeout(() => { markTimers.delete(timer); ack(); }, Math.ceil(remaining * 1000));
          markTimers.add(timer);
        }
      };
      ack();
    } else if (state === 'closed') stop();
    else if (typeof state === 'string' && notices[state]) stop(notices[state]);
  });

  const startupTimer = setTimeout(() => {
    stop('No se pudo confirmar el inicio de la conversación en tiempo real. Vuelve a intentarlo.');
  }, startupDeadlineMs);
  input.status('checking');
  void context.resume().then(() => {
    if (!current()) return stop();
    if (context.sampleRate !== sampleRate) return stop(notices.error);
    requested = send('start', { conversation_id: input.conversationId,
      ...(input.expectedSessionId && { expected_native_session_id: input.expectedSessionId }) });
    if (!requested) stop(notices.error);
  }, () => stop('El navegador no pudo preparar el audio en tiempo real.'));
  return () => stop();
}
