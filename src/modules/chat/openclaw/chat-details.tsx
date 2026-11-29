/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-details-desktop-body, chat-details-mobile-root, chat-mobile-people
 * and chat-details-processes (desktop/mobile).
 */
import { Activity, CalendarClock, ChevronRight, FileText, Folder, Folders, GitPullRequest, History, ListChecks, Share2, Square, Terminal, Users } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ApiError, api } from '@/services/api';
import { readNativeChatConfiguration, type NativeChatConfiguration } from '@/services/openclaw-react-chat.service';
import { listChatArtifacts, listChatFiles, type ChatArtifactReference, type ChatFileEntry, type ChatSessionArtifacts } from '@/services/openclaw-chat-files.service';
import { useAuthStore } from '@/stores/auth.store';
import { useChatBoardPresence } from '@/hooks/use-canvas-events';
import type { SessionPanelSlot } from './chat-side-panel-host';
import { useChatWorkspaceStore, type WorkspaceResource } from '@/stores/chat-workspace.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { ChatVersionsBody, type ChatVersions } from './chat-session-versions';
import { ChatProgressControls, ChatProgressDetails, progressSummary, type ChatProgressModel } from './chat-session-progress';
import { DetailsAutomationList, useDetailsAutomations } from './chat-details-automations';
import { DetailsPullRequests, MobilePullRequestDetail, MobilePullRequestRow, PullRequestChecks, useDetailsPullRequests,
  useVisibleDetailsPullRequests, type PullRequest } from './chat-details-pull-requests';
import { DetailsPublication } from './chat-details-publication';
import { chatHumanIdentity, ChatSpeakerAvatar } from './chat-speaker-avatar';
import type { ChatSendScope } from './chat-send-contract';
import { useDetailsProcessInventory } from './chat-sidebar-session-views';
import { requestChatProcessStop, useProcessStopSnapshot } from './chat-process-stop';
import './chat-details.css';

type DetailsProps = {
  conversationId: string;
  sessionKey: string;
  sessionId: string;
  presented: boolean;
  title: string;
  related?: (onMembersChanged: () => void) => ReactNode;
  progress?: ChatProgressModel;
  progressRunning?: boolean;
  hasChildRuns?: boolean;
  versions?: ChatVersions;
  outputLeaf?: string | null;
  opened?: boolean;
  onPresentationChange?: (open: boolean) => void;
  processScope?: ChatSendScope;
  processReadOnly?: boolean;
  processReturn?: string;
  openProcesses?: (instanceId?: string) => void;
  openPanel?: (panel: SessionPanelSlot, file?: ChatFileEntry) => void;
  openArtifact?: (artifact: ChatArtifactReference) => void;
  openWorkspaceCatalog?: () => void;
  openResource?: (resource: WorkspaceResource) => void;
};

type DetailRead = { config?: NativeChatConfiguration; error?: 'denied' | 'failed'; version: number };
export const detailsMobileTitles = {
  people: 'Personas', sharing: 'Opciones para compartir', progress: 'Progreso de la tarea',
  automations: 'Automatizaciones', outputs: 'Resultados', versions: 'Versiones',
  pullRequests: 'Solicitudes de incorporación de cambios',
  pullRequest: 'Solicitud de incorporación de cambios',
  pullRequestChecks: 'Comprobaciones',
  publication: 'Publicación en GitHub',
} as const;
export type ChatDetailsMobilePage = keyof typeof detailsMobileTitles;
type DetailsMobileRoute = {
  pages: ChatDetailsMobilePage[];
  open: (page: ChatDetailsMobilePage, source: HTMLButtonElement, title?: string) => void;
  back: () => void;
};

