/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · session dashboard contribution. Resource readers retain their existing authorities.
 */
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { useNavigate } from 'react-router';
import { ArrowLeftRight, Bookmark, Check, ChevronDown, LayoutDashboard, Maximize2, MessageSquare, Minimize2 } from 'lucide-react';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useAuthStore } from '@/stores/auth.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { chatDraftKey, readChatDraft, writeChatDraft } from '@/lib/chat-composer-draft';
import { useMcpAppComposer } from '@/hooks/use-mcp-app-composer';
import { mcpAppsService, type McpAppView } from '@/services/mcp-apps.service';
import { openWorkspaceAppFile, WorkspaceResourceView } from '../WorkspaceResourceView';
import { MCPAppPanel } from '../mcp-apps/MCPAppPanel';
import { ChatBoardView } from './chat-board-view';
import { commitChatSessionSettings, readNativeChatConfiguration, type NativeChatConfiguration } from '@/services/openclaw-react-chat.service';
import type { ChatSendScope } from './chat-send-contract';

// Multiple visible panes can point to one conversation. MCP frames own a lease
// and revoke it when they unmount, so only one pane mounts the dashboard.
const dashboardOwners = new Map<string, Set<string>>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const notifyOwners = () => { for (const listener of listeners) listener(); };
const dashboardOwner = (key: string) => dashboardOwners.get(key)?.values().next().value;

type DashboardMode = 'board' | 'resources' | 'apps';
type BoardPresentation = 'split' | 'expanded';
type BoardDefaultAttempt = { id: string; presentation: BoardPresentation };
function readBoardDefaultAttempt(key: string): BoardDefaultAttempt | undefined {
  try {
    const value: Partial<BoardDefaultAttempt> | null = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (typeof value?.id === 'string' && (value.presentation === 'split' || value.presentation === 'expanded')) {
      return { id: value.id, presentation: value.presentation };
    }
  } catch { /* No persisted attempt available. */ }
}
function clearBoardDefaultAttempt(key: string, attempt?: BoardDefaultAttempt) {
  if (!attempt || readBoardDefaultAttempt(key)?.id !== attempt.id) return;
  try { sessionStorage.removeItem(key); } catch { /* A later check can read the attempt again. */ }
}
const observedBoardDefault = (config: NativeChatConfiguration) =>
  config.boardFace === 'dashboard' ? config.boardPresentation ?? 'split' : null;
type Props = {
  scope: ChatSendScope; readOnly?: boolean; presented?: boolean; sendWidgetPrompt: (prompt: string) => boolean;
  request?: { resourceId: string; sequence: number };
  onSwap?: () => void; onExpand?: () => void; promoted?: boolean; expanded?: boolean;
  boardDefault?: 'split' | 'expanded' | null; canSaveBoardDefault?: boolean;
};

export function ChatDashboardPanel({ presented = true, ...props }: Props) {
  const { principal, conversationId } = props.scope;
  const key = `${principal}:${conversationId}`;
  const token = useId();
  const owner = useSyncExternalStore(subscribe, () => dashboardOwner(key));
  useEffect(() => {
    if (!presented) return;
    const candidates = dashboardOwners.get(key) ?? new Set<string>();
    candidates.add(token);
    dashboardOwners.set(key, candidates);
    useChatWorkspaceStore.getState().ensure(conversationId);
    notifyOwners();
    return () => {
      if (dashboardOwner(key) === token) {
        const { user, sessionGeneration } = useAuthStore.getState();
        if (user && `${user.id}:${sessionGeneration}` === principal) useChatWorkspaceStore.getState().suspendApps(conversationId);
      }
      candidates.delete(token);
      if (!candidates.size) dashboardOwners.delete(key);
      notifyOwners();
    };
  }, [conversationId, key, presented, principal, token]);
  if (!presented) return null;
  if (owner !== token) return <p role="status">{owner ? 'El panel de esta conversación está abierto en otra división.' : 'Preparando panel…'}</p>;
  return <DashboardContents key={props.scope.sessionId} {...props} />;
}

