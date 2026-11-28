/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · lib/session-pull-requests.ts and components/chat-pull-request-presenters.css.
 */
import { ArrowUpRight, ChevronRight, EyeOff, GitBranch, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, Link2, ListChecks, MoreHorizontal } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { toast } from 'sonner';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent,
  DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { api } from '@/services/api';
import { useAuthStore } from '@/stores/auth.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { retainChatWorkspaceWatch, type ChatPullRequestSnapshot } from './chat-workspace-observation';

export function useDetailsPullRequests(conversationId: string | null, sessionId: string) {
  const principal = useAuthStore(state => `${state.user?.id ?? ''}:${state.sessionGeneration}`);
  const client = useWebSocketStore(state => state.status === 'connected' ? state.client : null);
  const key = JSON.stringify([principal, conversationId, sessionId]);
  const [observed, setObserved] = useState<{ key: string; snapshot: ChatPullRequestSnapshot }>();
  useEffect(() => {
    if (!conversationId || !client) return;
    const release = retainChatWorkspaceWatch(client, { principal, conversationId, sessionId },
      'pull-requests', snapshot => {
        if (snapshot) setObserved({ key, snapshot });
      });
    return () => {
      release();
      setObserved(previous => previous?.key === key ? undefined : previous);
    };
  }, [client, conversationId, key, principal, sessionId]);

  return client && observed?.key === key ? observed.snapshot : undefined;
}

const stateIcons = { open: GitPullRequest, draft: GitPullRequestDraft, merged: GitMerge, closed: GitPullRequestClosed };
const stateLabels = { open: 'Abierta', draft: 'Borrador', merged: 'Incorporada', closed: 'Cerrada' };
const checkLabels = { failed: 'Con error', running: 'En curso', passed: 'Correcta', skipped: 'Omitida' };
const checkRank = { failed: 0, running: 1, passed: 2, skipped: 3 };
export type PullRequest = ChatPullRequestSnapshot['rows'][number];
type PullRequestTarget = { conversationId: string; sessionId: string };
const hiddenPreference = 'micelclaw.chat.dismissedPullRequests.v1';
const hiddenChanged = new EventTarget();
let hiddenMemory: string | undefined;

function readHiddenPreference() {
  if (hiddenMemory) return hiddenMemory;
  try { return localStorage.getItem(hiddenPreference) ?? '{}'; }
  catch { return '{}'; }
}

function subscribeHiddenPreference(update: () => void) {
  const storageChanged = (event: StorageEvent) => { if (event.key === hiddenPreference || event.key === null) update(); };
  hiddenChanged.addEventListener('change', update);
  window.addEventListener('storage', storageChanged);
  return () => {
    hiddenChanged.removeEventListener('change', update);
    window.removeEventListener('storage', storageChanged);
  };
}

function parseHiddenPreference(raw: string): Record<string, string[]> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).flatMap(([key, ids]) =>
      Array.isArray(ids) ? [[key, ids.filter(id => typeof id === 'string').slice(-100)]] : []));
  } catch { return {}; }
}

export function useVisibleDetailsPullRequests(conversationId: string, sessionId: string, snapshot?: ChatPullRequestSnapshot) {
  const user = useAuthStore(state => state.user?.id);
  const stored = useSyncExternalStore(subscribeHiddenPreference, readHiddenPreference);
  const key = user && JSON.stringify([user, conversationId, sessionId]);
  const hidden = new Set(key ? parseHiddenPreference(stored)[key] : []);
  const identifier = (pr: PullRequest) => `${pr.owner}/${pr.repo}#${pr.number}`.toLowerCase();
  const rows = snapshot?.rows.filter(pr => !hidden.has(identifier(pr))) ?? [];
  const knownHidden = (snapshot?.rows.length ?? 0) - rows.length;
  const count = Math.max(rows.length, (snapshot?.count ?? snapshot?.rows.length ?? 0) - knownHidden);
  const hide = (pr: PullRequest) => {
    if (!key || useAuthStore.getState().user?.id !== user || !rows.includes(pr)) return;
    const preferences = parseHiddenPreference(readHiddenPreference());
    const ids = new Set(preferences[key]);
    delete preferences[key];
    ids.add(identifier(pr));
    preferences[key] = [...ids].slice(-100);
    const next = JSON.stringify(Object.fromEntries(Object.entries(preferences).slice(-20)));
    try { localStorage.setItem(hiddenPreference, next); hiddenMemory = undefined; }
    catch { hiddenMemory = next; }
    hiddenChanged.dispatchEvent(new Event('change'));
  };
  return { snapshot: snapshot && { ...snapshot, rows, count }, hide };
}

