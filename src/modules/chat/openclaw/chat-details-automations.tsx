/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-summary-automations.tsx, chat-automation-mobile.tsx and session-automation-result.tsx.
 */
import { useEffect, useState } from 'react';
import { ChevronRight, Clock3, Pause, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { ApiError, api } from '@/services/api';
import { nativeManagementHref, validNativeAutomationId } from '@/services/native-shell-contract';
import { useAuthStore } from '@/stores/auth.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import './chat-details-automations.css';

type Schedule = { kind: string; at?: string; every_ms?: number; expr?: string; tz?: string };
type Job = { id: string; name: string; enabled: boolean; auto_disabled?: boolean; running_at_ms?: number;
  schedule_kind?: string; schedule?: Schedule; last_run_at_ms?: number; last_run_status?: string };
type Page = { session_id: string; total: number; next_offset: number | null; jobs: Job[] };
type Read = { key: string; query: number; jobs: Job[]; total?: number; next?: number;
  error?: 'denied' | 'read'; epoch: object };

export function useDetailsAutomations(conversationId: string | null, presented: boolean, sessionId: string) {
  const principal = useAuthStore(state => `${state.user?.id ?? ''}:${state.sessionGeneration}`);
  const socket = useWebSocketStore(state => state.client);
  const online = useWebSocketStore(state => state.status === 'connected');
  const epoch = socket ?? null;
  const key = JSON.stringify([principal, conversationId, sessionId]);
  const [request, setRequest] = useState<{ key: string; offset: number; query: number; epoch: object | null }>();
  const [read, setRead] = useState<Read>();
  const selection = request?.key === key && request.epoch === epoch ? request : undefined;
  const offset = selection?.offset ?? 0;
  const query = selection?.query ?? 0;
  const current = read?.key === key ? read : undefined;

  useEffect(() => {
    if (!presented || !conversationId || !online || !epoch) return;
    const abort = new AbortController();
    const requestPage = async () => {
      try {
        const { data } = await api.get<{ data: Page }>(`/conversations/threads/${encodeURIComponent(conversationId)}/automations`,
          { session_id: sessionId, offset }, { signal: abort.signal });
        if (abort.signal.aborted) return;
        if (data.session_id !== sessionId || !Array.isArray(data.jobs) || !Number.isSafeInteger(data.total) || data.total < 0 ||
            data.jobs.some(job => !validNativeAutomationId(job.id)) ||
            (data.next_offset !== null && (!Number.isSafeInteger(data.next_offset) || data.next_offset <= offset))) {
          throw new Error('Unexpected automation page');
        }
        setRead(previous => {
          const jobs = new Map((offset && previous?.key === key && previous.epoch === epoch ? previous.jobs : []).map(job => [job.id, job]));
          for (const job of data.jobs) jobs.set(job.id, job);
          return { key, query, jobs: [...jobs.values()], total: data.total, next: data.next_offset ?? undefined, epoch };
        });
      } catch (error) {
        if (abort.signal.aborted) return;
        const denied = error instanceof ApiError && (error.status === 403 || error.status === 404);
        setRead(previous => {
          const retained = !denied && previous?.key === key && previous.epoch === epoch ? previous : undefined;
          return { ...retained, key, query, jobs: retained?.jobs ?? [], error: denied ? 'denied' : 'read', epoch };
        });
      }
    };
    void requestPage();
    return () => abort.abort();
  }, [conversationId, epoch, key, offset, online, presented, query, sessionId]);

  const busy = online && presented && (current?.query !== query || current?.epoch !== epoch);
  const next = current?.next;
  const go = (page: number) => setRequest({ key, offset: page, query: query + 1, epoch });
  const visible = Boolean(conversationId && (current?.jobs.length || current?.error));
  return { visible, busy, online, jobs: current?.jobs ?? [], total: current?.total, error: current?.error,
    retry: () => go(0), more: next === undefined ? undefined : () => go(next) };
}

type Inventory = ReturnType<typeof useDetailsAutomations>;
const labels: Record<string, string> = { at: 'Una vez', every: 'Intervalo', cron: 'Cron', event: 'Evento',
  'on-exit': 'Al terminar', stream: 'Flujo' };
const runLabels: Record<string, string> = { ok: 'Correcta', error: 'Con error', skipped: 'Omitida' };
const dates = new Intl.DateTimeFormat('es', { dateStyle: 'short', timeStyle: 'short' });

function formatDate(value: string | number | undefined) {
  if (value == null) return;
  const date = new Date(value);
  if (Number.isFinite(date.valueOf())) return dates.format(date);
}

function scheduleText(job: Job) {
  const schedule = job.schedule;
  if (schedule?.at) return formatDate(schedule.at);
  if (schedule?.every_ms) return `Cada ${Math.round(schedule.every_ms / 1000)} s`;
  if (schedule?.expr) return [schedule.expr, schedule.tz].filter(Boolean).join(' · ');
  return labels[schedule?.kind ?? job.schedule_kind ?? ''];
}

export function DetailsAutomationList({ conversationId, inventory }: { conversationId: string; inventory: Inventory }) {
  return <section className="session-automation-list" aria-label="Automatizaciones de la sesión" aria-busy={inventory.busy}>
    {!inventory.online && <p role="status">Sin conexión. Se muestra la última consulta de esta sesión.</p>}
    {inventory.busy && inventory.jobs.length === 0 && <p role="status">Consultando las automatizaciones…</p>}
    {inventory.error && <div className="session-automation-list__status" role="status">
      <span>{inventory.error === 'denied' ? 'El acceso a estas automatizaciones ya no está disponible.' : 'No se pudieron consultar las automatizaciones.'}</span>
      <button type="button" className="btn" disabled={inventory.busy || !inventory.online} onClick={inventory.retry}>Reintentar</button>
    </div>}
    {inventory.jobs.length > 0 && <ul>{inventory.jobs.map(job => {
      const status = job.auto_disabled ? 'Requiere atención' : !job.enabled ? 'En pausa' :
        inventory.online && job.running_at_ms != null ? 'En ejecución' : scheduleText(job);
      const result = [runLabels[job.last_run_status ?? ''], formatDate(job.last_run_at_ms)].filter(Boolean).join(' · ');
      return <li key={job.id}><Link className="session-automation-list__row"
        to={nativeManagementHref({ kind: 'automations', jobId: job.id })} state={{ fromChat: conversationId }}>
        <span className="session-automation-list__icon" aria-hidden="true"><Clock3 size={18} />
          {job.auto_disabled ? <TriangleAlert size={11} /> : !job.enabled && <Pause size={11} />}</span>
        <span className="session-automation-list__copy"><strong>{job.name || job.id}</strong>
          {status && <small>{status}</small>}{result && <small>Última ejecución · {result}</small>}</span>
        <ChevronRight size={15} aria-hidden="true" />
      </Link></li>;
    })}</ul>}
    {inventory.more && <button type="button" className="btn" disabled={inventory.busy || Boolean(inventory.error) || !inventory.online}
      onClick={inventory.more}>Ver más</button>}
  </section>;
}