function ChatDetailsDesktopBody({ children }: { children: ReactNode }) {
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const measure = () => {
    const element = scroll.current;
    if (!element) return;
    element.toggleAttribute('data-fade-top', element.scrollTop > 1);
    element.toggleAttribute('data-fade-bottom', element.scrollHeight - element.clientHeight - element.scrollTop > 1);
  };
  useEffect(() => {
    const observer = new ResizeObserver(measure);
    if (scroll.current) observer.observe(scroll.current);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={scroll} className="chat-details-desktop-body" onScroll={measure} tabIndex={0} aria-label="Datos de la sesión">
    <div ref={content} className="chat-details-desktop-body__content">{children}</div>
  </div>;
}

function DetailsSection({ label, aside, children, expanded }: { label: string; aside?: ReactNode; children: ReactNode; expanded?: boolean }) {
  return <details className="chat-details__section" open={expanded}>
    <summary><span>{label}</span><ChevronRight size={13} aria-hidden="true" />{aside}</summary>
    <div className="chat-details__section-body">{children}</div>
  </details>;
}

function DetailsProcesses({ scope, mobile, readOnly, returnInstance, onOpen }: {
  scope: ChatSendScope; mobile: boolean; readOnly?: boolean; returnInstance?: string; onOpen: (instanceId?: string) => void;
}) {
  const { observed, refresh, reading, connected } = useDetailsProcessInventory({ scope, presented: true });
  const { pending } = useProcessStopSnapshot(scope);
  const inFlight = [...pending.values()].includes('requesting');
  const running = observed?.data?.processes.filter(row => row.status === 'running') ?? [];
  const shown = running.slice(0, mobile ? 2 : 3);
  const returnRow = useRef<HTMLButtonElement>(null);
  const openAll = useRef<HTMLButtonElement>(null);
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!returnInstance || restored.current) return;
    const target = returnRow.current ?? openAll.current;
    if (!target) return;
    restored.current = true;
    target.focus({ preventScroll: false });
  });
  const content = <>
    {observed?.failure && connected && <p role="alert">{observed.failure === 'denied' ? 'La sesión ya no permite consultar estos procesos.'
      : 'No se pudieron consultar los procesos de esta sesión.'}
      {observed.failure === 'unavailable' && <button className="btn" type="button" disabled={reading} onClick={refresh}>Reintentar</button>}
    </p>}
    {shown.length > 0 && <>
      <div role="list" aria-label="Procesos">
        {shown.map(row => {
          const outcome = pending.get(row.instance_id);
          return <div role="listitem" key={row.instance_id} className="chat-details-processes__row">
            <button ref={row.instance_id === returnInstance ? returnRow : undefined} type="button"
              className={mobile ? 'chat-details-mobile-root__entry' : 'chat-details-processes__open'}
              onClick={() => onOpen(row.instance_id)}>
              <span className="chat-details-processes__icon" aria-hidden="true"><Terminal size={15} /></span>
              <span className="chat-details-processes__name" title={row.name}>{row.name}</span>
              {mobile && <ChevronRight className="chat-details-mobile-root__chevron" aria-hidden="true" />}
            </button>
            {!readOnly && row.can_stop && <button type="button" className="btn btn--ghost chat-details-processes__stop"
              aria-label={`Detener ${row.name}`} title="Detener proceso" disabled={inFlight || Boolean(outcome)}
              onClick={() => void requestChatProcessStop(scope, row)}><Square size={14} aria-hidden="true" /></button>}
            {outcome && <small className="chat-details-processes__status" role="status">
              {outcome === 'requesting' ? 'Solicitando detención…' : outcome === 'requested' ? 'Detención solicitada'
                : outcome === 'denied' ? 'Detención denegada' : 'Detención sin confirmar'}
            </small>}
          </div>;
        })}
      </div>
      <button ref={openAll} type="button" className="btn chat-details-processes__view-all" onClick={() => onOpen()}>
        {running.length > shown.length ? `Ver ${running.length - shown.length} más` : 'Ver todos los procesos'}
      </button>
    </>}
  </>;
  if (!shown.length && (!connected || !observed?.failure)) return null;
  return mobile ? <DetailsMobileGroup label="Procesos">{content}</DetailsMobileGroup>
    : <DetailsSection label="Procesos" expanded>{content}</DetailsSection>;
}

