import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { CONNECTION_PING_SAMPLE_LIMIT, SYSTEM_INFO_POLL_INTERVAL_MS, safeGatewayWebSocketUrl, type SystemInfo } from './overview-metrics';

const DEADLINE_MS = 11_000;
const LEASE_RESUME_MS = 37_000;
const STALE_AFTER_MS = 25_000;
type ReadState = 'loading' | 'ok' | 'unavailable' | 'denied';
type Sample<T> = { value: T; at: string };
export type Connection = {
  phase: 'connecting' | 'connected' | 'offline' | 'unavailable' | 'pairing' | 'denied';
  url?: string;
  tickMs?: number;
  version?: string;
  sessionKey?: string;
  connectionId?: string;
};
export type CoreCheck = {
  state: 'connected' | 'disconnected' | 'unknown';
  at?: string;
  reason?: unknown;
};
const emptyConnection = { phase: 'connecting' } satisfies Connection;
const emptyCore = { state: 'unknown' } satisfies CoreCheck;
const keepLatest = <T>(values: T[], sample: T) => [...values.slice(1 - CONNECTION_PING_SAMPLE_LIMIT), sample];

function checkTime(value: unknown): string | undefined {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : undefined;
}

export function useGatewayOverview(owner: string) {
  const client = useWebSocketStore(state => state.client);
  const wire = useWebSocketStore(state => state.status);
  const [attempt, setAttempt] = useState(0);
  const [connection, setConnection] = useState<Connection>(emptyConnection);
  const [core, setCore] = useState<CoreCheck>(emptyCore);
  const [pings, setPings] = useState<Array<Sample<number>>>([]);
  const [systems, setSystems] = useState<Array<Sample<SystemInfo>>>([]);
  const [pingState, setPingState] = useState<ReadState>('loading');
  const [systemState, setSystemState] = useState<ReadState>('loading');
  const validate = useRef<(key: string) => Promise<string>>(async () => { throw new Error('Conecta primero con el Gateway.'); });

  useEffect(() => {
    if (wire !== 'connected') setCore(previous => ({ state: 'unknown', at: previous.at }));
    setPings([]);
    setSystems([]);
    setPingState('loading');
    setSystemState('loading');
    setConnection(previous => ({
      phase: wire === 'auth_failed' ? 'denied' : wire === 'offline' ? 'offline' : 'connecting',
      url: previous.url,
    }));
    if (!client || wire !== 'connected') return;

    let retired = false;
    let connectionId: string | undefined;
    let phase: Connection['phase'] = 'connecting';
    let lastPoll = -Infinity;
    let hiddenAt = 0;
    let pollTimer: number | undefined;
    let connectTimer: number | undefined;
    let retryTimer: number | undefined;
    let retries = 0;
    let lastPingAt = 0;
    let lastSystemAt = 0;
    let lastCoreAt = 0;
    let sample: { id: string; sentAt: number; expected: Set<string>; timer: number } | undefined;
    let validation: { id: string; timer: number; resolve: (key: string) => void; reject: (e: Error) => void } | undefined;

    const current = () => {
      const auth = useAuthStore.getState();
      const ws = useWebSocketStore.getState();
      return !retired && auth.logoutState === 'idle' && !!auth.user
        && owner === [auth.user.id, auth.sessionGeneration, auth.user.role].join(':')
        && ws.client === client && ws.status === 'connected';
    };
    function cancelSample() {
      window.clearTimeout(sample?.timer);
      sample = undefined;
    }
    function cancelValidation(message: string) {
      const previous = validation;
      validation = undefined;
      window.clearTimeout(previous?.timer);
      previous?.reject(new Error(message));
    }
    function schedule() {
      window.clearTimeout(pollTimer);
      if (!current() || document.hidden || !connectionId || phase === 'connecting' || phase === 'denied') return;
      pollTimer = window.setTimeout(poll, Math.max(0, SYSTEM_INFO_POLL_INTERVAL_MS - (performance.now() - lastPoll)));
    }
    function poll() {
      if (!current() || document.hidden || sample || !connectionId) return;
      const id = crypto.randomUUID();
      const sentAt = performance.now();
      lastPoll = sentAt;
      const expected = new Set(phase === 'connected' ? ['ping', 'system', 'core'] : ['core']);
      sample = { id, sentAt, expected, timer: window.setTimeout(() => {
        if (!current() || sample?.id !== id) return;
        if (expected.has('ping')) setPingState('unavailable');
        if (expected.has('system')) setSystemState('unavailable');
        if (expected.has('core')) setCore(previous => ({ ...previous, state: 'unknown' }));
        cancelSample();
        schedule();
      }, DEADLINE_MS) };
      if (!client?.send('gateway.overview.sample', { request_id: id }).accepted) {
        cancelSample();
        setCore(previous => ({ ...previous, state: 'unknown' }));
        setPingState('unavailable');
        setSystemState('unavailable');
        schedule();
      }
    }
    function open() {
      if (!current() || document.hidden) return;
      connectionId = crypto.randomUUID();
      phase = 'connecting';
      window.clearTimeout(retryTimer);
      window.clearTimeout(connectTimer);
      window.clearTimeout(pollTimer);
      cancelSample();
      lastPoll = -Infinity;
      setPings([]);
      setSystems([]);
      setPingState('loading');
      setSystemState('loading');
      setConnection(previous => ({ phase, url: previous.url }));
      if (!client?.send('gateway.overview.connect', { request_id: connectionId }).accepted) {
        phase = 'offline';
        setConnection(previous => ({ phase, url: previous.url }));
        return;
      }
      connectTimer = window.setTimeout(() => {
        if (!current() || phase !== 'connecting') return;
        phase = 'unavailable';
        setConnection(previous => ({ phase, url: previous.url }));
        schedule();
      }, DEADLINE_MS);
    }

    validate.current = key => new Promise((resolve, reject) => {
      if (!current() || phase !== 'connected' || document.hidden || validation) {
        reject(new Error('Conecta con el Gateway para comprobar esa sesión.'));
        return;
      }
      const id = crypto.randomUUID();
      validation = {
        id, resolve, reject,
        timer: window.setTimeout(() => cancelValidation('La comprobación de la sesión no respondió.'), DEADLINE_MS),
      };
      if (!client.send('gateway.overview.validate-session', { request_id: id, session_key: key }).accepted) {
        cancelValidation('Conecta con el Gateway para comprobar esa sesión.');
      }
    });

    const unsubscribe = client.on('gateway.overview.result', ({ data }) => {
      if (!current() || !data) return;
      const { request_id: id, kind, state } = data;
      if (kind === 'connection' && id === connectionId) {
        window.clearTimeout(connectTimer);
        if (state === 'throttled' && retries < 3 && typeof data.retry_after_ms === 'number') {
          retries++;
          window.clearTimeout(retryTimer);
          if (!document.hidden) retryTimer = window.setTimeout(open, Math.max(200, Math.min(1000, data.retry_after_ms + 25)));
          return;
        }
        if (state === 'connected' || state === 'denied' || state === 'pairing' || state === 'offline') phase = state;
        else phase = 'unavailable';
        setConnection(previous => ({
          phase, url: safeGatewayWebSocketUrl(data.url) ?? previous.url,
          tickMs: typeof data.tick_interval_ms === 'number' ? data.tick_interval_ms : undefined,
          version: typeof data.version === 'string' ? data.version : undefined,
          sessionKey: typeof data.session_key === 'string' ? data.session_key : undefined,
          connectionId: phase === 'connected' ? connectionId : undefined,
        }));
        if (phase !== 'connected') {
          cancelValidation('La conexión se ha cerrado.');
          setSystemState(phase === 'denied' ? 'denied' : 'unavailable');
          setPingState('unavailable');
        }
        if (phase === 'connected') retries = 0;
        else if (phase === 'offline' && retries < 3 && !document.hidden) {
          window.clearTimeout(retryTimer);
          retryTimer = window.setTimeout(open, 1500 * 2 ** retries++);
        }
        if (phase === 'denied') {
          cancelSample();
          setCore(emptyCore);
          setPings([]);
          setSystems([]);
        }
        schedule();
        return;
      }
      if (kind === 'session' && validation && validation.id === id) {
        const request = validation;
        validation = undefined;
        window.clearTimeout(request.timer);
        if (state === 'ok' && typeof data.session_key === 'string') request.resolve(data.session_key);
        else request.reject(new Error(state === 'denied'
          ? 'Esa sesión no existe o no pertenece a tu perfil.'
          : 'No se pudo comprobar esa sesión. Inténtalo de nuevo.'));
        return;
      }
      const active = sample;
      if (!active || id !== active.id || typeof kind !== 'string' || !active.expected.delete(kind)) return;
      const at = checkTime(data.checked_at);
      if (!document.hidden) {
        if (kind === 'core') {
          if (state === 'denied') {
            phase = 'denied';
            setConnection({ phase });
            setPings([]);
            setSystems([]);
            setPingState('denied');
            setSystemState('denied');
            setCore(emptyCore);
            cancelValidation('Ya no tienes permiso para acceder al Gateway.');
            cancelSample();
            return;
          }
          const checked = state === 'connected' || state === 'disconnected' ? state : 'unknown';
          lastCoreAt = Date.now();
          setCore(previous => ({ state: checked, at: at ?? previous.at, reason: data.reason }));
        } else if (kind === 'ping') {
          const elapsed = performance.now() - active.sentAt;
          setPingState(state === 'ok' ? 'ok' : 'unavailable');
          if (state === 'ok' && at) {
            lastPingAt = Date.now();
            setPings(history => keepLatest(history, { value: elapsed, at }));
          }
        } else if (kind === 'system') {
          if (state === 'ok' && at && data.values && typeof data.values === 'object') {
            const value = data.values as SystemInfo;
            lastSystemAt = Date.now();
            setSystems(history => keepLatest(history, { value, at }));
            setSystemState('ok');
          } else {
            setSystemState(state === 'denied' ? 'denied' : 'unavailable');
            if (state === 'denied') setSystems([]);
          }
        }
      }
      if (active.expected.size === 0) {
        cancelSample();
        schedule();
      }
    });

    function onVisibility() {
      if (document.hidden) {
        hiddenAt = Date.now();
        window.clearTimeout(pollTimer);
        window.clearTimeout(retryTimer);
        cancelSample();
        return;
      }
      const now = Date.now();
      if (lastCoreAt && now - lastCoreAt > STALE_AFTER_MS) setCore(previous => ({ ...previous, state: 'unknown' }));
      if (lastPingAt && now - lastPingAt > STALE_AFTER_MS) setPingState('unavailable');
      if (lastSystemAt && now - lastSystemAt > STALE_AFTER_MS) setSystemState('unavailable');
      if (!connectionId || (hiddenAt && now - hiddenAt >= LEASE_RESUME_MS) || phase === 'offline'
        || (phase === 'connecting' && retries > 0)) open();
      else schedule();
      hiddenAt = 0;
    }
    document.addEventListener('visibilitychange', onVisibility);
    open();
    return () => {
      retired = true;
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearTimeout(pollTimer);
      window.clearTimeout(connectTimer);
      window.clearTimeout(retryTimer);
      cancelSample();
      cancelValidation('La vista de Gateway se cerró.');
      client.send('gateway.overview.close');
    };
  }, [attempt, client, owner, wire]);

  const reconnect = useCallback(() => setAttempt(value => value + 1), []);
  const validateSession = useCallback((key: string) => validate.current(key), []);
  return { connection, core, pings, pingState, systems, systemState, reconnect, validateSession };
}
export type GatewayOverviewData = ReturnType<typeof useGatewayOverview>;
