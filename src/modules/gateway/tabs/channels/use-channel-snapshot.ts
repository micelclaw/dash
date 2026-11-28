import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '@/stores/auth.store';

export function useChannelSnapshot<T>(
  owner: string,
  read: (signal: AbortSignal, probe?: boolean, channel?: string) => Promise<T>,
  interval?: number,
  mergeCheck?: (previous: T | undefined, next: T, channel: string) => T,
) {
  const [snapshot, setSnapshot] = useState<T>();
  const [error, setError] = useState<string>();
  const [errorChannel, setErrorChannel] = useState<string>();
  const [loading, setLoading] = useState(true);
  const pending = useRef<AbortController | undefined>(undefined);
  const sequence = useRef(0);

  const refresh = useCallback(async ({ probe = false, invalidate = false, channel }: { probe?: boolean; invalidate?: boolean; channel?: string } = {}) => {
    if (pending.current && !invalidate && !probe) return false;
    pending.current?.abort();
    const revision = ++sequence.current;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    const isCurrent = () => {
      const auth = useAuthStore.getState();
      return !controller.signal.aborted && revision === sequence.current && auth.logoutState === 'idle'
        && [auth.user?.id, auth.sessionGeneration, auth.user?.role].join(':') === owner;
    };
    try {
      const result = await read(controller.signal, probe, channel);
      if (!isCurrent()) return false;
      setSnapshot(previous => channel && mergeCheck ? mergeCheck(previous, result, channel) : result);
      setError(undefined);
      setErrorChannel(undefined);
      return true;
    } catch (cause) {
      if (!isCurrent()) return false;
      setError(cause instanceof Error ? cause.message : 'No se pudo actualizar desde Gateway.');
      setErrorChannel(channel);
      return false;
    } finally {
      if (isCurrent()) {
        pending.current = undefined;
        setLoading(false);
      }
    }
  }, [owner, read, mergeCheck]);

  useEffect(() => {
    void refresh();
    let timer: number | undefined;
    if (interval) {
      let last = Date.now();
      const tick = () => {
        if (!document.hidden && Date.now() - last >= interval) {
          last = Date.now();
          void refresh();
        }
      };
      timer = window.setInterval(tick, interval);
      document.addEventListener('visibilitychange', tick);
      return () => {
        window.clearInterval(timer);
        document.removeEventListener('visibilitychange', tick);
        pending.current?.abort();
        pending.current = undefined;
      };
    }
    return () => {
      pending.current?.abort();
      pending.current = undefined;
    };
  }, [interval, refresh]);

  return { snapshot, loading, error, errorChannel, refresh };
}