export function ChatDetailsContents({ conversationId, sessionKey, sessionId, presented, related, progress, progressRunning = false,
  hasChildRuns, openPanel, openArtifact, openWorkspaceCatalog, outputLeaf, openResource, mobile, versions,
  processScope, processReadOnly, processReturn, openProcesses }:
  DetailsProps & { mobile?: DetailsMobileRoute }) {
  const [read, setRead] = useState<DetailRead>();
  const [version, setVersion] = useState(0);
  const [peopleVersion, setPeopleVersion] = useState(0);
  const [pullRequestUrl, setPullRequestUrl] = useState<string>();
  const workspace = useChatWorkspaceStore(state => state.byConversation[conversationId]);
  useEffect(() => {
    if (!presented || workspace?.revoked) return;
    const abort = new AbortController();
    void readNativeChatConfiguration(conversationId, { session_key: sessionKey, session_id: sessionId }, abort.signal)
      .then(config => { if (!abort.signal.aborted) setRead({ version, config }); })
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setRead({ version, error: error instanceof ApiError && [403, 404].includes(error.status ?? 0) ? 'denied' : 'failed' });
      });
    return () => abort.abort();
  }, [conversationId, presented, sessionKey, sessionId, version, workspace?.revoked]);
  const current = read?.version === version ? read : undefined;
  const config = !workspace?.revoked ? current?.config : undefined;
  const people = useDetailsPeople(config ? conversationId : null, presented, peopleVersion);
  const automations = useDetailsAutomations(config ? conversationId : null, presented, sessionId);
  const publication = useDetailsPullRequests(presented && !workspace?.revoked ? conversationId : null, sessionId);
  const { snapshot: pullRequests, hide: hidePullRequest } = useVisibleDetailsPullRequests(conversationId, sessionId, publication);
  const artifactRead = useDetailsArtifacts(config && openArtifact ? conversationId : null, presented, sessionId, outputLeaf);
  useChatBoardPresence(config && openResource && presented ? conversationId : null);
  const viewing = useDetailsPresence(mobile && presented && config ? conversationId : null);
  const modelName = [config?.modelProvider, config?.model].filter(Boolean).join('/');
  const numbers = new Intl.NumberFormat('es-ES');
  const results = config && openResource
    ? Object.values(workspace?.resources ?? {}).filter(resource => resource.sourceConversationId === conversationId) : [];
  const generated = artifactRead.current?.list?.artifacts ?? [];
  const showResults = results.length > 0 || generated.length > 0 || Boolean(artifactRead.current?.failed);
  const observedCount = artifactRead.current?.list && `${results.length + generated.length}${artifactRead.current.list.truncated ? '+' : ''}`;
  const previewLimit = results.some(resource => resource.kind === 'board') ? 3 : 4;
  const progressTeaser = progress?.card ? progressSummary(progress.card) : undefined;
  const showProgress = Boolean(config && (progressTeaser || progress?.error));
  const loading = <>
    {!current && !workspace?.revoked && <p role="status">Cargando detalles de la sesión…</p>}
    {(workspace?.revoked || current?.error === 'denied') && <p role="alert">No tienes acceso a estos detalles.</p>}
    {current?.error === 'failed' && <p role="alert">No se pudieron consultar los detalles. <button type="button"
      className="btn" onClick={() => setVersion(value => value + 1)}>Volver a intentar</button></p>}
  </>;
  const outputs = showResults ? <div className="chat-details__outputs">
    {results.length > 0 && <section aria-label="Recursos de la sesión">
      {mobile && <h3>Paneles</h3>}
      <ul className="chat-details__results">{results.map(resource => <li key={resource.id}>
        <button type="button" className="btn" onClick={() => openResource?.(resource)}>
          <FileText size={16} aria-hidden="true" />{resource.title}</button></li>)}</ul>
    </section>}
    {artifactRead.current?.failed && <div role="status" className="chat-details__output-status"><span>No se pudieron consultar los archivos generados.</span>
      <button type="button" className="btn" disabled={artifactRead.loading} onClick={artifactRead.retry}>Reintentar</button></div>}
    {generated.length > 0 && <section aria-label="Archivos generados">
      {mobile && <h3>Archivos</h3>}
      <ul className="chat-details__results">{(mobile ? generated : generated.slice(0, previewLimit)).map(artifact => <li key={artifact.id}>
        <button type="button" className="btn" onClick={() => openArtifact?.(artifact)}>
          <FileText size={16} aria-hidden="true" />{artifact.name}</button></li>)}</ul>
    </section>}
    {!mobile && generated.length > previewLimit && openWorkspaceCatalog && <button type="button" className="btn chat-details__output-all" onClick={openWorkspaceCatalog}>
      <Folders size={16} aria-hidden="true" /> Ver todos los archivos</button>}
  </div> : <p role="status">No hay resultados disponibles en esta sesión.</p>;
  const progressContent = progress && <ChatProgressDetails model={progress} running={progressRunning} />;
  const automationContent = <DetailsAutomationList conversationId={conversationId} inventory={automations} />;
  const publicationContent = config && pullRequests && pullRequests.rows.length > 0
    ? <DetailsPullRequests snapshot={pullRequests} conversationId={conversationId} sessionId={sessionId} hide={hidePullRequest} /> : null;
  const ownerMark = people?.owner && <DetailPersonAvatar person={people.owner} />;
  const processes = presented && !mobile?.pages.length && config && processScope && openProcesses &&
    <DetailsProcesses scope={processScope} mobile={Boolean(mobile)} readOnly={processReadOnly}
      returnInstance={processReturn} onOpen={openProcesses} />;
  if (mobile) {
    const sharingEntry = related && people && !people.failed && <DetailsMobileEntry icon={<Share2 />} label="Opciones para compartir"
      metadata={people.members?.length ? 'Compartido' : undefined} action={source => mobile.open('sharing', source)} />;
    const peoplePage = <DetailsMobilePeople result={people} sharing={sharingEntry} viewing={viewing} />;
    const pullRequestRows = pullRequests?.rows ?? [];
    const selected = pullRequestRows.find(pr => pr.url === pullRequestUrl);
    const requestRow = (pr: PullRequest) => <MobilePullRequestRow key={pr.url} pr={pr} open={source => {
      setPullRequestUrl(pr.url);
      mobile.open('pullRequest', source, pr.title);
    }} />;
    const requestsUnavailable = <p role="status">Ya no hay solicitudes disponibles para esta sesión.</p>;
    const requestStatus = pullRequests?.status !== 'ready' && pullRequestRows.length > 0
      ? <p role="status" className="chat-details-prs__status">{pullRequests?.status === 'rate-limited'
        ? 'GitHub ha limitado las consultas. Se muestran los últimos datos disponibles.'
        : 'No se pudieron actualizar las solicitudes. Se muestran los últimos datos disponibles.'}</p> : null;
    const pages: Record<ChatDetailsMobilePage, ReactNode> = {
      people: peoplePage,
      sharing: related?.(() => setPeopleVersion(value => value + 1)),
      progress: progressContent,
      automations: automationContent,
      versions: versions && <ChatVersionsBody model={versions} />,
      pullRequests: pullRequestRows.length ? <>{requestStatus}
        <div className="chat-details-mobile-root__group">{pullRequestRows.map(requestRow)}</div></> : requestsUnavailable,
      pullRequest: selected ? <>{requestStatus}<MobilePullRequestDetail pr={selected}
        openChecks={source => mobile.open('pullRequestChecks', source)}
        hide={() => { hidePullRequest(selected); mobile.back(); }} /></> : requestsUnavailable,
      pullRequestChecks: selected?.headSha
        ? <PullRequestChecks key={selected.headSha} pr={selected} conversationId={conversationId} sessionId={sessionId} />
        : requestsUnavailable,
      publication: config?.publicationReviewAvailable && <DetailsPublication conversationId={conversationId} sessionId={sessionId} />,
      outputs,
    };
    return <>
      <div className="chat-details-mobile-root" hidden={mobile.pages.length > 0} inert={mobile.pages.length > 0}>
        {loading}
        {config && <>
          <DetailsMobileGroup label="Personas" heading={false}>
            <DetailsMobileEntry icon={<Users />} label="Personas" metadata={ownerMark} action={source => mobile.open('people', source)} />
            {sharingEntry}
          </DetailsMobileGroup>
          {showProgress && <DetailsMobileGroup label="Progreso">
            <DetailsMobileEntry icon={<Activity />} label={progressTeaser?.label ?? 'Consultar progreso'} metadata={progressTeaser?.position}
              action={source => mobile.open('progress', source)} />
          </DetailsMobileGroup>}
          {hasChildRuns && openPanel && <DetailsMobileGroup label="Subagentes">
            <DetailsMobileEntry icon={<Users />} label="Subagentes" action={() => openPanel('subagents')} />
          </DetailsMobileGroup>}
          {processes}
          {openPanel && <DetailsMobileGroup label="Entorno">
            <DetailsMobileEntry icon={<Folder />} label="Espacio de trabajo" action={() => openPanel('workspace')} />
          </DetailsMobileGroup>}
          {(pullRequestRows.length > 0 || config.publicationReviewAvailable) && <DetailsMobileGroup label={detailsMobileTitles.pullRequests}>
            {pullRequestRows.slice(0, pullRequestRows.length > 3 ? 2 : 3).map(requestRow)}
            {pullRequestRows.length > 3 && <DetailsMobileEntry icon={<GitPullRequest />} label="Ver todas las solicitudes"
              metadata={pullRequests?.count ?? pullRequestRows.length} action={source => mobile.open('pullRequests', source)} />}
            {requestStatus}
            {config.publicationReviewAvailable && <DetailsMobileEntry icon={<GitPullRequest />}
              label="Revisa la publicación de la solicitud de incorporación de cambios en GitHub"
              action={source => mobile.open('publication', source)} />}
          </DetailsMobileGroup>}
          {automations.visible && <DetailsMobileGroup label="Automatizaciones">
            <DetailsMobileEntry icon={<CalendarClock />} label="Automatizaciones" metadata={automations.total}
              action={source => mobile.open('automations', source)} />
          </DetailsMobileGroup>}
          {showResults && <DetailsMobileGroup label="Archivos generados">
            <DetailsMobileEntry icon={<FileText />} label="Resultados" metadata={observedCount} action={source => mobile.open('outputs', source)} />
          </DetailsMobileGroup>}
          {versions && (versions.branches.length > 0 || versions.error) && <DetailsMobileGroup label="Sesión">
            <DetailsMobileEntry icon={<History />} label="Versiones" metadata={versions.branches.length || undefined}
              action={source => mobile.open('versions', source)} />
          </DetailsMobileGroup>}
        </>}
      </div>
      {mobile.pages.map((page, index) => <section key={page} className="chat-details-mobile-page" aria-label={detailsMobileTitles[page]}
        hidden={index !== mobile.pages.length - 1} inert={index !== mobile.pages.length - 1}>
        {config ? pages[page] : loading}
      </section>)}
    </>;
  }
  return <ChatDetailsDesktopBody>
    {loading}
    {config && <DetailsSection label="Personas" aside={ownerMark}><DetailsPeopleList result={people} /></DetailsSection>}
    {config && <DetailsSection label="Entorno"><section aria-label="Entorno">
      <dl className="chat-details__facts">
        <dt>Modelo</dt><dd>{modelName || 'Sin dato'}</dd>
        {config.modelOverrideSource === 'user' && <><dt>Origen del modelo</dt><dd>Elegido en esta sesión</dd></>}
        {config.activeModel && <><dt>Modelo en ejecución</dt><dd>{[config.activeModelProvider,config.activeModel].filter(Boolean).join('/')}</dd></>}
        {config.thinkingLevel && <><dt>Razonamiento</dt><dd>{config.thinkingLevel}</dd></>}
        {config.hasActiveRun !== undefined && <><dt>Actividad</dt><dd>{config.hasActiveRun ? 'Respuesta en curso' : 'Sin ejecución activa'}</dd></>}
        <dt>Runtime</dt><dd>{config.agentRuntime?.label ?? config.agentRuntime?.id ?? 'Sin dato de Gateway'}</dd>
        <dt>Permisos de sesión</dt><dd>{config.permissionMode === 'read-only' ? 'Solo lectura' : config.permissionMode === 'guarded'
          ? 'Con aprobación' : config.permissionMode === 'workspace' ? 'Espacio de trabajo'
            : config.permissionMode === 'full' ? 'Acceso total' : 'Heredados de la política'}</dd>
        {(config.contextWindow || config.contextWindowDefault) && <><dt>Ventana de contexto</dt><dd>{config.contextWindow || config.contextWindowDefault}</dd></>}
        {config.inputTokens != null && <><dt>Tokens de entrada</dt><dd>{numbers.format(config.inputTokens)}</dd></>}
        {config.outputTokens != null && <><dt>Tokens de salida</dt><dd>{numbers.format(config.outputTokens)}</dd></>}
      </dl>
      {openPanel && <>
        <div className="chat-details__actions">
          <button type="button" className="btn" onClick={() => openPanel('workspace')}>Archivos</button>
          <button type="button" className="btn" onClick={() => openPanel('detail')}>Revisar cambios</button>
        </div>
        <DetailsFiles conversationId={conversationId} sessionId={sessionId} openFile={file => openPanel('workspace', file)} />
      </>}
    </section></DetailsSection>}
    {showResults && <DetailsSection label={observedCount ? `Resultados · ${observedCount}` : 'Resultados'}>{outputs}</DetailsSection>}
    {showProgress && progress && <section className="chat-details__progress" aria-label="Progreso de la tarea">
      <details key={String(progress.collapsed)} open={!progress.collapsed}>
        <summary><span>Progreso de la tarea</span><ChevronRight size={13} aria-hidden="true" /></summary>
        {progressContent}
      </details>
      <ChatProgressControls model={progress} running={progressRunning} desktop />
    </section>}
    {config && hasChildRuns && openPanel && <DetailsSection label="Subagentes">
      <button type="button" className="btn" onClick={() => openPanel('subagents')}>Abrir subagentes</button>
    </DetailsSection>}
    {processes}
    {publicationContent && <DetailsSection label={detailsMobileTitles.pullRequests} expanded>{publicationContent}</DetailsSection>}
    {automations.visible && <DetailsSection label={`Automatizaciones${automations.total === undefined ? '' : ` · ${automations.total}`}`}>
      {automationContent}
    </DetailsSection>}
  </ChatDetailsDesktopBody>;
}

