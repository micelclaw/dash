import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, ChevronLeft, ChevronRight, Clock, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { AgentAvatar } from '@/components/shared/AgentAvatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api, ApiError } from '@/services/api';
import { useWebSocketStore } from '@/stores/websocket.store';
import type { NativeAutomationSelection } from '@/services/native-shell-contract';
import { nativeGatewaySessionHref } from './native-gateway-navigation';
import { readSessionAgents } from './personal-session-api';

type Schedule = { kind: string; at?: string; everyMs?: number; expr?: string; tz?: string };
type Agent = Awaited<ReturnType<typeof readSessionAgents>>[number];
type Job = { id: string; name: string; displayName?: string; enabled: boolean; schedule?: Schedule;
  scheduleKind: string; nextRunAtMs?: number | null; lastRunAtMs?: number | null; lastRunStatus?: string | null };
type Detail = Omit<Job, 'schedule' | 'scheduleKind'> & { schedule: Schedule; description?: string;
  agentId: string; sessionTarget: string; sessionKey?: string;
  wakeMode: string; payload: { kind: string; message?: string; text?: string };
  delivery?: { mode: string; channel?: string; accountId?: string; to?: string } };
type Run = { runId?: string; sessionId?: string; sessionKey?: string; ts: number; status?: string;
  summary?: string; error?: string; deliveryStatus?: string };
type Page = { total: number; nextOffset?: number | null };
const scheduleKinds = { all: 'Todas', at: 'Una vez', every: 'Intervalo', cron: 'Cron', event: 'Evento',
  'on-exit': 'Al terminar', stream: 'Flujo' };
const runStatuses = { all: 'Todas', ok: 'OK', error: 'Error', skipped: 'Omitida', unknown: 'Desconocida' };
const triggerKinds = { all: 'Todas', conditional: 'Condicional', unconditional: 'Sin condición' };
type Filters = { enabled: 'all' | 'enabled' | 'disabled'; scheduleKind: keyof typeof scheduleKinds;
  lastRunStatus: keyof typeof runStatuses; trigger: keyof typeof triggerKinds;
  sortBy: 'nextRunAtMs' | 'updatedAtMs' | 'name'; sortDir: 'asc' | 'desc' };
const defaultFilters: Filters = { enabled: 'all', scheduleKind: 'all', lastRunStatus: 'all', trigger: 'all',
  sortBy: 'nextRunAtMs', sortDir: 'asc' };
const base = '/gateway/personal-automations';
const listUrl = '/gateway?tab=cron';
const selectClass = 'w-full rounded-md border border-[var(--border)] bg-[var(--surface)] p-2 text-sm';

function request<T>(method: 'list' | 'detail' | 'history', body: unknown, signal: AbortSignal) {
  return api.post<{ data: T }>(base + '/' + method, body, { signal, timeout: 110_000 }).then(response => response.data);
}

function useAutomationRead<T>(load: ((signal: AbortSignal) => Promise<T>) | undefined, generation: number) {
  const [response, setResponse] = useState<{ load: typeof load; generation: number; data?: T; error?: Error }>();
  useEffect(() => {
    if (!load) return;
    const abort = new AbortController();
    load(abort.signal).then(data => {
      if (!abort.signal.aborted) setResponse({ load, generation, data });
    }, error => {
      if (!abort.signal.aborted) setResponse({ load, generation, error: error instanceof Error ? error : new Error('Automation read failed') });
    });
    return () => abort.abort();
  }, [load, generation]);
  return response && response.load === load && response.generation === generation ? response : undefined;
}

function date(value?: number | string | null) {
  if (value == null) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? '—' : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'short', timeStyle: 'short',
  }).format(parsed);
}

function scheduleText(schedule?: Schedule, fallback = '—') {
  if (schedule?.everyMs) return `Cada ${Math.round(schedule.everyMs / 1_000)} s`;
  if (schedule?.at) return date(schedule.at);
  if (schedule?.expr) return [schedule.expr, schedule.tz].filter(Boolean).join(' · ');
  return scheduleKinds[fallback as keyof typeof scheduleKinds] ?? fallback;
}

