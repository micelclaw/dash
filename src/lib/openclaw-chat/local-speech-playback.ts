import { requestLocalSpeech } from '@/services/voice.service';

const segmentLimit = 320;
const textLimit = 4096;

function* speechSegments(text: string) {
  const chunks = new Intl.Segmenter('es', { granularity: 'sentence' }).segment(text);
  let pending = '';
  for (const { segment } of chunks) {
    // Sentence boundaries keep the next clip natural. A single long
    // sentence can still exceed the CPU synthesis budget.
    for (const word of segment.match(/\S+\s*|\s+/gu) ?? []) {
      if (pending.length + word.length > segmentLimit && pending.trim()) {
        yield pending.trim();
        pending = '';
      }
      for (const letter of word) {
        if (pending.length + letter.length > segmentLimit) {
          if (pending.trim()) yield pending.trim();
          pending = '';
        }
        pending += letter;
      }
    }
  }
  if (pending.trim()) yield pending.trim();
}

function playClip(clip: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(clip);
  const audio = new Audio(url);
  const listeners = new AbortController();
  return new Promise<void>((resolve, reject) => {
    const options = { once: true, signal: listeners.signal };
    audio.addEventListener('ended', () => resolve(), options);
    audio.addEventListener('error', () => reject(new Error('No se pudo reproducir el audio local.')), options);
    signal.addEventListener('abort', () => {
      audio.pause();
      reject(signal.reason);
    }, options);
    void audio.play().catch(reject);
  }).finally(() => {
    listeners.abort();
    audio.pause();
    URL.revokeObjectURL(url);
  });
}

export async function playLocalSpeech(
  text: string,
  signal: AbortSignal,
  update: (state: 'synthesizing' | 'speaking') => void,
) {
  if (!text.trim() || text.length > textLimit) throw new Error('El texto excede el presupuesto de lectura local.');
  for (const segment of speechSegments(text)) {
    signal.throwIfAborted();
    update('synthesizing');
    const clip = await requestLocalSpeech(segment, signal);
    signal.throwIfAborted();
    update('speaking');
    await playClip(clip, signal);
  }
}