function DashboardContents({ scope, readOnly, sendWidgetPrompt, request, onSwap, onExpand, expanded, boardDefault, canSaveBoardDefault }: Props) {
  const { conversationId, principal } = scope;
  const navigate = useNavigate();
  const workspace = useChatWorkspaceStore(state => state.byConversation[conversationId]);
  const connected = useWebSocketStore(state => state.status === 'connected');
  const [savedDefault, setSavedDefault] = useState<BoardPresentation | null>();
  const [saveStatus, setSaveStatus] = useState<{ pending?: boolean; message: string }>();
  const defaultAttemptKey = `micelclaw.chat.board-default-attempt:${JSON.stringify([principal, scope.sessionKey, scope.sessionId])}`;
  const [unconfirmedDefault, setUnconfirmedDefault] = useState(() => readBoardDefaultAttempt(defaultAttemptKey));
  const saveInFlight = useRef(false);
  const [initialMode] = useState<DashboardMode>(() => {
    const current = useChatWorkspaceStore.getState().byConversation[conversationId];
    const resource = current?.activeId ? current.resources[current.activeId] : undefined;
    return resource && resource.sourceConversationId === conversationId && resource.kind !== 'board' && resource.kind !== 'browser' ? 'resources' : 'board';
  });
  const [manualMode, setManualMode] = useState<{ sequence?: number; mode: DashboardMode }>();
  const [error, setError] = useState<string>();
  const corner = useRef<HTMLButtonElement>(null);
  const append = useCallback<Parameters<typeof useMcpAppComposer>[1]>(update => {
    const { user, sessionGeneration } = useAuthStore.getState();
    if (readOnly || !user || `${user.id}:${sessionGeneration}` !== principal ||
      useChatWorkspaceStore.getState().byConversation[conversationId]?.revoked) return;
    const key = chatDraftKey(user.id, conversationId, '');
    const draft = readChatDraft(key);
    writeChatDraft(key, { ...draft, text: typeof update === 'function' ? update(draft.text) : update });
  }, [conversationId, principal, readOnly]);
  useMcpAppComposer(!readOnly && !workspace?.revoked ? conversationId : null, append);
  const resourceMap = workspace?.resources ?? {};
  const hasOpenApp = Object.values(resourceMap).some(resource =>
    (resource.kind === 'app' || resource.kind === 'productivity') && resource.view !== null);
  useEffect(() => {
    const { user, sessionGeneration } = useAuthStore.getState();
    if (readOnly && hasOpenApp && `${user?.id ?? ''}:${sessionGeneration}` === principal) {
      useChatWorkspaceStore.getState().suspendApps(conversationId);
    }
  }, [conversationId, hasOpenApp, principal, readOnly]);
  const resourceIds = new Set([...(workspace?.openIds ?? []), ...Object.keys(resourceMap)]);
  const resources = [...resourceIds].flatMap(id => {
    const resource = resourceMap[id];
    return resource?.sourceConversationId === conversationId && resource.kind !== 'board' && resource.kind !== 'browser' ? [resource] : [];
  });
  const selected = resources.find(resource => resource.id === workspace?.activeId);
  const requested = request ? resourceMap[request.resourceId] : undefined;
  const requestedResource = requested?.sourceConversationId === conversationId ? requested : undefined;
  const requestedMode = request?.resourceId === `board:${conversationId}` || requestedResource?.kind === 'board' ? 'board'
    : requestedResource ? 'resources' : undefined;
  const sequence = request?.sequence;
  const mode = manualMode && manualMode.sequence === sequence ? manualMode.mode
    : requestedMode ?? initialMode;
  const appInReadOnly = readOnly && (mode === 'apps' ||
    mode === 'resources' && (selected?.kind === 'app' || selected?.kind === 'productivity'));
  const setMode = (mode: DashboardMode) => setManualMode({ sequence, mode });
  function openApp(view: McpAppView) {
    const stored = useChatWorkspaceStore.getState().upsert(conversationId, {
      id: `app:${view.view_id}`, kind: 'app', title: view.title, view, sourceConversationId: conversationId,
    }, true);
    if (stored) { setMode('resources'); setError(undefined); }
    else {
      void mcpAppsService.close(conversationId, view).catch(() => undefined);
      setError('No se pudo conservar la vista de la App. Cierra otro recurso o comprueba el acceso.');
    }
  }
  if (workspace?.revoked) return <p role="alert">Ya no tienes acceso a estos recursos.</p>;
  const presentation = expanded ? 'expanded' : 'split';


  async function saveDefault() {
    const stillAuthorized = () => {
      const { user, sessionGeneration } = useAuthStore.getState();
      return `${user?.id ?? ''}:${sessionGeneration}` === principal &&
        !useChatWorkspaceStore.getState().byConversation[conversationId]?.revoked;
    };
    const connectionReady = () => useWebSocketStore.getState().status === 'connected';
    if (!canSaveBoardDefault || readOnly || saveInFlight.current || !stillAuthorized() || !connectionReady()) return;
    let attempt = readBoardDefaultAttempt(defaultAttemptKey) ?? unconfirmedDefault;
    const intended = attempt?.presentation ?? presentation;
    const checking = attempt !== undefined;
    saveInFlight.current = true;
    setSaveStatus({ pending: true, message: checking ? 'Comprobando la vista predeterminada…' : 'Guardando la vista predeterminada…' });
    const read = () => readNativeChatConfiguration(conversationId, {
      session_id: scope.sessionId, session_key: scope.sessionKey,
    }, AbortSignal.timeout(12000));
    const confirmObservedDefault = (value: BoardPresentation | null) => {
      setSavedDefault(value);
      clearBoardDefaultAttempt(defaultAttemptKey, attempt);
      setUnconfirmedDefault(undefined);
      const message = value === intended ? 'El Gateway muestra esta vista como predeterminada.'
        : 'El Gateway muestra una vista predeterminada distinta de la solicitada.';
      setSaveStatus({ message });
      toast.info(message);
    };
    let writing = false;
    try {
      const current = await read();
      if (!stillAuthorized()) return;
      const currentDefault = observedBoardDefault(current);
      if (checking) {
        confirmObservedDefault(currentDefault);
        return;
      }
      if (!connectionReady()) {
        setSaveStatus({ message: 'Se perdió la conexión antes de guardar.' });
        return;
      }
      if (!['owner', 'admin'].includes(current.sharingRole ?? '') || current.archived) {
        setSaveStatus({ message: 'Esta sesión no permite editar la vista predeterminada.' });
        toast.error('Esta sesión no permite editar la vista predeterminada.');
        return;
      }
      if (currentDefault === intended) {
        confirmObservedDefault(currentDefault);
        return;
      }
      attempt = { id: crypto.randomUUID(), presentation: intended };
      try {
        sessionStorage.setItem(defaultAttemptKey, JSON.stringify(attempt));
      } catch {
        setSaveStatus({ message: 'No se pudo registrar el intento. La vista predeterminada no se cambió.' });
        toast.error('No se pudo registrar el intento de guardado.');
        return;
      }
      writing = true;
      await commitChatSessionSettings(current, { boardFace: 'dashboard', boardPresentation: intended }, AbortSignal.timeout(27000));
      if (stillAuthorized()) {
        clearBoardDefaultAttempt(defaultAttemptKey, attempt);
        setSavedDefault(intended);
        setSaveStatus({ message: 'Vista predeterminada guardada.' });
        toast.success('Vista predeterminada guardada.');
      }
    } catch {
      if (!stillAuthorized()) return;
      const observed = writing ? await read().catch(() => undefined) : undefined;
      if (!stillAuthorized()) return;
      if (observed && observedBoardDefault(observed) === intended) {
        confirmObservedDefault(intended);
      } else {
        const uncertain = writing || checking;
        if (uncertain) setUnconfirmedDefault(attempt);
        const message = uncertain ? 'No se pudo confirmar el resultado. Comprueba la vista predeterminada.'
          : 'No se pudo leer la configuración de la sesión antes de guardar.';
        setSaveStatus({ message });
        toast.error(message);
      }
    } finally {
      saveInFlight.current = false;
    }
  }

  function options() {
    const checking = unconfirmedDefault !== undefined;
    const isDefault = !checking && (savedDefault === undefined ? boardDefault : savedDefault) === presentation;
    // e31bbf0 · dashboardDefaultMenuAction requires a connected session.
    const showsDefault = connected && mode === 'board' && (isDefault || (canSaveBoardDefault && !readOnly));
    const defaultLabel = isDefault ? 'Esta vista es la predeterminada'
      : checking ? saveStatus?.pending ? 'Comprobando vista predeterminada…' : 'Comprobar vista predeterminada'
        : saveStatus?.pending ? 'Guardando vista predeterminada…' : 'Usar la vista actual como predeterminada';
    if (!onSwap && !onExpand && !showsDefault) return null;
    return <div role="group" aria-label="Vistas del panel" className="chat-dashboard-panel__controls">
      {saveStatus && <span role="status" className="sr-only">{saveStatus.message}</span>}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button ref={corner} type="button" aria-label="Opciones del panel" title="Opciones del panel"
            className="chat-dashboard-panel__corner">
            <LayoutDashboard size={16} aria-hidden /><ChevronDown size={12} aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="chat-dashboard-panel__menu" align="end" onCloseAutoFocus={event => {
          // Changing the face relocates the trigger. Preserve keyboard return.
          event.preventDefault();
          requestAnimationFrame(() => {
            if (document.activeElement === document.body) corner.current?.focus({ preventScroll: true });
          });
        }}>
          {onSwap && <DropdownMenuItem onSelect={onSwap}><ArrowLeftRight size={15} aria-hidden />
            Intercambiar Chat y Panel
          </DropdownMenuItem>}
          {onExpand && <DropdownMenuItem onSelect={onExpand}>
            {expanded ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
            {expanded ? 'Restaurar división' : 'Expandir Panel'}
          </DropdownMenuItem>}
          {expanded && onExpand && <DropdownMenuItem onSelect={onExpand}>
            <MessageSquare size={15} aria-hidden />Mostrar esta conversación
          </DropdownMenuItem>}
          {showsDefault && <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="chat-dashboard-panel__default-option" data-board-default={isDefault || undefined}
              disabled={saveStatus?.pending || isDefault}
              aria-label={defaultLabel}
              onSelect={() => void saveDefault()}>
              <Bookmark size={15} aria-hidden />
              <span>
                {defaultLabel}
                <small>Se utiliza cuando alguien abre este panel. Las preferencias personales de diseño siguen aplicándose.</small>
              </span>
              {isDefault && <Check size={14} aria-hidden />}
            </DropdownMenuItem>
          </>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>;
  }
  return <div className="chat-dashboard-panel chat-dashboard-panel--native">
    {mode !== 'board' && options()}
    <div className="chat-dashboard-panel__body">
    {error && <p role="alert" className="chat-board-view__error">{error}</p>}
    {appInReadOnly && <p role="status" className="chat-dashboard-panel__resource">Sólo el propietario de la conversación puede abrir esta App.</p>}
    <div hidden={mode !== 'board'} inert={mode !== 'board'}>
      <ChatBoardView scope={scope} readOnly={readOnly} presented={mode === 'board'} sendWidgetPrompt={sendWidgetPrompt}
        controls={mode === 'board' ? options : () => null} />
    </div>
    {mode === 'resources' && <div className="chat-dashboard-panel__resource">
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setMode('board')}>Volver al tablero</button>
      {!resources.length && <p>Esta conversación todavía no tiene recursos visibles.</p>}
      {!!resources.length && <div className="chat-dashboard-panel__views">
        <label>Recurso <select value={selected?.id ?? ''} onChange={event => {
          if (!useChatWorkspaceStore.getState().open(conversationId, event.currentTarget.value)) setError('No se pudo abrir el recurso.');
          else setError(undefined);
        }}><option value="">Selecciona un recurso</option>
          {resources.map(resource => <option key={resource.id} value={resource.id}>{resource.title}</option>)}
        </select></label>
        {selected && <button type="button" className="btn" onClick={() => useChatWorkspaceStore.getState().close(conversationId, selected.id)}>Cerrar recurso</button>}
      </div>}
      {!appInReadOnly && selected && <WorkspaceResourceView key={`${workspace?.epoch}:${selected.id}`} chat={conversationId} resource={selected}
        onApps={() => { if (!readOnly) setMode('apps'); }} />}
    </div>}
    {mode === 'apps' && !readOnly && <div className="chat-dashboard-panel__resource">
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setMode('board')}>Volver al tablero</button>
      <MCPAppPanel conversationId={conversationId} onOpenView={openApp}
        onOpenFile={async result => { await openWorkspaceAppFile(conversationId, result, navigate); setMode('resources'); }} />
    </div>}
    </div>
  </div>;
}
