import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ExternalLink, Save, Stethoscope } from 'lucide-react';
import { Link } from 'react-router';
import { api, ApiError } from '@/services/api';
import { toolEmoji } from '@/config/tool-rendering';
import { isBaseTool, selectionHasTool, toggleToolSelection, TOOL_PRESETS } from '@/config/tool-access';
import type { BaseToolSelection, ProfileTool, ToolPreset } from '@/config/tool-access';

interface NativePolicy {
  profile: ToolPreset | null;
  allow: string[] | null;
  also_allow: string[] | null;
  deny: string[] | null;
}
interface AgentPolicy {
  revision: string | null;
  core_revision: string;
  global_revision: string;
  selection_revision: string;
  selection: BaseToolSelection | null;
  global: NativePolicy;
  agent: NativePolicy;
}
interface Tool extends ProfileTool { description?: string; desc?: string; group?: string; }
interface Group { id: string; origin: 'openclaw_native' | 'micelclaw_system'; label: string; tools: Tool[]; }
interface AppGroup { domain: string; mode: 'core' | 'full' | null; tools: Array<{ name: string; description: string; granted: boolean }>; }
interface Catalog {
  groups: Group[];
  native_catalog_source: 'gateway' | 'fallback';
  app_groups: AppGroup[];
  mcp_connection_count: number;
  effective: {
    profile: ToolPreset;
    access_mode: 'standard' | 'restricted';
    tools: Array<{ name: string; origin: string; configured: boolean; effective: boolean; reason: string }>;
  };
}
interface Template { id: string; name: string; revision: string; base_profile: ToolPreset; also_allow: string[]; deny: string[]; }
interface Readback { policy: AgentPolicy; catalog: Catalog; }
interface Draft { value: BaseToolSelection; pinned: AgentPolicy; kind: 'preset' | 'custom' | 'template'; template?: Template; }
interface RuntimeDiagnosis {
  configured_system_catalog_version?: number;
  gateway_system_catalog_version?: number | null;
  recovery: string;
  expected_tools?: string[];
  observed_tools?: string[];
  plugin?: { runtime_observed?: boolean; registration_errors?: string[] };
}

const emptySelection = (profile: ToolPreset | null): BaseToolSelection => ({ profile, also_allow: [], deny: [] });
const caption = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const control = 'rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-xs text-[var(--text)] disabled:opacity-50';
const TIMEOUT = 55_000;
const idKey = (tool: { origin: string; name: string }) => `${tool.origin}:${tool.name}`;
const selectionEqual = (a: BaseToolSelection, b: BaseToolSelection) => a.profile === b.profile
  && JSON.stringify([...a.also_allow].sort()) === JSON.stringify([...b.also_allow].sort())
  && JSON.stringify([...a.deny].sort()) === JSON.stringify([...b.deny].sort());

function initialSelection({policy,catalog}: Readback): BaseToolSelection {
  if (policy.selection) return policy.selection;
  const base = new Set(catalog.groups.flatMap(group => group.tools.filter(isBaseTool).map(tool => tool.name)));
  const add = (policy.agent.also_allow ?? []).filter(value => base.has(value) && value !== 'show_widget');
  const deny = (policy.agent.deny ?? []).filter(value => base.has(value));
  return {
    profile: policy.agent.profile ?? (add.length || deny.length ? catalog.effective.profile : null),
    also_allow: add,
    deny,
  };
}

const get = async <T,>(path: string, signal: AbortSignal) =>
  (await api.get<{data:T}>(path, undefined, { signal, timeout: TIMEOUT })).data;

const getAgentCatalog = (agentId: string, signal: AbortSignal, preview = false) =>
  get<Catalog>(`/managed-agents/tool-catalog?agent_id=${encodeURIComponent(agentId)}${preview ? '&catalog_mode=preview' : ''}`, signal);

async function readAgentTools(agentId: string, signal: AbortSignal): Promise<Readback> {
  const [policy,catalog] = await Promise.all([
    get<AgentPolicy>(`/managed-agents/${agentId}/tool-access`, signal),
    getAgentCatalog(agentId, signal, true),
  ]);
  return {policy,catalog};
}

function Count({on,total,highlightPartial = false}: {on: number | null;total:number;highlightPartial?:boolean}) {
  const shade = on === null || !on ? 'text-[var(--text-muted)]' : highlightPartial || on === total ? 'text-emerald-400' : 'text-amber-300';
  return <span className={`ml-auto shrink-0 tabular-nums ${shade}`}>{on === null ? 'Desconocido' : `${on}/${total}`}</span>;
}

