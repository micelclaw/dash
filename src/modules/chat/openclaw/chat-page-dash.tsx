/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-page-route, chat-page and split-layout owners. Dash supplies navigation and identity.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { PanelLeftOpen, Sparkles } from 'lucide-react';
import { useAuthStore } from '@/stores/auth.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { useChatStore } from '@/stores/chat.store';
import { useIsMobile } from '@/hooks/use-media-query';
import { useCoreProductivityProfile } from '@/hooks/use-core-productivity-profile';
import { api } from '@/services/api';
import { webchatConversationId } from '@/services/native-shell-contract';
import type { SessionListResult } from '@/modules/gateway/lib/personal-sessions';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { InsightsWidget } from '@/components/shell/InsightsWidget';
import { ConversationsSidebar } from '../ConversationsSidebar';
import { OpenClawChatPage } from './chat-page';
import { ChatSessionView } from './chat-session-view';
import { ChatNewSession } from './chat-new-session';
import { ChatReadOnlyLedger } from './chat-read-only-ledger';
import { isLedgerConversation, useChatConversationSummary } from './use-chat-conversation-summary';
import { stripInternalRuntimeContext } from './chat-display-text';
import { nativeChatQueue } from './chat-outbox-owner';
import { observeChatReadMarker } from './chat-history-registry';
import type { NativeSessionAttention } from '@/services/openclaw-react-chat.service';
import { readChatCollections, readInvolvingSessions, type ChatCollection } from '@/modules/gateway/tabs/personal-session-api';
import type { ChatSessionDisplay } from './chat-session-appearance';
import type { ChatSessionPlacement } from './chat-session-organization';
import { findPane, insertChatPane, removeChatPane, resizeColumns, resizePanes, setChatPaneSession, singlePaneLayout,
  splitChatPane, type ChatSplitLayout } from './chat-split-layout';
import './chat-page-dash.css';

const conversationId = (value: unknown): value is string => typeof value === 'string' &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);

function mergeChildAttention(notices: Record<string, NativeSessionAttention>, id: string, child: NativeSessionAttention | null) {
  const previous = notices[id];
  if (!child) {
    if (previous?.child) delete notices[id];
  } else if (!previous || previous.child || previous.kind === 'failure' && child.kind === 'agent') {
    notices[id] = { ...child, child: true };
  }
}

function restoreSplit(key: string): ChatSplitLayout | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as ChatSplitLayout | null;
    if (!saved || !Array.isArray(saved.columns) || !saved.columns.length || saved.columns.length > 32) return;
    const validWeights = (values: number[], length: number) => Array.isArray(values) && values.length === length &&
      values.every(value => Number.isFinite(value) && value > 0 && value <= 1);
    if (!validWeights(saved.columnWeights, saved.columns.length)) return;
    const ids = new Set<string>();
    for (const column of saved.columns) {
      if (typeof column.id !== 'string' || ids.has(column.id) || !Array.isArray(column.panes) || !column.panes.length ||
        column.panes.length > 32 || !validWeights(column.paneWeights, column.panes.length)) return;
      ids.add(column.id);
      for (const pane of column.panes) {
        if (typeof pane.id !== 'string' || ids.has(pane.id) || !conversationId(pane.sessionKey)) return;
        ids.add(pane.id);
      }
    }
    if (findPane(saved, saved.activePaneId)) return saved;
  } catch { /* an invalid previous layout cannot change the selected conversation */ }
}

export function OpenClawDashChat() {
  useCoreProductivityProfile();
  const userId = useAuthStore(state => state.user?.id);
  const generation = useAuthStore(state => state.sessionGeneration);
  if (!userId) return null;
  const principal = `${userId}:${generation}`;
  return <ChatForPrincipal key={principal} principal={principal} />;
}

export const Component = OpenClawDashChat;

