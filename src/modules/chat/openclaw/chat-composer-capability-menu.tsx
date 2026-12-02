/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-composer-plus-menu-body.tsx and chat-composer-plugins-menu.tsx.
 */
import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, Plug, Puzzle, Search, Settings2, WandSparkles, X } from 'lucide-react';
import { Link } from 'react-router';
import { useAuthStore } from '@/stores/auth.store';
import { nativeManagementHref } from '@/services/native-shell-contract';
import { readSessionMcpCatalog, readSessionSkillCatalog, rediscoverSessionMcpCatalog,
  type SessionMcpCatalog, type SessionMcpChange, type SessionMcpDiscovery, type SessionSkillCatalog,
  type SessionSkillPolicy } from '@/modules/gateway/tabs/personal-session-api';
import type { ObservedSession, SessionTarget } from '@/modules/gateway/lib/personal-sessions';
import './chat-composer-capability-menu.css';

type CatalogRead<T> = { catalog: T; discoveryIssue?: SessionMcpDiscovery['discoveryIssue'] };
type CatalogObservation<T> = { owner: string; key: string; result?: CatalogRead<T>; failed?: true };
type CatalogLoader<T> = (target: SessionTarget, signal: AbortSignal) => Promise<CatalogRead<T>>;
type CatalogState<T> = {
  data?: T;
  loading: boolean;
  failed: boolean;
  discoveryIssue?: SessionMcpDiscovery['discoveryIssue'];
  retry: () => void;
  discover: () => void;
};

const authIdentity = (auth: ReturnType<typeof useAuthStore.getState>) =>
  auth.logoutState === 'idle' && auth.user ? `${auth.user.id}:${auth.sessionGeneration}` : undefined;
const readSkills: CatalogLoader<SessionSkillCatalog> = async (target, signal) =>
  ({ catalog: await readSessionSkillCatalog(target, signal, { includeUnavailable: true }) });
const readMcp: CatalogLoader<SessionMcpCatalog> = async (target, signal) =>
  ({ catalog: await readSessionMcpCatalog(target, signal) });

/** Retained by the composer owner when its popover closes. Only an explicit
 * discovery gesture can run discovery, and the result remains scope-bound. */
function useCapabilityCatalog<T>(target: SessionTarget | undefined, principal: string | undefined, revision: number,
  active: boolean, read: CatalogLoader<T>, discover?: CatalogLoader<T>): CatalogState<T> {
  const session = useAuthStore(authIdentity);
  const owner = target && principal === session && principal ? JSON.stringify([principal, target.key, target.sessionId, target.agentId]) : undefined;
  const key = owner ? JSON.stringify([owner, revision]) : undefined;
  const request = useRef<AbortController>(undefined);
  const [observation, setObservation] = useState<CatalogObservation<T>>();
  const [reading, setReading] = useState<string>();
  const current = owner && observation?.owner === owner ? observation : undefined;

  function load(mode: 'read' | 'discover') {
    const loader = mode === 'discover' ? discover : read;
    if (!target || !active || !owner || !key || !loader || request.current || authIdentity(useAuthStore.getState()) !== principal) return;
    const controller = new AbortController();
    request.current = controller;
    setReading(key);
    const valid = () => request.current === controller && !controller.signal.aborted &&
      authIdentity(useAuthStore.getState()) === principal;
    void loader(target, controller.signal).then(result => {
      if (valid()) setObservation({ owner, key, result });
    }, () => {
      if (valid()) setObservation({ owner, key, failed: true });
    }).finally(() => {
      if (request.current === controller) {
        request.current = undefined;
        setReading(undefined);
      }
    });
  }

  const readOnOpen = useEffectEvent(() => {
    if (current?.key !== key) load('read');
  });
  useEffect(() => {
    if (!active || !key) return;
    let retired = false;
    queueMicrotask(() => { if (!retired) readOnOpen(); });
    return () => {
      retired = true;
      if (request.current) {
        request.current.abort();
        request.current = undefined;
        setReading(undefined);
      }
    };
  }, [active, key]);

  return {
    data: current?.result?.catalog,
    loading: Boolean(active && key && (reading === key || current?.key !== key)),
    failed: !owner || current?.key === key && current?.failed === true,
    discoveryIssue: current?.result?.discoveryIssue,
    retry: () => load('read'),
    discover: () => load('discover'),
  };
}