function DetailsMobileGroup({ label, children, heading = true }: { label: string; children: ReactNode; heading?: boolean }) {
  return <section aria-label={label}>
    {heading && <h3 className="chat-details-mobile-root__heading">{label}</h3>}
    <div className="chat-details-mobile-root__group">{children}</div>
  </section>;
}

function DetailsMobileEntry({ label, icon, metadata, action }: {
  label: string; icon: ReactNode; metadata?: ReactNode; action: (source: HTMLButtonElement) => void;
}) {
  return <button type="button" className="chat-details-mobile-root__entry" onClick={event => action(event.currentTarget)}>
    <span className="chat-details-mobile-root__leading" aria-hidden="true">{icon}</span>
    <span className="chat-details-mobile-root__copy">{label}</span>
    {metadata != null && <span className="chat-details-mobile-root__metadata">{metadata}</span>}
    <ChevronRight className="chat-details-mobile-root__chevron" aria-hidden="true" />
  </button>;
}

function useDetailsArtifacts(conversationId: string | null, presented: boolean, sessionId: string, leaf?: string | null) {
  const principal = useAuthStore(state => `${state.user?.id ?? ''}:${state.sessionGeneration}`);
  const client = useWebSocketStore(state => state.client);
  const online = useWebSocketStore(state => state.status === 'connected');
  const key = JSON.stringify([principal, conversationId, sessionId]);
  const [generation, setGeneration] = useState(0);
  const [read, setRead] = useState<{ key: string; list?: ChatSessionArtifacts; failed?: true; generation: number }>();
  useEffect(() => {
    if (!presented || !conversationId || !online) return;
    const request = new AbortController();
    void listChatArtifacts({ conversationId, sessionId }, request.signal, 'assistant').then(list => {
      if (!request.signal.aborted) setRead({ key, list, generation });
    }, () => {
      if (!request.signal.aborted) setRead({ key, failed: true, generation });
    });
    return () => request.abort();
  }, [client, conversationId, generation, key, leaf, online, presented, sessionId]);
  const current = read?.key === key ? read : undefined;
  return { current, loading: online && presented && current?.generation !== generation,
    retry: () => setGeneration(previous => previous + 1) };
}