function ChatForPrincipal({ principal }: { principal: string }) {
  const narrow = useIsMobile();
  const [search, setSearch] = useSearchParams();
  const searchKey = search.toString();
  const selected = search.get('conversation');
  const selectedId = conversationId(selected) ? selected : null;
  const savedSelection = useChatStore(state => state.activeConversationId);
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const chatMain = useRef<HTMLElement>(null);
  const focusChatOnClose = useRef(false);
  const [conversationSearch, setConversationSearch] = useState('');
  const [insights, setInsights] = useState(false);
  const [routeIntent, setRouteIntent] = useState<{ from: string; conversation: string }>();
  const [renameIntent, setRenameIntent] = useState<{ conversation: string; token: number }>();
  const renameSequence = useRef(0);
  const [pinRevision, setPinRevision] = useState(0);
  const [pins, setPinned] = useState<readonly string[]>();
  const pinned = pins ?? [];
  const [archived, setArchived] = useState<ReadonlySet<string>>(() => new Set());
  const archiveChanges = useRef(new Map<string, boolean>());
  const [unread, setUnread] = useState<ReadonlySet<string>>(() => new Set());
  const unreadChanges = useRef(new Map<string, boolean>());
  const [foldedUnread, setFoldedUnread] = useState<ReadonlySet<string>>(() => new Set());
  const foldedChanges = useRef(new Map<string, boolean>());
  const ws = useWebSocketStore(state => state.client);
  const [readVersion, setReadVersion] = useState(0);
  const [attention, setAttention] = useState<Readonly<Record<string, NativeSessionAttention>>>({});
  const recentAttention = useRef(new Map<string, NativeSessionAttention | null>());
  const [placements, setPlacements] = useState<ReadonlyMap<string, ChatSessionPlacement>>(() => new Map());
  const placementChanges = useRef(new Map<string, ChatSessionPlacement>());
  const [appearance, setAppearance] = useState<ReadonlyMap<string, ChatSessionDisplay>>(() => new Map());
  const appearanceChanges = useRef(new Map<string, ChatSessionDisplay>());
  const [collections, setCollections] = useState<ChatCollection[]>([]);
  const [collectionsVersion, setCollectionsVersion] = useState(0);
  const [involvementAvailable, setInvolvementAvailable] = useState(false);
  const involvementKey = `micelclaw.chat.involving-me:${principal}`;
  const [involvingOnly, setInvolvingOnly] = useState(() => {
    try { return sessionStorage.getItem(involvementKey) === 'true'; }
    catch { return false; }
  });
  const [involvementVersion, setInvolvementVersion] = useState(0);
  const [involvement, setInvolvement] = useState<{ revision: number; ids: ReadonlySet<string> | null }>();
  const unreadOnSidebar = useMemo(() => foldedUnread.size ? new Set([...unread, ...foldedUnread]) : unread, [foldedUnread, unread]);
  const layoutKey = `micelclaw.chat.split:${principal}`;
  const [layout, setLayout] = useState<ChatSplitLayout | undefined>(() => restoreSplit(layoutKey));
  const choosing = search.get('new') === '1';
  const requestedAgent = choosing ? search.get('agent') : null;
  const nativeNewAgent = requestedAgent && /^[a-z0-9][a-z0-9_-]{0,63}$/iu.test(requestedAgent) ? requestedAgent : undefined;
  const activePane = layout && findPane(layout, layout.activePaneId);
  const switching = routeIntent?.from === searchKey ? routeIntent : undefined;
  if (routeIntent && !switching) setRouteIntent(undefined);
  const target = switching?.conversation || selectedId ||
    (!choosing ? conversationId(savedSelection) ? savedSelection : activePane?.pane.sessionKey ?? null : null);
  if (target && activePane?.pane.sessionKey !== target) {
    setLayout(layout ? setChatPaneSession(layout, layout.activePaneId, target) : singlePaneLayout('c1', 'p1', target));
  }

  useEffect(() => {
    const state = useChatStore.getState();
    state.setChatState(3);
    return () => useChatStore.getState().setChatState(1);
  }, []);
  useEffect(() => {
    if (!target || switching) return;
    if (target !== useChatStore.getState().activeConversationId) useChatStore.getState().selectConversation(target);
  }, [switching, target]);
  useEffect(() => {
    const request = new AbortController();
    const current = () => {
      const auth = useAuthStore.getState();
      return !request.signal.aborted && auth.logoutState === 'idle' && `${auth.user?.id}:${auth.sessionGeneration}` === principal;
    };
    void api.get<{ data: { conversationIds: string[] } }>('/conversations/native-sessions/chat-pins', undefined, { signal: request.signal }).then(
      ({ data }) => { if (current()) setPinned(data.conversationIds); },
      () => { if (current()) setPinned(undefined); },
    );
    return () => request.abort();
  }, [pinRevision, principal]);
  useEffect(() => {
    const request = new AbortController();
    void api.post<{ data: SessionListResult }>('/conversations/native-sessions/list', { limit: 100, archived: true }, { signal: request.signal })
      .then(({ data }) => {
        const auth = useAuthStore.getState();
        if (request.signal.aborted || auth.logoutState !== 'idle' || `${auth.user?.id}:${auth.sessionGeneration}` !== principal) return;
        const ids = new Set(data.sessions.flatMap(row => row.archived === true ? webchatConversationId(row.key) ?? [] : []));
        for (const [id, value] of archiveChanges.current) {
          if (value) ids.add(id);
          else ids.delete(id);
        }
        setArchived(ids);
      }).catch(() => { /* The archived view also reads the exact state when opening a direct link. */ });
    return () => request.abort();
  }, [principal]);

  const observeArchived = useCallback((id: string, value: boolean) => {
    archiveChanges.current.set(id, value);
    setArchived(previous => {
      if (previous.has(id) === value) return previous;
      const next = new Set(previous);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  useEffect(() => {
    if (!ws) return;
    const stopRead = ws.on('gateway.sessions.read-markers', () => setReadVersion(value => value + 1));
    const stopOrganization = ws.on('gateway.sessions.organization', () => {
      setReadVersion(value => value + 1);
      setCollectionsVersion(value => value + 1);
    });
    const stopInvolvement = ws.on('gateway.sessions.involvement', () => setInvolvementVersion(value => value + 1));
    return () => { stopRead(); stopOrganization(); stopInvolvement(); };
  }, [ws]);
  useEffect(() => {
    const request = new AbortController();
    unreadChanges.current.clear();
    foldedChanges.current.clear();
    recentAttention.current.clear();
    placementChanges.current.clear();
    appearanceChanges.current.clear();
    void api.post<{ data: SessionListResult & { foldedUnreadConversationIds?: string[]; attentionByConversation?: Record<string, NativeSessionAttention> } }>('/conversations/native-sessions/list',
      { limit: 100, includeReadSummary: true }, { signal: request.signal })
      .then(({ data }) => {
        const auth = useAuthStore.getState();
        if (request.signal.aborted || auth.logoutState !== 'idle' || `${auth.user?.id}:${auth.sessionGeneration}` !== principal) return;
        setInvolvementAvailable(data.involvementAvailable === true);
        const ids = new Set(data.sessions.flatMap(row => row.unread === true ? webchatConversationId(row.key) ?? [] : []));
        for (const [id, value] of unreadChanges.current) {
          if (value) ids.add(id);
          else ids.delete(id);
        }
        setUnread(ids);
        const foldedIds = new Set(data.foldedUnreadConversationIds ?? []);
        for (const [id, value] of foldedChanges.current) {
          if (value) foldedIds.add(id);
          else foldedIds.delete(id);
        }
        setFoldedUnread(foldedIds);
        const notices = { ...data.attentionByConversation };
        for (const [id, value] of recentAttention.current) mergeChildAttention(notices, id, value);
        setAttention(notices);
        const positioned = new Map<string, ChatSessionPlacement>();
        const displayed = new Map<string, ChatSessionDisplay>();
        for (const row of data.sessions) {
          const id = webchatConversationId(row.key);
          if (id && (row.category || row.sidebarRoot)) {
            positioned.set(id, { category: row.category ?? null, topLevel: row.sidebarRoot === true });
          }
          if (id && row.sessionId && (row.icon || row.color)) {
            displayed.set(id, { sessionId: row.sessionId, icon: row.icon ?? null, color: row.color ?? null });
          }
          if (!id || !row.sessionId || row.unread === undefined || unreadChanges.current.has(id)) continue;
          const notice = data.attentionByConversation?.[id];
          observeChatReadMarker({ principal, conversationId: id }, row.key, row.sessionId,
            { unread: row.unread, markedAt: row.markedUnreadAt ?? null, revision: row.lifecycleRevision },
            !data.attentionByConversation || notice?.child ? undefined : notice ?? null);
        }
        for (const [id, value] of placementChanges.current) positioned.set(id, value);
        setPlacements(positioned);
        for (const [id, value] of appearanceChanges.current) displayed.set(id, value);
        setAppearance(displayed);
      }).catch(() => { /* Read markers remain available when the user opens a conversation. */ });
    return () => request.abort();
  }, [principal, readVersion]);
  useEffect(() => {
    const request = new AbortController();
    void readChatCollections(request.signal).then(value => {
      const auth = useAuthStore.getState();
      if (!request.signal.aborted && auth.logoutState === 'idle' && `${auth.user?.id}:${auth.sessionGeneration}` === principal) {
        setCollections(value);
      }
    }).catch(() => { /* The personal submenu can retry its own authorized read. */ });
    return () => request.abort();
  }, [collectionsVersion, principal]);
  useEffect(() => {
    if (!involvingOnly || !involvementAvailable) return;
    const request = new AbortController();
    const current = () => {
      const auth = useAuthStore.getState();
      return !request.signal.aborted && auth.logoutState === 'idle' && `${auth.user?.id}:${auth.sessionGeneration}` === principal;
    };
    void readInvolvingSessions(request.signal).then(ids => {
      if (current()) setInvolvement({ revision: involvementVersion, ids });
    }, () => {
      if (current()) setInvolvement({ revision: involvementVersion, ids: null });
    });
    return () => request.abort();
  }, [involvementAvailable, involvingOnly, involvementVersion, principal]);
  const observePlacement = useCallback((id: string, value: ChatSessionPlacement) => {
    placementChanges.current.set(id, value);
    setPlacements(previous => {
      const entry = previous.get(id);
      if (entry?.category === value.category && entry.topLevel === value.topLevel) return previous;
      return new Map(previous).set(id, value);
    });
  }, []);
  const observeAppearance = useCallback((id: string, value: ChatSessionDisplay) => {
    appearanceChanges.current.set(id, value);
    setAppearance(previous => {
      const entry = previous.get(id);
      if (entry?.sessionId === value.sessionId && entry.icon === value.icon && entry.color === value.color) return previous;
      return new Map(previous).set(id, value);
    });
  }, []);
  const observeUnread = useCallback((id: string, value: boolean) => {
    unreadChanges.current.set(id, value);
    setUnread(previous => {
      if (previous.has(id) === value) return previous;
      const next = new Set(previous);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const observeFoldedUnread = useCallback((id: string, value: boolean, notice: NativeSessionAttention | null) => {
    foldedChanges.current.set(id, value);
    setFoldedUnread(previous => {
      if (previous.has(id) === value) return previous;
      const next = new Set(previous);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });
    recentAttention.current.set(id, notice);
    setAttention(previous => {
      const next = { ...previous };
      mergeChildAttention(next, id, notice);
      return next;
    });
  }, []);
  useEffect(() => {
    try {
      if (!layout) sessionStorage.removeItem(layoutKey);
      else sessionStorage.setItem(layoutKey, JSON.stringify(layout));
    } catch { /* layout remains available in the current route */ }
  }, [layout, layoutKey]);

  function choose(id: string) {
    if (!conversationId(id)) return;
    setRenameIntent(previous => previous?.conversation === id ? previous : undefined);
    const next = new URLSearchParams(search);
    next.set('conversation', id);
    next.delete('new');
    next.delete('agent');
    next.delete('view');
    if (next.toString() !== searchKey) setRouteIntent({ from: searchKey, conversation: id });
    setSearch(next);
    setDrawer(false);
  }

  function startNew(nativeAgent?: string) {
    setRenameIntent(undefined);
    const next = new URLSearchParams(search);
    next.delete('conversation');
    next.delete('view');
    next.set('new','1');
    if (nativeAgent) next.set('agent', nativeAgent);
    else next.delete('agent');
    setSearch(next);
    setDrawer(false);
  }

  const refreshInvolvement = () => setInvolvementVersion(value => value + 1);
  const sidebar = { selected: target ?? undefined, pinned, archived, unread: unreadOnSidebar, attention, placements, collections, appearance,
    involvement: involvementAvailable ? {
      enabled: involvingOnly, ids: involvement?.revision === involvementVersion ? involvement.ids : undefined,
      choose: (enabled: boolean) => {
        if (enabled === involvingOnly) return;
        if (enabled) refreshInvolvement();
        setInvolvingOnly(enabled);
        try { sessionStorage.setItem(involvementKey, String(enabled)); } catch { /* The current filter still applies. */ }
      },
      retry: refreshInvolvement,
    } : undefined,
    search: { text: conversationSearch, change: setConversationSearch },
    dragSessions: !narrow && Boolean(target),
    onSelect: (id: string) => { focusChatOnClose.current = narrow && drawer; choose(id); },
    onNew: () => { focusChatOnClose.current = narrow && drawer; startNew(); },
    onRename: (id: string) => { choose(id); setRenameIntent({ conversation: id, token: ++renameSequence.current }); } };
  const toggleDrawer = (button: HTMLButtonElement) => {
    trigger.current = button;
    setDrawer(current => !current);
  };
  const layoutReady = target && layout && activePane?.pane.sessionKey === target && !switching;
  const resident = target ?? (choosing ? activePane?.pane.sessionKey : undefined);
  const selecting = Boolean(!target || selected && !selectedId);
  const insightsControl = <div className="micelclaw-openclaw-chat__insights">
    <button className="btn btn--ghost" type="button" aria-expanded={insights} onClick={() => setInsights(value => !value)}>
      <Sparkles size={14} aria-hidden="true" /> Insights
    </button>
    {insights && <InsightsWidget />}
  </div>;
  const openListControl = !narrow && collapsed || narrow && !target
    ? <button className="btn btn--ghost btn--icon" type="button" aria-label="Abrir conversaciones"
        onClick={event => narrow ? toggleDrawer(event.currentTarget) : setCollapsed(false)}>
        <PanelLeftOpen size={17} aria-hidden="true" />
      </button> : null;
  return <div className="micelclaw-openclaw-chat">
    {narrow ? <Dialog open={drawer} onOpenChange={setDrawer}>
      <DialogContent className="micelclaw-openclaw-chat__drawer" style={{ inset: '0 auto 0 0', translate: 'none', borderRadius: 0,
        width: 'min(300px, 92vw)', maxHeight: '100dvh' }} onCloseAutoFocus={event => {
        event.preventDefault();
        if (focusChatOnClose.current) {
          focusChatOnClose.current = false;
          chatMain.current?.focus({ preventScroll: true });
        } else trigger.current?.focus();
      }}>
        <DialogTitle>Conversaciones</DialogTitle>
        <DialogDescription className="sr-only">Elige una conversación o abre un borrador nuevo.</DialogDescription>
        <ConversationsSidebar chatPage={sidebar} headerAccessory={insightsControl} />
      </DialogContent>
    </Dialog> : !collapsed && <ConversationsSidebar chatPage={sidebar} headerAccessory={insightsControl}
      onToggleCollapse={() => setCollapsed(true)} />}
    <main ref={chatMain} tabIndex={-1} className="micelclaw-openclaw-chat__main" aria-label="Chat">
      {selecting && openListControl && <div className="micelclaw-openclaw-chat__controls">{openListControl}</div>}
      {selected && !selectedId ? <p role="alert">El enlace de esta conversación no es válido.</p>
        : !target && <ChatNewSession key={nativeNewAgent ?? 'default'} principal={principal} narrow={narrow} archived={archived}
          nativeAgent={nativeNewAgent} onCreated={choose} onChooseAgent={startNew} />}
      {resident && <div className="micelclaw-openclaw-chat__resident" hidden={selecting} inert={selecting}>
          <OpenClawChatPage principal={principal} presented={!selecting && Boolean(layoutReady)} narrow={narrow} routeSessionKey={resident} splitLayout={layout}
            findSession={(_pane, conversationId) => ({ hasQueuedMessageEdit: nativeChatQueue.hasEdit(principal, conversationId) })}
            onResizePanes={(column, index, ratio) => setLayout(previous => previous && resizePanes(previous, column, index, ratio))}
            onResizeColumns={(index, ratio) => setLayout(previous => previous && resizeColumns(previous, index, ratio))}
            onResizeEnd={() => {}}
            onSessionDrop={(id, paneId, zone) => {
              if (!layout || !conversationId(id) || !findPane(layout, paneId) ||
                !useChatStore.getState().conversations.some(conversation => conversation.id === id)) return;
              const next = zone.kind === 'center' ? { ...setChatPaneSession(layout, paneId, id), activePaneId: paneId }
                : insertChatPane(layout, paneId, crypto.randomUUID(), crypto.randomUUID(), id, zone.edge);
              setLayout(next);
              choose(id);
            }}
            onFocusPane={paneId => {
              const pane = layout && findPane(layout, paneId)?.pane;
              if (!pane || layout.activePaneId === paneId) return;
              setLayout({ ...layout, activePaneId: paneId });
              choose(pane.sessionKey);
            }}
            onClosePane={paneId => {
              if (!layout) return;
              const next = removeChatPane(layout, paneId);
              setLayout(next);
              const focused = findPane(next, next.activePaneId)?.pane;
              if (focused && focused.sessionKey !== target) choose(focused.sessionKey);
            }} renderSession={view => <RoutedChatSession conversationId={view.sessionKey} instance={view.paneId === 'p1' ? undefined : view.paneId}
                presented={view.presented} narrow={narrow} approvalOwner={view.active}
                onChooseAgent={startNew}
                renameRequest={view.active && renameIntent?.conversation === view.sessionKey ? renameIntent.token : undefined}
                onRenameHandled={token => setRenameIntent(current => current?.token === token ? undefined : current)}
                onPinObserved={() => setPinRevision(value => value + 1)}
                pinnedInRail={pins?.includes(view.sessionKey)}
                onArchiveObserved={observeArchived}
                onUnreadObserved={observeUnread}
                onFoldedUnreadObserved={observeFoldedUnread}
                onPlacementObserved={observePlacement} onCollectionsObserved={() => setCollectionsVersion(value => value + 1)}
                onInvolvementObserved={refreshInvolvement}
                appearance={appearance.get(view.sessionKey)} onAppearanceObserved={observeAppearance}
                navDrawer={{ open: drawer, toggle: toggleDrawer }}
                headerActions={view.active && openListControl}
                onClosePane={layout && layout.columns.flatMap(column => column.panes).length > 1 ? () => {
                  const next = removeChatPane(layout, view.paneId);
                  setLayout(next);
                  const focused = findPane(next, next.activePaneId)?.pane;
                  if (focused && focused.sessionKey !== target) choose(focused.sessionKey);
                } : undefined}
                onSplit={orientation => setLayout(previous => previous &&
                  splitChatPane(previous, view.paneId, crypto.randomUUID(), crypto.randomUUID(), orientation))} />} />
      </div>}
    </main>
  </div>;
}

type SessionOptions = Pick<Parameters<typeof ChatSessionView>[0], 'conversationId' | 'presented' | 'narrow' |
  'approvalOwner' | 'instance' | 'navDrawer' | 'onClosePane' | 'onSplit' | 'renameRequest' | 'onRenameHandled' | 'onPinObserved' | 'pinnedInRail' | 'onArchiveObserved' |
  'onUnreadObserved' | 'onFoldedUnreadObserved' | 'onPlacementObserved' | 'onCollectionsObserved' | 'onInvolvementObserved' |
  'appearance' | 'onAppearanceObserved' | 'headerActions'> & { onChooseAgent: (nativeId: string) => void };

function RoutedChatSession({ onChooseAgent, ...options }: SessionOptions) {
  const summary = useChatConversationSummary(options.conversationId, options.presented);
  const displayName = useChatStore(state => summary.status === 'ready'
    ? state.agents.find(agent => agent.name === summary.record.agent)?.display_name : undefined);
  const openSidebar = options.narrow && options.navDrawer && <button type="button" className="btn btn--ghost btn--icon"
    aria-label="Abrir conversaciones" aria-expanded={options.navDrawer.open} onClick={event => options.navDrawer?.toggle(event.currentTarget)}>
    <PanelLeftOpen size={17} aria-hidden="true" />
  </button>;
  if (summary.status !== 'ready') return <div className="micelclaw-openclaw-chat__controls">{openSidebar}{options.headerActions}
    {summary.status === 'loading' ? <p role="status">Abriendo conversación…</p> :
      <p role="alert">{summary.status === 'denied' ? 'Esta conversación no está disponible con tu cuenta.' :
        <>No se pudo abrir la conversación. <button type="button" className="btn" onClick={summary.retry}>Reintentar</button></>}</p>}
  </div>;
  const record = summary.record;
  if (isLedgerConversation(record)) return <ChatReadOnlyLedger record={record} presented={options.presented}
    sidebar={<>{openSidebar}{options.headerActions}</>} />;
  return <ChatSessionView {...options} title={stripInternalRuntimeContext(record.first_message ?? '') || 'Conversación'} readOnly={record.access === 'viewer'}
    workspaceFiles={{}} composer={{ add: undefined, agentDisplayName: displayName, onChooseAgent }} />;
}