export function useChatComposerCapabilities(target: SessionTarget | undefined, principal: string | undefined,
  revision: number, activeView: 'skills' | 'connectors' | false) {
  return {
    skills: useCapabilityCatalog(target, principal, revision, activeView === 'skills', readSkills),
    connectors: useCapabilityCatalog(target, principal, revision, activeView === 'connectors', readMcp, rediscoverSessionMcpCatalog),
  };
}

export type ChatCapabilityMenuActions = {
  closeSearch: () => boolean;
  backFromTool: (target: HTMLElement) => boolean;
};

type Props = {
  view: 'skills' | 'connectors';
  catalogs: ReturnType<typeof useChatComposerCapabilities>;
  back: RefObject<HTMLButtonElement | null>;
  actionsRef: Ref<ChatCapabilityMenuActions>;
  conversationId: string;
  busy: boolean;
  writeDisabled: boolean;
  goBack: () => void;
  onNavigate: () => void;
  setSkill: (target: ObservedSession, skill: SessionSkillPolicy, blocked: boolean) => void;
  setMcp: (target: ObservedSession, change: SessionMcpChange) => void;
  toggleServerTools: (target: ObservedSession, server: string, revision: string) => void;
};

const permissionReason = 'Gateway requiere permisos de administración para cambiar esta política.';
const reasons: Record<NonNullable<SessionSkillPolicy['unavailableReason']>, string> = {
  disabled: 'Desactivada en el agente',
  blocked: 'Bloqueada por la política del agente',
  requirements: 'Faltan requisitos',
  'not-offered': 'Gateway no la ofrece en esta sesión',
};
const discoveryNotices: Record<'pending' | 'stale' | 'error', string> = {
  pending: 'Este servidor aún no ha publicado su catálogo.',
  stale: 'El catálogo de este servidor necesita actualizarse.',
  error: 'El servidor no respondió al consultar sus herramientas.',
};
const fold = (text: string) => text.normalize('NFKC').toLocaleLowerCase('es');
const row = 'chat-composer-plus__row chat-composer-capabilities__row';