type Checks = { owner: string; repo: string; number: number; headSha: string; session_id: string;
  status: 'ready' | 'stale' | 'unavailable'; rateLimited: boolean; retryAfterMs?: number;
  checks: { id: number; name: string; state: keyof typeof checkLabels;
    steps?: { number: number; name: string; status: string; conclusion?: string }[] }[] };

export function PullRequestChecks({ conversationId, sessionId, pr, menu = false }: PullRequestTarget & {
  pr: PullRequest; menu?: boolean;
}) {
  const { owner, repo, number, headSha } = pr;
  const [read, setRead] = useState<Checks>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [retryAllowed, setRetryAllowed] = useState(true);
  const [disclosures, setDisclosures] = useState<Record<number, boolean>>({});
  useEffect(() => {
    const controller = new AbortController();
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    // Wait for the submenu to commit; StrictMode can retire the first mount.
    void Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return api.get<{ data: Checks }>(
        `/conversations/threads/${encodeURIComponent(conversationId)}/pull-request-checks`,
        { session_id: sessionId, owner, repo, number, headSha }, { signal: controller.signal },
      );
    }).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (data.session_id !== sessionId || data.headSha !== headSha || data.number !== number ||
        data.owner.toLowerCase() !== owner.toLowerCase() || data.repo.toLowerCase() !== repo.toLowerCase()) {
        throw new Error('La revisión consultada no coincide.');
      }
      setRead(data);
      const delay = data.retryAfterMs ?? (data.rateLimited ? 60_000 : 0);
      if (delay > 0) {
        setRetryAllowed(false);
        retryTimer = setTimeout(() => setRetryAllowed(true), delay);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => { controller.abort(); clearTimeout(retryTimer); };
  }, [attempt, conversationId, headSha, number, owner, repo, sessionId]);
  const checks = read?.checks.toSorted((a, b) => checkRank[a.state] - checkRank[b.state]) ?? [];
  const firstExpanded = checks.find(check => check.steps?.length && (check.state === 'failed' || check.state === 'running'))?.id;
  const retryable = failed || (read && read.status !== 'ready');
  const action = (children: ReactNode, activate: () => void, options: { disabled?: boolean; expanded?: boolean } = {}) => menu
    ? <DropdownMenuItem aria-expanded={options.expanded} disabled={options.disabled} onSelect={event => {
      event.preventDefault();
      activate();
    }}>{children}</DropdownMenuItem>
    : <button className="chat-details-prs__mobile-action" type="button" aria-expanded={options.expanded}
      disabled={options.disabled} onClick={activate}>{children}</button>;
  return <section className="chat-details-prs__checks" aria-label="Comprobaciones de CI" aria-busy={busy}>
    {busy && <p role="status">Consultando las comprobaciones…</p>}
    {!busy && !retryable && !checks.length && <p role="status">Todavía no hay comprobaciones.</p>}
    {!busy && retryable && <div className="chat-details__output-status" role="status">
      <span>{read?.rateLimited ? 'GitHub ha limitado las consultas.' : 'No se pudieron actualizar las comprobaciones.'}</span>
      {action('Reintentar', () => {
        setRead(undefined); setFailed(false); setBusy(true); setAttempt(value => value + 1);
      }, { disabled: !retryAllowed })}
    </div>}
    {checks.map(check => {
      const summary = <span className="chat-details-prs__check-name"><span>{check.name}</span><span>{checkLabels[check.state]}</span></span>;
      const expanded = disclosures[check.id] ?? check.id === firstExpanded;
      return check.steps?.length ? <div key={check.id}>
        {action(summary, () => {
          setDisclosures(previous => ({ ...previous, [check.id]: !expanded }));
        }, { expanded })}
        {expanded && <ol className="chat-details-prs__steps">{check.steps.map(step => <li key={step.number}><span>{step.name}</span>
          <span>{step.conclusion === 'success' ? 'Correcto' : step.conclusion === 'failure' ? 'Con error'
            : step.conclusion === 'skipped' ? 'Omitido' : step.status === 'in_progress' ? 'En curso' : 'Sin resultado'}</span></li>)}</ol>}
      </div> : <div key={check.id}>{summary}</div>;
    })}
  </section>;
}

