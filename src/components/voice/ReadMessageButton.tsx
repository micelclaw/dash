import { useId, useLayoutEffect, useSyncExternalStore } from 'react';
import { Square, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { playLocalSpeech } from '@/lib/openclaw-chat/local-speech-playback';
import { useAuthStore } from '@/stores/auth.store';

type Clip = {
  owner: string;
  abort: AbortController;
  playing: boolean;
};
let clip: Clip | null = null;
const listeners = new Set<() => void>();
function subscribe(callback: () => void) {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}
function publish() {
  for (const callback of listeners) callback();
}
function stop(ours: Clip) {
  if (clip !== ours) return;
  clip = null;
  ours.abort.abort();
  publish();
}

async function speak(owner: string, text: string) {
  if (clip) stop(clip);
  const ours: Clip = { owner, abort: new AbortController(), playing: false };
  clip = ours;
  publish();
  const failed = () => {
    if (clip !== ours) return;
    stop(ours);
    toast.error('No se pudo leer el mensaje con el motor local.');
  };
  try {
    await playLocalSpeech(text, ours.abort.signal, state => {
      if (clip !== ours) return;
      ours.playing = state === 'speaking';
      publish();
    });
    stop(ours);
  } catch {
    failed();
  }
}

export function ReadMessageButton({ text, context, iconOnly }: { text: string; context: string; iconOnly?: boolean }) {
  const id = useId();
  const generation = useAuthStore(state => state.sessionGeneration);
  const owner = `${id}:${generation}:${context}`;
  const state = useSyncExternalStore(subscribe, () =>
    clip?.owner !== owner ? 'idle' : clip.playing ? 'playing' : 'loading');
  useLayoutEffect(() => () => {
    if (clip?.owner === owner) stop(clip);
  }, [owner]);
  const label = state === 'idle' ? 'Leer en voz alta' : state === 'loading' ? 'Cancelar lectura' : 'Detener lectura';
  return <Button type="button" variant="ghost" size={iconOnly ? 'icon' : 'sm'}
    className={iconOnly ? 'chat-read-aloud-btn' : 'mt-1 h-7 gap-1.5 px-2 text-xs'}
    aria-label={label} title={iconOnly ? label : undefined}
    onClick={() => {
      if (clip?.owner === owner) stop(clip);
      else void speak(owner, text);
    }}>
    {state === 'idle' ? <Volume2 size={14} aria-hidden /> : <Square size={14} aria-hidden />}
    {!iconOnly && label}
  </Button>;
}