function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  return <div role="alert" className="space-y-2 rounded-md border border-[var(--border)] p-4">
    <p>{error instanceof ApiError && error.status === 404
      ? 'La automatización o la ejecución no está disponible con esta cuenta.'
      : 'No se pudo completar la lectura de Gateway.'}</p>
    <Button size="sm" variant="outline" onClick={retry}>Reintentar</Button>
  </div>;
}

function Pages({ page, offset, onChange }: { page: Page; offset: number; onChange: (offset: number) => void }) {
  return <nav aria-label="Paginación de automatizaciones" className="flex items-center justify-between gap-3">
    <Button size="sm" variant="ghost" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - 12))}>
      <ChevronLeft size={16} /> Anterior
    </Button>
    <span>{page.total} resultados</span>
    <Button size="sm" variant="ghost" disabled={page.nextOffset == null} onClick={() => {
      if (page.nextOffset != null) onChange(page.nextOffset);
    }}>Siguiente <ChevronRight size={16} /></Button>
  </nav>;
}

function AutomationDetail({ selection, agents, generation, refresh }: {
  selection: NativeAutomationSelection; agents: Agent[]; generation: number; refresh: () => void;
}) {
  const { jobId, runId } = selection;
  const [history, setHistory] = useState(Boolean(runId));
  const [offset, setOffset] = useState(0);
  const readDetail = useCallback((signal: AbortSignal) => request<Detail>('detail', { id: jobId }, signal), [jobId]);
  const readHistory = useCallback((signal: AbortSignal) => request<Page & { entries: Run[] }>(
    'history', { id: jobId, runId, offset }, signal,
  ), [jobId, runId, offset]);
  const detail = useAutomationRead(readDetail, generation);
  const runs = useAutomationRead(history && detail?.data ? readHistory : undefined, generation);
  const job = detail?.data;
  const agent = agents.find(entry => entry.id === job?.agentId);

  return <div className="space-y-4">
    <Link className="inline-flex items-center gap-1 text-sm text-primary hover:underline" to={listUrl}>
      <ArrowLeft size={16} /> Volver a Automatizaciones
    </Link>
    {detail?.error && <ReadError error={detail.error} retry={refresh} />}
    {!detail && <p role="status">Cargando definición de la automatización…</p>}
    {job && <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{job.name}</h2>
        <span>{job.enabled ? 'Activa' : 'En pausa'}</span>
      </div>
      <div className="flex gap-2">
        <Button variant={history ? 'ghost' : 'outline'} onClick={() => setHistory(false)}>Definición</Button>
        <Button variant={history ? 'outline' : 'ghost'} onClick={() => setHistory(true)}>Historial</Button>
      </div>
      {!history ? <>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-3">
            <section aria-label="Instrucciones" className="space-y-2 rounded-md border border-[var(--border)] p-3">
              <h3 className="font-medium">Instrucciones</h3>
              <p className="whitespace-pre-wrap break-words">{job.payload.message ?? job.payload.text ?? '—'}</p>
            </section>
            <section className="space-y-2 rounded-md border border-[var(--border)] p-3">
              <h3 className="font-medium">Programación</h3>
              <p className="flex items-center gap-2"><Clock size={15} />{scheduleText(job.schedule, job.schedule.kind)}</p>
            </section>
          </div>
          <div className="space-y-3">
            <section className="space-y-2 rounded-md border border-[var(--border)] p-3">
              <h3 className="font-medium">General</h3>
              {agent && <p className="flex items-center gap-2"><AgentAvatar avatar={agent.avatar} name={agent.label} />{agent.label}</p>}
              {job.description && <p className="break-words">{job.description}</p>}
            </section>
            <section className="space-y-2 rounded-md border border-[var(--border)] p-3">
              <h3 className="font-medium">Entrega</h3>
              <p className="break-words">{[job.delivery?.mode, job.delivery?.channel, job.delivery?.accountId, job.delivery?.to]
                .filter(Boolean).join(' · ') || 'Sin entrega externa'}</p>
            </section>
          </div>
        </div>
        <details className="rounded-md border border-[var(--border)] p-3">
          <summary className="cursor-pointer">Opciones avanzadas</summary>
          <dl className="mt-2 space-y-1 break-words">
            <dt>Sesión</dt><dd className="text-muted-foreground">{job.sessionKey ?? job.sessionTarget}</dd>
            <dt>Activación</dt><dd className="text-muted-foreground">{job.wakeMode}</dd>
          </dl>
        </details>
      </> : <>
        {runs?.error && <ReadError error={runs.error} retry={refresh} />}
        {!runs && <p role="status">Cargando ejecuciones…</p>}
        {runs?.data && <>
          {!runs.data.entries.length && <p>No hay ejecuciones para esta selección.</p>}
          <ul className="space-y-2">
            {runs.data.entries.map(run => <li key={run.runId ?? run.ts} className="space-y-1 rounded-md border border-[var(--border)] p-3">
              <div className="flex flex-wrap gap-2">
                <span>{date(run.ts)}</span><span>{run.status ?? 'Desconocida'}</span>
                {run.deliveryStatus && <span>{run.deliveryStatus}</span>}
              </div>
              {(run.error || run.summary) && <p className="whitespace-pre-wrap break-words">{run.error ?? run.summary}</p>}
              {run.sessionId && run.sessionKey && run.runId && <Link className="text-primary hover:underline" to={
                nativeGatewaySessionHref({ session_key: run.sessionKey, session_id: run.sessionId })
                + '&' + new URLSearchParams({ job_id: jobId, run_id: run.runId })
              }>Abrir sesión de la ejecución</Link>}
            </li>)}
          </ul>
          {!runId && <Pages page={runs.data} offset={offset} onChange={setOffset} />}
        </>}
      </>}
    </>}
  </div>;
}

