import { dismissOpenClawChatPending, readChatProgress, readChatSessionVersions, readOpenClawChatOlder, readOpenClawChatPending,
  readOpenClawChatStartup, type ChatProgressObservation, type ChatSessionVersions, type NativeChatReadMarker,
  type NativeSessionAttention, type NativeChatStartup } from '@/services/openclaw-react-chat.service';
import { useWebSocketStore } from '@/stores/websocket.store';
import { createChatHistoryOwner, type ChatHistoryRoute } from './chat-history-state';
import type { ChatSendScope } from './chat-send-contract';

type PanePresentation = { connected: boolean; presented: boolean; epoch: number };
type AccessCheck = { writable?: { sessionKey: string; sessionId: string } };
const accessChecks = new Map<string, AccessCheck>();
const routeKey = (route: ChatHistoryRoute) => JSON.stringify([route.principal, route.conversationId]);
const writableSession = (startup: NativeChatStartup) =>
  !startup.session_archived && (startup.access === 'owner' || startup.access === 'participant')
    ? { sessionKey: startup.session_key, sessionId: startup.session_id } : undefined;

function createEntry(route: ChatHistoryRoute) {
  // The native transcript remains authoritative. Core's window only enriches
  // its exact persisted rows with Micelclaw tool presentations and links.
  const owner = createChatHistoryOwner(route, async (conversationId, signal) => {
    const key = routeKey(route);
    const check = accessChecks.get(key);
    const startup = await readOpenClawChatStartup(conversationId, signal);
    if (check && !signal.aborted && accessChecks.get(key) === check) {
      check.writable = writableSession(startup);
    }
    void import('@/stores/chat.store').then(({ useChatStore }) => {
      if (signal.aborted) return;
      return useChatStore.getState().loadMessages(conversationId, { resetWindow: true, signal, receiptOwnedByOutbox: true });
    }).catch(() => undefined);
    return startup;
  }, readOpenClawChatOlder, { read: readOpenClawChatPending, dismiss: dismissOpenClawChatPending });
  const panes = new Map<symbol, PanePresentation>();
  return {
    owner,
    panes,
    publish(presentation: PanePresentation) {
      owner.present({ ...presentation, presented: [...panes.values()].some(pane => pane.presented) });
    },
  };
}

const entries = new Map<string, ReturnType<typeof createEntry>>();
type ScopedObservation<T> = { scope: ChatSendScope; stamp?: string | null; controller: AbortController; promise: Promise<T> };
const versions = new Map<string, ScopedObservation<ChatSessionVersions>>();
const progress = new Map<string, ScopedObservation<ChatProgressObservation>>();
const scopeKey = (scope: ChatSendScope) => JSON.stringify([scope.principal, scope.conversationId, scope.sessionKey, scope.sessionId]);

function forgetObservation(cache: Map<string, ScopedObservation<unknown>>, key: string) {
  cache.get(key)?.controller.abort();
  cache.delete(key);
}

export function invalidateSharedChatVersions(scope: ChatSendScope) {
  forgetObservation(versions, scopeKey(scope));
}

// Retain the connection's observation when the shell parks a pane. Readers of
// the same physical session and history tip share both pending and ready work.
function sharedObservation<T>(cache: Map<string, ScopedObservation<T>>, scope: ChatSendScope, stamp: string | null | undefined,
  observe: (scope: ChatSendScope, signal: AbortSignal) => Promise<T>) {
  const key = scopeKey(scope);
  const current = cache.get(key);
  if (current && current.stamp === stamp) return current.promise;
  forgetObservation(cache, key);
  const controller = new AbortController();
  const promise = observe(scope, controller.signal).catch(error => {
    if (cache.get(key)?.controller === controller) forgetObservation(cache, key);
    throw error;
  });
  cache.set(key, { scope, stamp, controller, promise });
  if (cache.size > 24) {
    const oldest = cache.keys().next().value;
    if (oldest) forgetObservation(cache, oldest);
  }
  return promise;
}

export function sharedChatVersions(scope: ChatSendScope, leaf?: string | null) {
  return sharedObservation(versions, scope, leaf, readChatSessionVersions);
}