function PullRequestActions({ target, pr, hide }: { target: PullRequestTarget; pr: PullRequest; hide: () => void }) {
  const rollup = pr.checks?.state === 'passing' ? 'Correctas' : pr.checks?.state === 'failing' ? 'Con errores' :
    pr.checks?.state === 'pending' ? 'En curso' : 'Sin comprobaciones';
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <button type="button" className="chat-details-prs__actions" aria-label={`Acciones de ${pr.owner}/${pr.repo}#${pr.number}`}>
        <MoreHorizontal size={16} aria-hidden="true" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      {pr.headSha && <DropdownMenuSub>
        <DropdownMenuSubTrigger><ListChecks aria-hidden="true" />Comprobaciones · {rollup}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="chat-details-prs__checks-menu">
          <PullRequestChecks key={pr.headSha} {...target} pr={pr} menu />
        </DropdownMenuSubContent>
      </DropdownMenuSub>}
      <DropdownMenuItem asChild>
        <a href={pr.url} target="_blank" rel="noopener noreferrer"><ArrowUpRight aria-hidden="true" />Abrir en GitHub</a>
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(pr.url)
        .then(() => toast.success('Enlace copiado'), () => toast.error('No se pudo copiar el enlace.'))}>
        <Link2 aria-hidden="true" />Copiar enlace
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={hide}><EyeOff aria-hidden="true" />Ocultar</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}

function PullRequestDiff({ pr }: { pr: PullRequest }) {
  return (pr.additions != null || pr.deletions != null) && <span className="chat-details-prs__diff">
    {pr.additions != null && <span className="chat-details-prs__added">+{pr.additions}</span>}
    {pr.deletions != null && <span className="chat-details-prs__removed">−{pr.deletions}</span>}
  </span>;
}

export function MobilePullRequestRow({ pr, open }: { pr: PullRequest; open: (source: HTMLButtonElement) => void }) {
  const Mark = pr.state ? stateIcons[pr.state] : GitPullRequest;
  return <button type="button" className="chat-details-mobile-root__entry" onClick={event => open(event.currentTarget)}>
    <Mark size={18} className="chat-details-prs__mark" data-state={pr.state} aria-hidden="true" />
    <span className="chat-details-prs__description">
      <strong>{pr.title}</strong>
      <span className="chat-details-prs__reference">{pr.repo} · #{pr.number}<PullRequestDiff pr={pr} /></span>
    </span>
    <ChevronRight className="chat-details-mobile-root__chevron" aria-hidden="true" />
  </button>;
}