export function PersonalAutomationsTab({ selection }: { selection?: NativeAutomationSelection }) {
  const status = useWebSocketStore(state => state.status);
  if (status === 'reconnecting' || status === 'auth_failed') {
    return <section data-personal-automations="react" className="p-3 text-sm lg:p-5">
      <p role="status">Esperando la reconexión para comprobar tu acceso.</p>
    </section>;
  }
  return <PersonalAutomationsView selection={selection} />;
}

function PersonalAutomationsView({ selection }: { selection?: NativeAutomationSelection }) {
  const [generation, setGeneration] = useState(0);
  const [agentId, setAgentId] = useState<string>();
  const [filters, setFilters] = useState(defaultFilters);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const refresh = useCallback(() => setGeneration(value => value + 1), []);
  const roster = useAutomationRead(readSessionAgents, generation);
  const agents = roster?.data ?? [];
  const agent = agents.find(row => row.id === agentId) ?? agents[0];
  const selectedAgentId = agent?.id;
  const load = useCallback((signal: AbortSignal) => request<Page & { jobs: Job[] }>(
    'list', { agentId: selectedAgentId, query: search, offset, ...filters }, signal,
  ), [selectedAgentId, search, offset, filters]);
  const list = useAutomationRead(selectedAgentId && !selection ? load : undefined, generation);
  const change = <K extends keyof Filters>(key: K, value: Filters[K]) => {
    setFilters(current => ({ ...current, [key]: value }));
    setOffset(0);
  };

  return <section data-personal-automations="react" className="h-full overflow-auto p-3 text-sm lg:p-5">
    <p className="mb-4 text-muted-foreground">Tu cuenta puede consultar automatizaciones. Gateway requiere autorización administrativa para sus cambios.</p>
    {roster?.error && <ReadError error={roster.error} retry={refresh} />}
    {selection ? <AutomationDetail key={selection.jobId + ':' + (selection.runId ?? '')}
      selection={selection} agents={agents} generation={generation} refresh={refresh} /> : <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {agent && <Select value={agent.id} onValueChange={value => { setAgentId(value); setOffset(0); }}>
          <SelectTrigger className="w-52" aria-label="Agente"><SelectValue /></SelectTrigger>
          <SelectContent>{agents.map(entry => <SelectItem value={entry.id} key={entry.id}>
            <span className="inline-flex items-center gap-2"><AgentAvatar avatar={entry.avatar} name={entry.label} />{entry.label}</span>
          </SelectItem>)}</SelectContent>
        </Select>}
        <form onSubmit={event => { event.preventDefault(); setSearch(query.trim()); setOffset(0); }}>
          <Input aria-label="Buscar automatizaciones" placeholder="Buscar" maxLength={256} value={query} onChange={event => setQuery(event.target.value)} />
        </form>
        <Popover>
          <PopoverTrigger asChild><Button variant="outline"><SlidersHorizontal size={15} /> Filtros</Button></PopoverTrigger>
          <PopoverContent className="space-y-3" align="end">
            <label className="block">Programación
              <select aria-label="Programación" className={selectClass} value={filters.scheduleKind} onChange={event => change('scheduleKind', event.target.value as Filters['scheduleKind'])}>
                {Object.entries(scheduleKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="block">Última ejecución
              <select className={selectClass} value={filters.lastRunStatus} onChange={event => change('lastRunStatus', event.target.value as Filters['lastRunStatus'])}>
                {Object.entries(runStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="block">Condición
              <select className={selectClass} value={filters.trigger} onChange={event => change('trigger', event.target.value as Filters['trigger'])}>
                {Object.entries(triggerKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="block">Ordenar por
              <select className={selectClass} value={filters.sortBy} onChange={event => change('sortBy',event.target.value as Filters['sortBy'])}>
                <option value="nextRunAtMs">Próxima ejecución</option><option value="updatedAtMs">Actualización</option><option value="name">Nombre</option>
              </select>
            </label>
            <label className="block">Dirección
              <select className={selectClass} value={filters.sortDir} onChange={event => change('sortDir',event.target.value as Filters['sortDir'])}>
                <option value="asc">Ascendente</option><option value="desc">Descendente</option>
              </select>
            </label>
          </PopoverContent>
        </Popover>
        <Button variant="ghost" onClick={refresh} aria-label="Actualizar automatizaciones"><RefreshCw size={16} /></Button>
      </div>
      <div className="flex flex-wrap gap-1" aria-label="Estado">
        {(['all','enabled','disabled'] as const).map(value => <Button size="sm" key={value}
          aria-pressed={filters.enabled === value} variant={filters.enabled === value ? 'outline' : 'ghost'}
          onClick={() => change('enabled', value)}>{value === 'all' ? 'Todas' : value === 'enabled' ? 'Activas' : 'En pausa'}</Button>)}
      </div>
      {!roster && <p role="status">Cargando agentes…</p>}
      {roster?.data && !agents.length && <p>No hay agentes disponibles en esta cuenta.</p>}
      {selectedAgentId && !list && <p role="status">Cargando automatizaciones…</p>}
      {list?.error && <ReadError error={list.error} retry={refresh} />}
      {list?.data && <>
        {list.data.jobs.length ? <div className="overflow-auto rounded-md border border-[var(--border)]">
          <table className="min-w-[600px] w-full text-left">
            <thead className="bg-[var(--surface)]"><tr>
              {['Nombre','Programación','Próxima ejecución','Última ejecución'].map(label => <th scope="col" className="p-3 font-medium" key={label}>{label}</th>)}
            </tr></thead>
            <tbody>{list.data.jobs.map(job => <tr key={job.id} className="border-t border-[var(--border)]">
              <td className="p-3"><Link className="text-primary hover:underline" to={listUrl + '&' + new URLSearchParams({job:job.id})}>
                {job.displayName ?? job.name}
              </Link><p className="text-muted-foreground">{agent?.label}{job.enabled ? '' : ' · En pausa'}</p></td>
              <td className="p-3">{scheduleText(job.schedule,job.scheduleKind)}</td>
              <td className="p-3">{date(job.nextRunAtMs)}</td>
              <td className="p-3">{date(job.lastRunAtMs)}{job.lastRunStatus && ' · ' + job.lastRunStatus}</td>
            </tr>)}</tbody>
          </table>
        </div> : <p role="status">No hay automatizaciones.</p>}
        <Pages page={list.data} offset={offset} onChange={setOffset} />
      </>}
    </div>}
  </section>;
}