export function sharedChatProgress(scope: ChatSendScope, stamp: string) {
  return sharedObservation(progress, scope, stamp, readChatProgress);
}

export function invalidateSharedChatProgress(scope: ChatSendScope) {
  forgetObservation(progress, scopeKey(scope));
}

function clearObservations() {
  for (const cache of [versions, progress]) {
    for (const key of cache.keys()) forgetObservation(cache, key);
  }
}

const dropObservationsOnDisconnect = useWebSocketStore.subscribe((next, previous) => {
  if (next.client !== previous.client || (previous.status === 'connected' && next.status !== 'connected')) clearObservations();
});
import.meta.hot?.dispose(() => { dropObservationsOnDisconnect(); clearObservations(); });

export function sharedChatHistory(route: ChatHistoryRoute) {
  const key = routeKey(route);
  const entry = entries.get(key) ?? createEntry(route);
  entries.set(key, entry);
  return {
    owner: entry.owner,
    present(pane: symbol, presentation: PanePresentation) {
      entry.panes.set(pane, presentation);
      entry.publish(presentation);
      return () => {
        entry.panes.delete(pane);
        // React can clean up and re-register a pane in the same commit.
        queueMicrotask(() => {
          if (entries.get(key) !== entry || entry.panes.has(pane)) return;
          if (entry.panes.size) {
            const remaining = entry.panes.values().next().value;
            if (remaining) entry.publish(remaining);
          } else {
            entries.delete(key);
            entry.owner.dispose();
          }
        });
      };
    },
  };
}

export function clearSharedChatHistory(): void {
  for (const entry of entries.values()) entry.owner.dispose();
  entries.clear();
  accessChecks.clear();
  clearObservations();
}

export function permitsChatSendAfterAccessChange(scope: ChatSendScope): boolean {
  const check = accessChecks.get(routeKey(scope));
  return !check || (check.writable?.sessionKey === scope.sessionKey && check.writable.sessionId === scope.sessionId);
}

export function confirmRestoredChatAccess(route: ChatHistoryRoute, snapshot: NativeChatStartup): void {
  const key = routeKey(route);
  accessChecks.set(key, { writable: writableSession(snapshot) });
  entries.get(key)?.owner.confirmRestoredAccess(snapshot);
}

export function hasPresentedChatHistory(route: ChatHistoryRoute): boolean {
  const entry = entries.get(JSON.stringify([route.principal, route.conversationId]));
  return Boolean(entry && [...entry.panes.values()].some(pane => pane.presented));
}

export function hidePresentedChatHistory(route: ChatHistoryRoute, sessionId: string): boolean {
  return entries.get(JSON.stringify([route.principal, route.conversationId]))?.owner.hidePreviousMessages(sessionId) ?? false;
}

export function observeChatArchiveState(route: ChatHistoryRoute, key: string, id: string, archived: boolean) {
  entries.get(JSON.stringify([route.principal, route.conversationId]))?.owner.observeArchiveState(key, id, archived);
}

export function observeChatReadMarker(route: ChatHistoryRoute, key: string, id: string, marker: NativeChatReadMarker, attention?: NativeSessionAttention | null) {
  entries.get(JSON.stringify([route.principal, route.conversationId]))?.owner.observeReadMarker(key, id, marker, attention);
}

export function notifySharedChatHistory(route: ChatHistoryRoute, event: 'committed' | 'reset' | 'revoked' | 'access-changed'): void {
  const key = routeKey(route);
  if (event === 'access-changed') accessChecks.set(key, {});
  if (event === 'revoked') accessChecks.delete(key);
  if (event !== 'committed') {
    for (const cache of [versions, progress]) {
      for (const [key, cached] of cache) {
        if (cached.scope.principal === route.principal && cached.scope.conversationId === route.conversationId) forgetObservation(cache, key);
      }
    }
  }
  const owner = entries.get(key)?.owner;
  if (event === 'committed') owner?.observeCommittedTurn();
  else if (event === 'reset' || event === 'access-changed') owner?.resetHistory();
  else owner?.revoke();
}
