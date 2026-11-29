/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · terminal-panel-registration.tsx, terminal-panel-session-boot.ts and hosted tabs.
 */
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as TerminalIcon } from 'lucide-react';
import { ApiError, api } from '@/services/api';
import { useAuthStore } from '@/stores/auth.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import type { ChatSendScope } from './chat-send-contract';
import type { HostedPanelHeader } from './panel-tab-strip';
import { attachChatTerminal, type TerminalStatus } from './chat-terminal-stream';
import '@xterm/xterm/css/xterm.css';
import './chat-terminal-panel.css';

type TerminalEntry = { id: string; attached: boolean };
type Inventory = { session_id: string; terminals: TerminalEntry[] };
type Observation = { authority: string; projection: string; entries?: TerminalEntry[]; failure?: 'denied' | 'error' };
export type TerminalHeaderActions = { select: (id: string) => void; close: (id: string) => Promise<boolean> | boolean };
type Props = {
  scope: ChatSendScope;
  presented: boolean;
  readOnly?: boolean;
  accessEpoch: number;
  presentationEpoch: number;
  fallbackTabId: string;
  headerActions: Ref<TerminalHeaderActions>;
  onHeaderChange: (header: HostedPanelHeader | undefined) => void;
  onClose: () => Promise<boolean>;
};

function ownsTerminalView(principal: string, conversationId: string): boolean {
  const { user, sessionGeneration, logoutState } = useAuthStore.getState();
  return logoutState === 'idle' && user != null && `${user.id}:${sessionGeneration}` === principal &&
    (user.role === 'admin' || user.role === 'owner') &&
    !useChatWorkspaceStore.getState().byConversation[conversationId]?.revoked;
}

function validInventory(data: Inventory, sessionId: string) {
  return data?.session_id === sessionId && Array.isArray(data.terminals) && data.terminals.length <= 1024 &&
    data.terminals.every(row => row && typeof row.id === 'string' && row.id.length > 0 && row.id.length <= 128 &&
      typeof row.attached === 'boolean') &&
    new Set(data.terminals.map(row => row.id)).size === data.terminals.length;
}

export function ChatTerminalView(props: Props) {
  const { scope } = props;
  return <TerminalsForScope key={JSON.stringify([scope.principal, scope.conversationId, scope.sessionKey, scope.sessionId])} {...props} />;
}