type DetailPerson = { user_id: string; display_name: string; role?: 'viewer' | 'participant'; avatar_url?: string | null };
type DetailPeopleResult = { owner?: DetailPerson; members?: DetailPerson[]; failed?: true };

function DetailPersonAvatar({ person }: { person: DetailPerson }) {
  return <span className="chat-details-people__avatar" aria-hidden="true">
    <ChatSpeakerAvatar role="user" speaker={{ kind: 'human', person: chatHumanIdentity(person) }} size={28} />
  </span>;
}

function useDetailsPresence(conversationId: string | null) {
  const client = useWebSocketStore(state => conversationId ? state.client : null);
  const connected = useWebSocketStore(state => Boolean(conversationId && state.status === 'connected'));
  const [read, setRead] = useState<{ conversationId: string; client: typeof client; userIds: string[] }>();
  useEffect(() => {
    if (!client || !connected || !conversationId) return;
    const unsubscribe = client.on('chat.presence.changed', event => {
      if (event.data.conversation_id !== conversationId || !Array.isArray(event.data.user_ids)) return;
      setRead({ conversationId, client, userIds: event.data.user_ids.filter((id): id is string => typeof id === 'string') });
    });
    const join = () => client.send('chat.presence.join', { conversation_id: conversationId });
    join();
    const heartbeat = window.setInterval(join, 20_000);
    return () => {
      unsubscribe();
      window.clearInterval(heartbeat);
      client.send('chat.presence.leave', { conversation_id: conversationId });
    };
  }, [client, connected, conversationId]);
  return connected && read?.conversationId === conversationId && read.client === client ? read.userIds : [];
}