export function MobilePullRequestDetail({ pr, openChecks, hide }: { pr: PullRequest;
  openChecks: (source: HTMLButtonElement) => void; hide: () => void }) {
  const Mark = pr.state ? stateIcons[pr.state] : GitPullRequest;
  const changed = pr.changedFiles != null || pr.additions != null || pr.deletions != null;
  return <section className="chat-details-prs__mobile-detail" aria-label="Detalles de la solicitud">
    <div className="chat-details-prs__identity">
      <strong>{pr.owner}/{pr.repo} #{pr.number}</strong>
      {pr.state && <span><Mark size={16} className="chat-details-prs__mark" data-state={pr.state} aria-hidden="true" />{stateLabels[pr.state]}</span>}
    </div>
    {(pr.branch || changed) && <div className="chat-details-mobile-root__group">
      {pr.branch && <p className="chat-details-prs__mobile-action"><GitBranch size={16} aria-hidden="true" />{pr.branch}</p>}
      {changed && <div className="chat-details-prs__mobile-action">
        {pr.changedFiles != null && <span>Archivos cambiados · {pr.changedFiles}</span>}<PullRequestDiff pr={pr} />
      </div>}
    </div>}
    {pr.author && <p>@{pr.author.login}</p>}
    <div className="chat-details-mobile-root__group">
      {pr.headSha && <button type="button" className="chat-details-prs__mobile-action"
        onClick={event => openChecks(event.currentTarget)}><ListChecks size={16} aria-hidden="true" />Comprobaciones<ChevronRight size={14} aria-hidden="true" /></button>}
      <a className="chat-details-prs__mobile-action" href={pr.url} target="_blank" rel="noopener noreferrer">
        <ArrowUpRight size={16} aria-hidden="true" />Abrir en GitHub</a>
      <button type="button" className="chat-details-prs__mobile-action" onClick={() => void navigator.clipboard.writeText(pr.url)
        .then(() => toast.success('Enlace copiado'), () => toast.error('No se pudo copiar el enlace.'))}>
        <Link2 size={16} aria-hidden="true" />Copiar enlace</button>
    </div>
    <button type="button" className="chat-details-prs__mobile-action" onClick={hide}><EyeOff size={16} aria-hidden="true" />Ocultar</button>
  </section>;
}

export function DetailsPullRequests({ snapshot, conversationId, sessionId, hide }: PullRequestTarget & {
  snapshot: ChatPullRequestSnapshot; hide: (pr: PullRequest) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const hideAndFocus = (pr: PullRequest, index: number) => {
    const fallback = list.current?.closest<HTMLElement>('.chat-details-desktop-body')
      ?? list.current?.closest('.chat-mobile-host')?.querySelector<HTMLButtonElement>('.chat-mobile-host__action');
    hide(pr);
    requestAnimationFrame(() => {
      const links = list.current?.querySelectorAll<HTMLAnchorElement>('.chat-details-prs__row');
      const next = links?.[Math.min(index, links.length - 1)] ?? fallback;
      if (next?.isConnected) next.focus({ preventScroll: true });
    });
  };
  return <>
    {snapshot.status !== 'ready' && <p role="status" className="chat-details-prs__status">
      {snapshot.status === 'rate-limited' ? 'GitHub ha limitado las consultas. Se muestran los últimos datos disponibles.'
        : 'No se pudieron actualizar las solicitudes. Se muestran los últimos datos disponibles.'}
    </p>}
    <ul className="chat-details-prs" ref={list}>
      {snapshot.rows.map((pr, index) => {
        const Mark = pr.state ? stateIcons[pr.state] : GitPullRequest;
        return <li key={pr.url} className="chat-details-prs__item">
          <a href={pr.url} target="_blank" rel="noopener noreferrer" className="chat-details-prs__row">
            <Mark size={16} className="chat-details-prs__mark" data-state={pr.state} aria-hidden="true" />
            <span className="chat-details-prs__description">
              <strong>{pr.title}</strong>
              <span>{pr.owner}/{pr.repo}#{pr.number}{pr.state && ` · ${stateLabels[pr.state]}`}</span>
            </span>
            <PullRequestDiff pr={pr} />
          </a>
          <PullRequestActions key={pr.headSha} target={{ conversationId, sessionId }} pr={pr} hide={() => hideAndFocus(pr, index)} />
        </li>;
      })}
    </ul>
  </>;
}