export function ChatComposerCapabilityMenu({
  view, catalogs, back, actionsRef, conversationId, busy, writeDisabled, goBack, onNavigate, setSkill, setMcp, toggleServerTools,
}: Props) {
  const skills = view === 'skills';
  const title = skills ? 'Apps' : 'Complementos';
  const state = catalogs[view];
  const data = state.data;
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [expanded, setExpanded] = useState<string>();
  const search = useRef<HTMLInputElement>(null);
  const expandedButton = useRef<HTMLButtonElement | null>(null);
  const normalized = fold(query.trim());
  const matches = (value: string) => fold(value).includes(normalized);
  const loadedSkills = skills ? catalogs.skills.data : undefined;
  const loadedMcp = skills ? undefined : catalogs.connectors.data;
  const appRows = loadedSkills?.skills.filter(app => matches(app.name)) ?? [];
  const serverRows = loadedMcp?.servers.filter(server => matches(server.server)) ?? [];
  const archived = data?.target.archived === true;
  const generalBlocked = busy || writeDisabled || archived || state.loading || state.failed || !data;
  const disabledReason = writeDisabled ? permissionReason : archived ? 'La sesión está archivada.' : undefined;
  const closeSearch = () => {
    if (!searching) return false;
    setSearching(false);
    setQuery('');
    back.current?.focus({ preventScroll: true });
    return true;
  };
  useImperativeHandle(actionsRef, () => ({
    closeSearch,
    backFromTool(target) {
      if (!target.closest('[data-mcp-tools]') || !expanded) return false;
      setExpanded(undefined);
      expandedButton.current?.focus({ preventScroll: true });
      return true;
    },
  }));
  useLayoutEffect(() => {
    if (searching) search.current?.focus({ preventScroll: true });
  }, [searching]);

  return <section className="chat-composer-capabilities" aria-label={title}>
    <div className="chat-composer-capabilities__header">
      <button type="button" ref={back} className={row} aria-label="Volver a Añadir" title="Volver a Añadir"
        onClick={() => { if (!closeSearch()) goBack(); }}>
        <ArrowLeft size={17} aria-hidden="true" />{!searching && <span>{title}</span>}
      </button>
      {searching ? <>
        <input ref={search} type="search" aria-label={`Buscar ${title}`} placeholder={`Buscar ${title}`} value={query}
          onChange={event => setQuery(event.currentTarget.value)} />
        {query && <button type="button" className={row} aria-label="Borrar búsqueda" title="Borrar búsqueda"
          onClick={() => { setQuery(''); search.current?.focus({ preventScroll: true }); }}><X size={16} aria-hidden="true" /></button>}
      </> : <button type="button" className={row} aria-label={`Buscar ${title}`} title={`Buscar ${title}`}
        onClick={() => setSearching(true)}><Search size={16} aria-hidden="true" /></button>}
    </div>
    <div className="chat-composer-capabilities__list" aria-busy={state.loading || undefined}>
      {state.loading && !data && <div className="chat-composer-capabilities__skeleton" role="status" aria-label={`Cargando ${title}`}>
        <span /><span /><span />
      </div>}
      {state.failed && !state.loading && <div className="chat-composer-capabilities__notice" role="alert">
        No se pudo consultar {skills ? 'el catálogo de Apps' : 'el catálogo de complementos'}.
        <button type="button" className={row} disabled={busy} onClick={state.retry}>Reintentar</button>
      </div>}
      {state.discoveryIssue && !state.loading && <p className="chat-composer-capabilities__notice" role="status">
        {state.discoveryIssue === 'runtime-unavailable' ? 'El entorno de esta conversación no está disponible para descubrir herramientas.'
          : 'El descubrimiento de herramientas no se pudo confirmar.'}
      </p>}
      {loadedSkills && (appRows.length ? <>
        <CapabilityGroup label="Espacio del agente">{appRows.filter(app => app.available).map(app =>
          <ToggleRow key={app.key} label={app.name} checked={app.override !== false} disabled={generalBlocked}
            reason={disabledReason} icon={<WandSparkles size={17} aria-hidden="true" />}
            change={() => setSkill(loadedSkills.target, app, app.override !== false)} />)}</CapabilityGroup>
        <CapabilityGroup label="No disponibles">{appRows.filter(app => !app.available).map(app =>
          <div key={app.key} className="chat-composer-capabilities__unavailable">
            <span><WandSparkles size={17} aria-hidden="true" />{app.name}</span>
            <small>{app.unavailableReason ? reasons[app.unavailableReason] : 'No disponible en esta sesión'}</small>
            {app.override !== null && <button type="button" className={row} aria-disabled={generalBlocked || undefined}
              aria-label={`Heredar política de ${app.name}`} onClick={() => {
                if (!generalBlocked) setSkill(loadedSkills.target, app, false);
              }}>Heredar política</button>}
          </div>)}</CapabilityGroup>
      </> : <EmptyCatalog query={normalized} kind="Apps" />)}
      {loadedMcp && (serverRows.length ? <>
        <CapabilityGroup label="Servidores">{serverRows.filter(server => server.configured).map(server => renderServer(server))}</CapabilityGroup>
        <CapabilityGroup label="No disponibles">{serverRows.filter(server => !server.configured).map(server => renderServer(server))}</CapabilityGroup>
      </> : <EmptyCatalog query={normalized} kind="complementos" />)}
    </div>
    {disabledReason && <p className="chat-composer-capabilities__notice">{disabledReason}</p>}
    <div className="chat-composer-capabilities__footer">
      {!skills && <Link className={row} to={nativeManagementHref({ kind: 'mcp-settings' })}
        state={{ fromChat: conversationId }} onClick={onNavigate}><Settings2 size={16} aria-hidden="true" /><span>Conexiones MCP</span></Link>}
      <Link className={row} to={nativeManagementHref({ kind: 'micelhub', tab: skills ? 'apps' : 'plugins' })}
        state={{ fromChat: conversationId }} onClick={onNavigate}><Puzzle size={16} aria-hidden="true" /><span>Gestionar en Micelhub</span></Link>
    </div>
  </section>;

  function renderServer(server: SessionMcpCatalog['servers'][number]) {
    if (!loadedMcp) return null;
    const name = server.server;
    const isOpen = expanded === name;
    const target = loadedMcp.target;
    const enabled = server.configured && server.override !== false;
    const toggle = () => setExpanded(current => current === name ? undefined : name);
    const observedTools = server.tools.filter(tool => tool.offered || tool.blocked);
    const allAllowed = observedTools.every(tool => !tool.blocked);
    const revision = server.toolsRevision;
    const canBulk = Boolean(revision && /^[a-f0-9]{64}$/u.test(revision) && observedTools.length);
    const serverBlocked = generalBlocked || (!server.configured && server.override === null);
    return <div className="chat-composer-capabilities__server" key={name}>
      <div className="chat-composer-capabilities__server-row">
        <button type="button" className={row} aria-label={`Herramientas de ${name}`} aria-expanded={isOpen}
          ref={element => { if (isOpen) expandedButton.current = element; }}
          onClick={toggle} onKeyDown={event => {
            if (event.key === 'ArrowRight') { event.preventDefault(); setExpanded(name); }
            if (event.key === 'ArrowLeft' && isOpen) {
              event.preventDefault();
              event.stopPropagation();
              setExpanded(undefined);
            }
          }}>
          <Plug size={17} aria-hidden="true" /><span>{name}{!server.configured && <small>Sin acceso en esta sesión</small>}</span>
          {isOpen ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
        </button>
        <ToggleRow label={name} checked={enabled} disabled={serverBlocked} reason={disabledReason} compact
          change={() => setMcp(target, { kind: 'server', server: name, expected: server.override, blocked: enabled })} />
      </div>
      {isOpen && <div className="chat-composer-capabilities__tools" data-mcp-tools>
        {server.catalogIssue && <div className="chat-composer-capabilities__notice" role="status">
          {discoveryNotices[server.catalogIssue]}
          <button type="button" className={row} disabled={busy || state.loading} onClick={state.discover}>Consultar herramientas</button>
        </div>}
        {server.tools.length > 0 ? <>
          <div className="chat-composer-capabilities__group-title">
            <span>Herramientas</span>
            {canBulk && revision && <button type="button" className={row} aria-disabled={generalBlocked || undefined}
              onClick={() => { if (!generalBlocked) toggleServerTools(target, name, revision); }}>
              {allAllowed ? 'Desactivar todas' : 'Activar todas'}</button>}
          </div>
          {server.tools.map(tool =>
            <ToggleRow key={tool.tool} label={tool.tool} checked={!tool.blocked && tool.offered}
              disabled={generalBlocked || !server.configured || (!tool.offered && !tool.blocked)}
              reason={disabledReason ?? (!tool.offered && !tool.blocked ? 'Gateway no ofrece esta herramienta.' : undefined)}
              change={() => setMcp(target, { kind: 'tool', server: name, tool: tool.tool, expected: tool.blocked, blocked: !tool.blocked })} />)}
        </> : !server.catalogIssue && <p className="chat-composer-capabilities__notice">No hay herramientas disponibles.</p>}
      </div>}
    </div>;
  }
}

function CapabilityGroup({ label, children }: { label: string; children: ReactNode[] }) {
  if (!children.length) return null;
  return <div className="chat-composer-capabilities__group" role="group" aria-label={label}>
    <div className="chat-composer-capabilities__group-title">{label}</div>
    {children}
  </div>;
}

function EmptyCatalog({ query, kind }: { query: string; kind: 'Apps' | 'complementos' }) {
  return <p className="chat-composer-capabilities__notice" role="status">{query ?
    `No hay ${kind} que coincidan con la búsqueda.` : `No hay ${kind} disponibles.`}</p>;
}

function ToggleRow({ label, checked, disabled, change, reason, compact, icon }: {
  label: string; checked: boolean; disabled: boolean; change: () => void; reason?: string; compact?: boolean; icon?: ReactNode;
}) {
  return <button type="button" className={compact ? `${row} chat-composer-capabilities__switch-button` : row}
    role="switch" aria-label={label} aria-checked={checked} aria-disabled={disabled || undefined} title={disabled ? reason : undefined}
    onClick={() => { if (!disabled) change(); }}>
    {icon}{!compact && <span>{label}</span>}
    <i aria-hidden="true" className="chat-composer-plus__switch" data-enabled={checked} />
  </button>;
}