export function AgentToolAccess({ agentId }: { agentId: string; agentName: string }) {
  return <AgentToolAccessView key={agentId} agentId={agentId} />;
}

function AgentToolAccessView({agentId}: {agentId:string}) {
  const [saved, setSaved] = useState<Readback | null>(null);
  const [catalogStale, setCatalogStale] = useState(false);
  const [catalogChecking, setCatalogChecking] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [templateError, setTemplateError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [runtime, setRuntime] = useState<RuntimeDiagnosis | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const catalogRequest = useRef<AbortController | null>(null);
  const pending = useRef<{value:BaseToolSelection; revision:string} | null>(null);
  const runtimeRequest = useRef<AbortController | null>(null);

  const refreshCatalog = useCallback(async (policy: AgentPolicy) => {
    catalogRequest.current?.abort();
    const controller = new AbortController();
    catalogRequest.current = controller;
    setCatalogChecking(true);
    try {
      const catalog = await getAgentCatalog(agentId, controller.signal);
      if (!controller.signal.aborted && catalog.native_catalog_source === 'gateway') {
        setSaved(current => current?.policy === policy ? {policy,catalog} : current);
      }
    } catch {
      // The compatibility inventory is already rendered and remains usable.
    } finally {
      if (catalogRequest.current === controller) {
        catalogRequest.current = null;
        if (!controller.signal.aborted) setCatalogChecking(false);
      }
    }
  }, [agentId]);

  const load = useCallback(async (controller: AbortController) => {
    catalogRequest.current?.abort();
    setCatalogChecking(false);
    try {
      const values = await readAgentTools(agentId, controller.signal);
      if (!controller.signal.aborted) {
        setSaved(values);
        setCatalogStale(false);
        const attempted = pending.current;
        const current = values.policy.selection;
        if (attempted && current && values.policy.selection_revision !== attempted.revision &&
          selectionEqual(current, attempted.value)) {
          pending.current = null;
          setDraft(null);
          setNotice('Selección guardada');
        }
        if (values.catalog.native_catalog_source === 'fallback') void refreshCatalog(values.policy);
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'No se pudo leer la política.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
      if (request.current === controller) request.current = null;
    }
  }, [agentId,refreshCatalog]);

  useEffect(() => {
    const initial = new AbortController();
    const templateRead = new AbortController();
    request.current = initial;
    void load(initial);
    void get<{profiles:Template[]}>('/security/tool-policy/profiles', templateRead.signal)
      .then(value => { if (!templateRead.signal.aborted) setTemplates(value.profiles); })
      .catch(() => { if (!templateRead.signal.aborted) setTemplateError(true); });
    return () => { request.current?.abort(); templateRead.abort(); catalogRequest.current?.abort(); runtimeRequest.current?.abort(); };
  }, [load]);

  const reload = () => {
    if (request.current) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    request.current = controller;
    void load(controller);
  };
  const savedSelection = saved && initialSelection(saved);
  const needsLegacyCatalog = !!saved && saved.catalog.native_catalog_source === 'fallback' && !saved.policy.selection &&
    [...(saved.policy.agent.also_allow ?? []), ...(saved.policy.agent.deny ?? [])].some(name => name !== 'show_widget' &&
      !saved.catalog.groups.some(group => group.tools.some(tool => isBaseTool(tool) && tool.name === name)));
  const choice = draft?.value ?? savedSelection;
  const groupStates = new Map(saved?.catalog.effective.tools.map(tool => [idKey(tool), tool]));
  const desired = choice && (choice.profile === null && saved
    ? { profile: saved.policy.global.profile ?? saved.catalog.effective.profile,
      also_allow: saved.policy.global.also_allow ?? [], deny: saved.policy.global.deny ?? [] } : choice);
  const currentSelect = draft?.kind === 'template' && draft.template ? `template:${draft.template.id}`
    : draft?.kind === 'custom' || choice?.also_allow.length || choice?.deny.length ? 'custom' : choice?.profile ?? 'inherit';

  function choose(value: string) {
    if (!choice || !saved || busy || loading || needsLegacyCatalog) return;
    const pinned = draft?.pinned ?? saved.policy;
    setNotice(null);
    if (value === 'custom') {
      setDraft({ kind: 'custom', pinned, value: choice.profile === null ? desired! : choice });
      return;
    }
    if (value.startsWith('template:')) {
      const template = templates?.find(row => row.id === value.slice(9));
      if (template) setDraft({ kind: 'template', pinned, template, value: {
        profile: template.base_profile, also_allow: template.also_allow, deny: template.deny,
      } });
      return;
    }
    setDraft({ kind: 'preset', pinned, value: emptySelection(value === 'inherit' ? null : value as ToolPreset) });
  }
  const edit = (tool: Tool) => {
    if (!desired || !saved || busy || loading || needsLegacyCatalog) return;
    setNotice(null);
    setDraft({ kind: 'custom', pinned: draft?.pinned ?? saved.policy, value: toggleToolSelection(tool, desired) });
  };

  const save = async () => {
    if (!draft || !saved?.policy.revision || request.current || needsLegacyCatalog) return;
    const controller = new AbortController();
    request.current = controller;
    catalogRequest.current?.abort();
    setCatalogChecking(false);
    const pinned = draft.pinned;
    const submitted = draft;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const {template,value} = submitted;
      pending.current = { value, revision: pinned.selection_revision };
      let interrupted: unknown;
      try {
        await api.patch(`/managed-agents/${agentId}/tool-access`, {
          scope: 'agent', expected_revision: pinned.revision, expected_global_revision: pinned.global_revision,
          expected_core_revision: pinned.core_revision, expected_selection_revision: pinned.selection_revision,
          selection: template ? { template_id: template.id, template_revision: template.revision } : value,
        }, {signal:controller.signal,timeout:150_000});
      } catch (cause) {
        if (controller.signal.aborted || cause instanceof ApiError && cause.status && cause.status < 500) {
          pending.current = null;
          throw cause;
        }
        interrupted = cause;
      }
      // The persisted selection is the receipt. Inspect it even if the
      // runtime catalog is temporarily unavailable after a config change.
      let freshPolicy: AgentPolicy | undefined;
      for (let attempt = 0; attempt < 3 && !freshPolicy; attempt += 1) {
        try {
          freshPolicy = await get<AgentPolicy>(`/managed-agents/${agentId}/tool-access`,controller.signal);
        } catch (cause) {
          if (controller.signal.aborted || attempt === 2 || cause instanceof ApiError && cause.status && cause.status < 500) throw cause;
          await new Promise(resolve => setTimeout(resolve,800));
        }
      }
      if (!freshPolicy?.selection || !selectionEqual(freshPolicy.selection, value) ||
          interrupted && freshPolicy.selection_revision === pinned.selection_revision) {
        throw interrupted ?? new Error('No se pudo confirmar la selección guardada.');
      }
      if (controller.signal.aborted) return;
      pending.current = null;
      setSaved({policy:freshPolicy,catalog:saved.catalog});
      setCatalogStale(true);
      setDraft(null);
      setRuntime(null);
      setNotice('Selección guardada');
      try {
        const catalog = await getAgentCatalog(agentId, controller.signal, true);
        if (!controller.signal.aborted) {
          setSaved({policy:freshPolicy,catalog});
          setCatalogStale(false);
          if (catalog.native_catalog_source === 'fallback') void refreshCatalog(freshPolicy);
        }
      } catch {
        if (!controller.signal.aborted) setError('Selección guardada. El catálogo está pendiente de comprobar.');
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'El cambio no se pudo confirmar.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      if (request.current === controller) request.current = null;
    }
  };
  const inspectRuntime = async () => {
    if (runtimeRequest.current) return;
    const request = new AbortController();
    runtimeRequest.current = request;
    setRuntimeError(null);
    try {
      const observed = await get<RuntimeDiagnosis>(`/managed-agents/${agentId}/runtime-capabilities`,request.signal);
      if (!request.signal.aborted) setRuntime(observed);
    } catch (cause) {
      if (!request.signal.aborted) setRuntimeError(cause instanceof Error ? cause.message : 'Runtime desconocido.');
    } finally {
      if (runtimeRequest.current === request) runtimeRequest.current = null;
    }
  };
  const toggle = (key: string) => setExpanded(previous => {
    const next = new Set(previous);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const q = query.trim().toLowerCase();
  const match = (...values: Array<string | undefined>) => !q || values.join(' ').toLowerCase().includes(q);
  const selected = (tool: Tool): boolean | null => {
    if (catalogStale) return null;
    return draft && desired ? selectionHasTool(tool, desired) : groupStates.get(idKey(tool))?.configured ?? null;
  };
  const appRows = (rows: AppGroup[], prefix: string) => rows.filter(app =>
    match(app.domain) || app.tools.some(tool => match(tool.name,tool.description))).map(app => {
    const key = prefix+app.domain;
    return <div key={key} className="rounded border border-[var(--border)]">
      <button type="button" aria-expanded={expanded.has(key) || !!q} onClick={() => toggle(key)} className="flex w-full items-center gap-2 px-2 py-1.5 text-xs">
        <ChevronDown size={13} aria-hidden className={expanded.has(key) || q ? '' : '-rotate-90'} />
        <span>{caption(app.domain)}</span>{app.mode && <span className="text-[var(--text-muted)]">{app.mode === 'core' ? 'Núcleo' : 'Completo'}</span>}
        <Count on={catalogStale ? null : app.tools.filter(tool => tool.granted).length} total={app.tools.length} />
      </button>
      {(expanded.has(key) || q) && <ul className="m-0 list-none border-t border-[var(--border)] p-1 text-xs">
        {app.tools.filter(tool => match(app.domain,tool.name,tool.description)).map(tool => <li key={tool.name} className="flex items-center gap-2 px-1 py-1" title={tool.description}>
          <span aria-hidden className="text-base leading-none">{toolEmoji(tool.name,{origin:'micelclaw_app',domain:app.domain})}</span>
          <span className="truncate font-mono">{tool.name}</span><span className="ml-auto text-[var(--text-muted)]">{tool.granted ? 'Concedida' : 'Sin concesión por app'}</span>
        </li>)}
      </ul>}
    </div>;
  });

  if (!saved) return <div className="p-3 text-sm">
    {error ? <><p role="alert">{error}</p><button type="button" className={control} onClick={reload}>Volver a leer</button></>
      : <p role="status">Leyendo selección y catálogo…</p>}
  </div>;
  const {catalog,policy} = saved;
  const assigned = catalog.app_groups.filter(app => !!app.mode);
  const unassigned = catalog.app_groups.filter(app => !app.mode && (match(app.domain) || app.tools.some(tool => match(tool.name,tool.description))));
  return <section className="space-y-3 px-3 pb-3" aria-label="Tools del agente" aria-busy={busy || loading}>
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor="agent-base-tool-profile" className="text-xs font-medium">Tool Access Profile</label>
      <select id="agent-base-tool-profile" className={control} value={currentSelect} disabled={busy || loading || needsLegacyCatalog} onChange={event => choose(event.target.value)}>
        <option value="inherit">Inherit · {caption(policy.global.profile ?? catalog.effective.profile)} global</option>
        {TOOL_PRESETS.map(value => <option key={value} value={value}>{caption(value)}</option>)}
        <option value="custom">Custom</option>
        {templates?.map(row => <option key={row.id} value={`template:${row.id}`}>{row.name}</option>)}
      </select>
      <button type="button" className={`${control} inline-flex items-center gap-1`} onClick={() => void save()}
        disabled={!draft || busy || loading || needsLegacyCatalog || !policy.revision}><Save size={13} />Guardar</button>
      {draft && <button type="button" className={control} disabled={busy} onClick={() => { pending.current = null; setDraft(null); }}>Descartar</button>}
    </div>
    {notice && <p role="status" className="text-xs text-emerald-400">{notice}</p>}
    {error && <p role="alert" className="text-xs text-[var(--danger)]">{error} <button type="button" className={control} onClick={reload} disabled={busy || loading}>Volver a leer</button></p>}
    {needsLegacyCatalog && <p className="text-xs text-[var(--text-muted)]">Hace falta el catálogo de OpenClaw para conservar todas las excepciones de este perfil.</p>}
    {templateError && <p role="status" className="text-xs text-[var(--text-muted)]">Perfiles guardados sin comprobar</p>}
    <div className="flex items-center gap-2">
      <input aria-label="Buscar tools del agente" placeholder="Buscar herramienta…" value={query}
        onChange={event => setQuery(event.target.value)} className={`${control} min-w-0 flex-1`} />
      <button type="button" className={control} onClick={() => { setQuery(''); setExpanded(new Set()); }}>Colapsar todo</button>
    </div>
    {(['openclaw_native','micelclaw_system'] as const).map(origin => <section key={origin} className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="text-sm font-semibold">{origin === 'openclaw_native' ? 'OpenClaw Native Tools' : 'Micelclaw System Tools'}</h3>
        {origin === 'micelclaw_system' && <button type="button" className={`${control} inline-flex items-center gap-1`} onClick={() => void inspectRuntime()}><Stethoscope size={13} />Diagnóstico</button>}
      </div>
      {origin === 'openclaw_native' && catalog.native_catalog_source === 'fallback' &&
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
          <p role="status">{catalogChecking ? 'Consultando el catálogo de OpenClaw…' : 'Catálogo de compatibilidad.'} Los recuentos corresponden a las herramientas mostradas.</p>
          {!catalogChecking && <button type="button" className={control} disabled={busy || loading || catalogStale}
            onClick={() => void refreshCatalog(policy)}>Actualizar catálogo</button>}
        </div>}
      {origin === 'micelclaw_system' && catalog.effective.access_mode === 'restricted' &&
        <p className="text-xs text-[var(--text-muted)]">Alcance Restricted bloquea Intelligence System, incluida la búsqueda.</p>}
      {origin === 'micelclaw_system' && (runtime || runtimeError) && <div role="status" className="text-xs text-[var(--text-muted)]">
        {runtimeError ?? (runtime && `Catálogo System ${runtime.configured_system_catalog_version ?? '?'} · Gateway ${runtime.gateway_system_catalog_version ?? 'desconocido'} · sesión ${runtime.observed_tools?.length ? `${runtime.observed_tools.length} observadas` : 'sin oferta comprobada'}`)}
        {runtime?.plugin?.registration_errors?.map(message => <p key={message}>{message}</p>)}
      </div>}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(155px,1fr))] gap-1.5">
      {catalog.groups.filter(group => group.origin === origin && (match(group.label) || group.tools.some(tool => match(tool.name,tool.description,tool.desc)))).map(group => {
        const open = expanded.has(group.id) || !!q;
        const states = group.tools.map(selected);
        return <div key={group.id} className={`rounded border border-[var(--border)] ${open ? 'col-span-full' : ''}`}>
          <button type="button" aria-expanded={open} onClick={() => toggle(group.id)} className="flex w-full items-center gap-2 px-2 py-1.5 text-xs">
            <ChevronDown aria-hidden size={13} className={`shrink-0 ${open ? '' : '-rotate-90'}`} />
            <span className="min-w-0 truncate" title={group.label}>{group.label}</span>
            <Count on={states.includes(null) ? null : states.filter(Boolean).length} total={states.length} highlightPartial />
          </button>
          {open && <ul className="m-0 list-none border-t border-[var(--border)] p-1 text-xs">
            {group.tools.filter(tool => match(group.label,tool.name,tool.description,tool.desc)).map(tool => {
              const status = groupStates.get(idKey(tool));
              const enabled = selected(tool);
              return <li key={tool.name} className="flex min-w-0 items-center gap-2 px-1 py-1">
                <span aria-hidden className="text-base leading-none">{toolEmoji(tool.name,{origin,domain:tool.group??group.label})}</span>
                <span className="truncate font-mono" title={tool.description ?? tool.desc}>{tool.name}</span>
                <button type="button" aria-label={`Acceso a ${tool.name}`} aria-pressed={enabled ?? false}
                  className={`${control} ml-auto shrink-0 ${enabled ? 'text-emerald-300' : ''}`} onClick={() => edit(tool)}
                  title={status && !status.effective ? status.reason : undefined} disabled={busy || loading || needsLegacyCatalog || enabled === null}>
                  {enabled === null ? 'Desconocido' : enabled ? 'Concedida' : 'Retirada'}
                </button>
              </li>;
            })}
          </ul>}
        </div>;
      })}
      </div>
    </section>)}
    <section className="space-y-1.5">
      <h3 className="text-sm font-semibold">Micelclaw OS · Tools por app</h3>
      {appRows(assigned,'assigned:')}
      <details open={q ? true : undefined}>
        <summary className="cursor-pointer text-xs">Apps no asignadas · {unassigned.length}</summary>
        <div className="mt-1 space-y-1">{appRows(unassigned,'other:')}</div>
      </details>
    </section>
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2 text-xs">
      <span>Conexiones MCP directas · {catalogStale ? 'Desconocido' : catalog.mcp_connection_count}</span>
      <Link className="inline-flex items-center gap-1 text-[var(--amber)]" to={`/settings/mcp-connections?agent=${encodeURIComponent(agentId)}`}>Gestionar <ExternalLink size={12} /></Link>
    </div>
  </section>;
}