function useDetailsPeople(conversationId: string | null, presented: boolean, version: number) {
  const principal = useAuthStore(state => state.user && `${state.user.id}:${state.sessionGeneration}`);
  const [read, setRead] = useState<{ principal: string; conversationId: string; result: DetailPeopleResult }>();
  useEffect(() => {
    if (!presented || !conversationId || !principal) return;
    const read = new AbortController();
    const publish = (result: DetailPeopleResult) => {
      const auth = useAuthStore.getState();
      if (!read.signal.aborted && auth.logoutState === 'idle' && `${auth.user?.id}:${auth.sessionGeneration}` === principal) {
        setRead({ conversationId, principal, result });
      }
    };
    void api.get<{ data: { conversation_id: string; owner?: DetailPerson; members: DetailPerson[] } }>(
      `/conversations/${encodeURIComponent(conversationId)}/collaboration`, undefined, { signal: read.signal },
    ).then(({ data }) => {
      publish(data.conversation_id === conversationId && Array.isArray(data.members)
        ? { owner: data.owner, members: data.members } : { failed: true });
    }, () => publish({ failed: true }));
    return () => read.abort();
  }, [conversationId, presented, principal, version]);
  return read?.conversationId === conversationId && read.principal === principal ? read.result : undefined;
}

function DetailsPeopleList({ result }: { result?: DetailPeopleResult }) {
  const roster = result ? new Map(result.members?.map(row => [row.user_id, row])) : undefined;
  if (result?.owner) roster?.set(result.owner.user_id, result.owner);
  return <section aria-label="Personas">
    {!result ? <p role="status">Consultando participantes…</p> : result.failed ? <p>No se pudieron consultar los participantes.</p>
      : roster?.size ? <ul className="chat-details-people">{[...roster.values()].map(person => <li className="chat-details-people__row" key={person.user_id}>
        <DetailPersonAvatar person={person} />
        <span className="chat-details-people__name">{person.display_name}</span>
        <span className="chat-details-people__role">{person.user_id === result.owner?.user_id ? 'Propietario'
          : person.role === 'viewer' ? 'Solo lectura' : 'Participante'}</span>
      </li>)}</ul> : <p>Gateway no ofrece participantes para mostrar.</p>}
  </section>;
}