function TerminalsForScope({ scope, presented, readOnly, accessEpoch, presentationEpoch, fallbackTabId, headerActions, onHeaderChange, onClose }: Props) {
  const { principal, conversationId, sessionId } = scope;
  const authScope = useAuthStore(state => state.logoutState === 'idle' && state.user &&
    (state.user.role === 'admin' || state.user.role === 'owner') ? `${state.user.id}:${state.sessionGeneration}` : undefined);
  const revoked = useChatWorkspaceStore(state => state.byConversation[conversationId]?.revoked);
  const connected = useWebSocketStore(state => state.status === 'connected');
  const client = useWebSocketStore(state => state.client);
  const connectionGeneration = useWebSocketStore(state => state.connectionGeneration);
  const [permissionEpoch, setPermissionEpoch] = useState(0);
  const [revision, setRevision] = useState(0);
  const [observation, setObservation] = useState<Observation>();
  const [selectedId, select] = useState<string>();
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const restoreHostedFocus = useRef(false);
  const id = useId();
  const permitted = !readOnly && !revoked && authScope === principal;
  const authority = JSON.stringify([principal, conversationId, sessionId, permissionEpoch, accessEpoch, connectionGeneration]);
  const projection = JSON.stringify([authority, presentationEpoch, revision]);
  useLayoutEffect(() => useAuthStore.subscribe((next, previous) => {
    if (next.user?.role !== previous.user?.role || next.logoutState !== previous.logoutState) {
      setPermissionEpoch(value => value + 1);
    }
  }), []);

  useEffect(() => {
    if (!presented || !permitted || !connected || !client) return;
    const controller = new AbortController();
    const current = () => {
      const socket = useWebSocketStore.getState();
      return !controller.signal.aborted && socket.client === client && socket.status === 'connected' &&
        socket.connectionGeneration === connectionGeneration && ownsTerminalView(principal, conversationId);
    };
    queueMicrotask(() => {
      if (!current()) return;
      void api.get<{ data: Inventory }>(`/conversations/threads/${encodeURIComponent(conversationId)}/terminal-capability`,
        { session_id: sessionId }, { signal: controller.signal }).then(({ data }) => {
        if (!current()) return;
        if (!validInventory(data, sessionId)) {
          setObservation({ authority, projection, failure: 'denied' });
          return;
        }
        restoreHostedFocus.current = data.terminals.length > 0 && document.activeElement?.id === fallbackTabId;
        setObservation({ authority, projection, entries: data.terminals });
        select(previous => data.terminals.some(row => row.id === previous) ? previous : data.terminals[0]?.id);
      }, error => {
        if (!current()) return;
        const denied = error instanceof ApiError && [401, 403, 404, 409].includes(error.status ?? 0);
        setObservation({ authority, projection, failure: denied ? 'denied' : 'error' });
      });
    });
    return () => controller.abort();
  }, [authority, client, connected, connectionGeneration, conversationId, fallbackTabId, permitted, presented, principal, projection, sessionId]);

  const known = permitted && connected && observation?.authority === authority ? observation.entries : undefined;
  const entries = useMemo(() => known?.filter(entry => !closed.has(entry.id)) ?? [], [closed, known]);
  const active = entries.find(row => row.id === selectedId) ?? entries[0];
  const activeId = active?.id;
  const header = useMemo<HostedPanelHeader>(() => ({
    activeId: activeId ?? null,
    tabs: entries.map(entry => {
      const label = `Terminal ${known!.indexOf(entry) + 1}`;
      const tabId = `${id}-${encodeURIComponent(entry.id)}`;
      return { id: entry.id, domId: `${tabId}-tab`, contentId: `${tabId}-viewport`, label,
        statusLabel: entry.attached ? 'Visor activo' : 'Sin visor',
        icon: <TerminalIcon size={14} aria-hidden="true" />, closeLabel: `Cerrar ${label}`, draggable: false };
    }),
  }), [activeId, entries, id, known]);
  useLayoutEffect(() => {
    onHeaderChange(header);
    if (!restoreHostedFocus.current || !presented) return;
    const destination = header.tabs.find(tab => tab.id === header.activeId)?.domId;
    const frame = requestAnimationFrame(() => {
      restoreHostedFocus.current = false;
      if (destination && document.activeElement === document.body) {
        document.getElementById(destination)?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [header, onHeaderChange, presented]);
  useLayoutEffect(() => () => onHeaderChange(undefined), [onHeaderChange]);
  useImperativeHandle(headerActions, () => ({
    select: terminalId => {
      if (entries.some(entry => entry.id === terminalId)) select(terminalId);
    },
    close: terminalId => {
      const index = entries.findIndex(entry => entry.id === terminalId);
      if (index < 0) return false;
      if (entries.length === 1) return onClose();
      if (activeId === terminalId) select(entries[index + 1]?.id ?? entries[index - 1]?.id);
      setClosed(previous => new Set([...previous, terminalId]));
      return true;
    },
  }));

  if (!presented) return null;
  const current = observation?.projection === projection ? observation : undefined;
  const tab = header.tabs.find(candidate => candidate.id === activeId);
  const retry = () => setRevision(value => value + 1);
  const otherTargets = header.tabs.filter(candidate => candidate.id !== tab?.id).map(candidate =>
    <div key={candidate.id} id={candidate.contentId} role="tabpanel" aria-labelledby={candidate.domId} hidden />);
  if (permitted && connected && client && tab && current?.entries) {
    return <><TerminalViewport key={JSON.stringify([projection, tab.id])} scope={scope} terminalId={tab.id}
      label={tab.label} viewportId={tab.contentId} tabId={tab.domId} retry={retry} />{otherTargets}</>;
  }
  return <><section className="chat-session-terminal chat-session-terminal--empty"
    id={tab?.contentId} role={tab && 'tabpanel'} aria-labelledby={tab?.domId} aria-label={tab ? undefined : 'Terminal'}>
    {!permitted || current?.failure === 'denied'
      ? <p role="alert">Terminal requiere acceso de administración en Gateway y acceso a esta conversación.</p>
      : !connected || !client ? <p role="status">Esperando conexión para consultar los terminales de esta conversación.</p>
        : !current ? <p role="status">Consultando terminales…</p>
          : current.failure === 'error' ? <><p role="alert">No se pudieron consultar los terminales.</p>
            <button type="button" className="btn btn--ghost" onClick={retry}>Reintentar</button></>
            : <><p role="status">Gateway no ofrece terminales para esta conversación.</p>
              <button type="button" className="btn btn--ghost" onClick={retry}>Actualizar</button></>}
  </section>{otherTargets}</>;
}

const terminalMessages: Record<TerminalStatus, string> = {
  attaching: 'Conectando con el terminal…',
  recovering: 'Recuperando la salida del terminal…',
  ready: 'Terminal conectado.',
  closed: 'El terminal ha terminado.',
  denied: 'Ya no tienes acceso a este terminal.',
  error: 'No se pudo conectar con el terminal.',
  disconnected: 'Se perdió la conexión con el terminal.',
};

function TerminalViewport({ scope, terminalId, label, viewportId, tabId, retry }: {
  scope: ChatSendScope; terminalId: string; label: string; viewportId: string; tabId: string; retry: () => void;
}) {
  const { principal, conversationId, sessionId } = scope;
  const client = useWebSocketStore(state => state.client);
  const generation = useWebSocketStore(state => state.connectionGeneration);
  const element = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal>(null);
  const [state, setState] = useState<TerminalStatus>('attaching');
  const [inputIssue, setInputIssue] = useState(false);
  useEffect(() => {
    const target = element.current;
    if (!target || !client) return;
    let disposed = false;
    const sameSocket = () => {
      const current = useWebSocketStore.getState();
      return current.client === client && current.connectionGeneration === generation && current.status === 'connected';
    };
    const current = () => !disposed && target.isConnected && !target.closest('[hidden], [inert]') &&
      sameSocket() && ownsTerminalView(principal, conversationId);
    const term = new Terminal({
      disableStdin: true, cursorBlink: true, screenReaderMode: true, scrollback: 3000,
      fontFamily: 'JetBrains Mono, Menlo, Consolas, monospace', fontSize: 13,
    });
    terminal.current = term;
    const fitter = new FitAddon();
    term.loadAddon(fitter);
    const updateTheme = () => {
      const styles = getComputedStyle(target);
      term.options.theme = {
        background: styles.getPropertyValue('--surface').trim() || '#171717',
        foreground: styles.getPropertyValue('--text').trim() || '#f5f5f5',
        cursor: styles.getPropertyValue('--text').trim() || '#f5f5f5',
      };
    };
    updateTheme();
    term.open(target);
    const appearance = new MutationObserver(updateTheme);
    appearance.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    const stream = attachChatTerminal({
      current,
      on: (event, listener) => client.on(event, listener),
      send: (action, payload) => sameSocket() ? useWebSocketStore.getState().send(action, payload)
        : { accepted: false, reason: 'not_connected' },
    }, { conversationId, sessionId, terminalId }, {
      status: status => {
        term.options.disableStdin = status !== 'ready';
        setState(status);
      },
      replay: (buffer, complete, replayCurrent) => {
        // The replay follows any queued live writes and suppresses terminal
        // responses to historic control sequences until the snapshot settles.
        term.write('', () => {
          if (!current() || !replayCurrent()) return;
          term.reset();
          term.write(buffer, complete);
        });
      },
      write: data => term.write(data),
      clear: () => term.reset(),
      oversizedInput: () => setInputIssue(true),
    });
    const input = term.onData(data => {
      if (data.length <= 16_384) setInputIssue(false);
      stream.input(data);
    });
    let resizeFrame = 0;
    const fit = () => {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => {
        if (!current()) return;
        const proposed = fitter.proposeDimensions();
        if (!proposed || !Number.isSafeInteger(proposed.cols) || !Number.isSafeInteger(proposed.rows)) return;
        const cols = Math.max(2, Math.min(500, proposed.cols));
        const rows = Math.max(2, Math.min(300, proposed.rows));
        term.resize(cols, rows);
        stream.resize(cols, rows);
      });
    };
    const observer = new ResizeObserver(fit);
    observer.observe(target);
    fit();
    return () => {
      disposed = true;
      appearance.disconnect();
      observer.disconnect();
      cancelAnimationFrame(resizeFrame);
      input.dispose();
      stream.dispose();
      terminal.current = null;
      term.dispose();
    };
  }, [client, conversationId, generation, principal, sessionId, terminalId]);

  return <section id={viewportId} role="tabpanel" aria-labelledby={tabId} className="chat-session-terminal" data-connection={state}>
    <div className="chat-session-terminal__status">
      <p role={state === 'denied' || state === 'error' ? 'alert' : 'status'}>{terminalMessages[state]}</p>
      {(state === 'error' || state === 'disconnected') &&
        <button type="button" className="btn btn--ghost" onClick={retry}>Reintentar</button>}
      {state === 'ready' && <button type="button" className="btn btn--ghost" onClick={() => terminal.current?.focus()}>
        Enfocar terminal</button>}
    </div>
    {inputIssue && <p role="alert">La entrada es demasiado larga. Usa un fragmento más corto.</p>}
    <div ref={element} className="chat-session-terminal__viewport" aria-label={`Salida de ${label}`}
      hidden={state === 'denied'} />
  </section>;
}