function DetailsMobilePeople({ result, sharing, viewing }: { result?: DetailPeopleResult; sharing: ReactNode; viewing: string[] }) {
  if (!result) return <p role="status">Consultando participantes…</p>;
  if (result.failed) return <p role="alert">No se pudieron consultar los participantes.</p>;
  const members = result.members?.filter(person => person.user_id !== result.owner?.user_id) ?? [];
  const viewers = [...(result.owner ? [result.owner] : []), ...members].filter(person => viewing.includes(person.user_id));
  return <div className="chat-mobile-people">
    {viewers.length > 0 && <section aria-label="Viendo ahora">
      <h3>Viendo ahora</h3>
      <ul className="chat-details-mobile-root__group chat-mobile-people__viewers">
        {viewers.map(person => <li key={person.user_id}>
          <DetailPersonAvatar person={person} />
          <span>{person.display_name}</span>
        </li>)}
      </ul>
    </section>}
    {sharing && <div className="chat-details-mobile-root__group">{sharing}</div>}
    {result.owner && <DetailsMobilePeopleSection label="Propietario" people={[result.owner]} />}
    {members.length > 0 && <DetailsMobilePeopleSection label="Participantes" people={members} showCount />}
    {!result.owner && !members.length && <p>Gateway no ofrece participantes para mostrar.</p>}
  </div>;
}

function DetailsMobilePeopleSection({ label, people, showCount }: { label: string; people: DetailPerson[]; showCount?: boolean }) {
  return <section aria-label={label}>
    <h3>{label} {showCount && <span>{people.length}</span>}</h3>
    <ul className="chat-details-mobile-root__group">
      {people.map(person => <li className="chat-mobile-people__row" key={person.user_id}>
        <DetailPersonAvatar person={person} />
        <span className="chat-details-people__name">{person.display_name}</span>
        {person.role && <span className="chat-details-people__role">{person.role === 'viewer' ? 'Solo lectura' : 'Participante'}</span>}
      </li>)}
    </ul>
  </section>;
}

function DetailsFiles({ conversationId, sessionId, openFile }: { conversationId: string; sessionId: string; openFile: (file: ChatFileEntry) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [result, setResult] = useState<{ files?: ChatFileEntry[]; failed?: true }>();
  useEffect(() => {
    if (!expanded) return;
    const read = new AbortController();
    void listChatFiles({ conversationId, sessionId }, '', '', read.signal).then(result => {
      if (!read.signal.aborted) setResult({ files: result.entries.filter(entry => entry.kind === 'file').slice(0, 8) });
    }, () => { if (!read.signal.aborted) setResult({ failed: true }); });
    return () => read.abort();
  }, [conversationId, expanded, sessionId]);
  return <details onToggle={event => { setExpanded(event.currentTarget.open); if (!event.currentTarget.open) setResult(undefined); }}>
    <summary>Archivos del espacio de trabajo</summary>
    {expanded && (!result ? <p role="status">Consultando archivos…</p> : result.failed ? <p>No se pudieron consultar los archivos.</p>
      : result.files?.length ? <ul>{result.files.map(entry => <li key={entry.path}>
        <button type="button" className="btn btn--ghost" onClick={() => openFile(entry)}>{entry.name}</button>
      </li>)}</ul> : <p>Esta sesión no tiene archivos en la raíz.</p>)}
  </details>;
}

export function ChatDetails(props: DetailsProps) {
  const key = JSON.stringify([props.conversationId, props.sessionKey, props.sessionId]);
  return <DetailsForSession key={key} {...props} />;
}

function DetailsForSession(props: DetailsProps) {
  const navigation = useRef(false);
  const changePresentation = (open: boolean) => props.onPresentationChange?.(open);
  const navigate = () => { navigation.current = true; changePresentation(false); };
  const trigger = <button type="button" className="chat-details-toggle" aria-label="Detalles" title="Detalles">
    <ListChecks size={16} aria-hidden="true" />
  </button>;
  const content = <ChatDetailsContents {...props}
    openProcesses={props.openProcesses && (instanceId => { navigate(); props.openProcesses?.(instanceId); })}
    openPanel={props.openPanel && ((panel, file) => { navigate(); props.openPanel?.(panel, file); })}
    openArtifact={props.openArtifact && (artifact => { navigate(); props.openArtifact?.(artifact); })}
    openWorkspaceCatalog={props.openWorkspaceCatalog && (() => { navigate(); props.openWorkspaceCatalog?.(); })}
    openResource={props.openResource && (resource => { navigate(); props.openResource?.(resource); })} />;
  const closeFocus = (event: Event) => {
    if (navigation.current) event.preventDefault();
    navigation.current = false;
  };
  return <Popover open={Boolean(props.opened && props.presented)} onOpenChange={changePresentation}>
    <PopoverTrigger asChild>{trigger}</PopoverTrigger>
    <PopoverContent className="chat-details chat-details--desktop" align="end" side="bottom" sideOffset={14} aria-label="Detalles"
      onCloseAutoFocus={closeFocus} style={{ width: 'min(300px, calc(100vw - 24px))', padding: '6px 16px',
        borderRadius: '16px', background: 'var(--card)' }}>
      {content}
    </PopoverContent>
  </Popover>;
}
