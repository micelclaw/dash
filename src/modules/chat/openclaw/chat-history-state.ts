/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/pages/chat/chat-history-state.ts (request custody and projection)
 */

import type { NativeChatOlderSelector, NativeChatPendingPage, NativeChatReadMarker, NativeChatStartup, NativeSessionAttention,
  readOpenClawChatPending, dismissOpenClawChatPending } from '../../../services/openclaw-react-chat.service';
import { nativeSource, oldestNativeChatMessageId, prependRetainedPrefix, prependUniqueNativeMessages } from './chat-history-message-identity.ts';

export type ChatHistoryRoute = Readonly<{ principal: string; conversationId: string }>;
type HistoryState = Readonly<{
  phase: 'idle' | 'pending-connection' | 'pending-presentation' | 'in-flight' | 'committed' | 'failed' | 'denied';
  snapshot?: NativeChatStartup;
  older?: 'loading' | 'failed';
  pending?: 'loading' | 'dismissing' | 'failed' | 'unconfirmed';
  hiddenThrough?: ReadonlySet<string>;
}>;
type HistoryRead = (conversationId: string, signal: AbortSignal) => Promise<NativeChatStartup>;
type OlderRead = (conversationId: string, boundary: NativeChatOlderSelector, signal: AbortSignal) => Promise<NativeChatStartup>;
type PendingGateway = { read: typeof readOpenClawChatPending; dismiss: typeof dismissOpenClawChatPending };

type HistoryPresentation = { connected: boolean; presented: boolean; epoch: number };

export function olderHistoryBoundary(snapshot?: NativeChatStartup): NativeChatOlderSelector | undefined {
  if (!snapshot) return;
  const { messages, olderCursor, hasMore } = snapshot.history;
  if (olderCursor) return { cursor: olderCursor, sessionId: snapshot.session_id };
  const oldest = hasMore && oldestNativeChatMessageId(messages);
  if (oldest) return { messageId: oldest, sessionId: snapshot.session_id };
}

function waitForHistoryRetry(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, 450);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted) done();
  });
}

/** A session read is valid only for the route principal and connection that began it. */
export function createChatHistoryOwner(route: ChatHistoryRoute, read: HistoryRead, readOlder?: OlderRead, pendingGateway?: PendingGateway) {
  let state: HistoryState = { phase: 'idle' };
  let presentation: HistoryPresentation = { connected: false, presented: false, epoch: 0 };
  let active: AbortController | undefined;
  let activeOlder: AbortController | undefined;
  let activePending: AbortController | undefined;
  let extended = false;
  let refreshAfterRead = false;
  let closed = false;
  let markerVersion = 0;
  let hidden: { sessionId: string; sources: ReadonlySet<string> } | undefined;
  const listeners = new Set<() => void>();

  const publish = (next: HistoryState) => {
    if (hidden && next.snapshot?.session_id !== hidden.sessionId) hidden = undefined;
    const { hiddenThrough: _previous, ...history } = next;
    state = hidden ? { ...history, hiddenThrough: hidden.sources } : history;
    for (const listener of listeners) listener();
  };

  function retire() {
    active?.abort();
    active = undefined;
    activeOlder?.abort();
    activeOlder = undefined;
    activePending?.abort();
    activePending = undefined;
  }

  function readStatus(error: unknown) {
    return typeof error === 'object' && error !== null && 'status' in error ? error.status : undefined;
  }

  function failedRead(error: unknown) {
    const status = readStatus(error);
    return status === 401 || status === 403 || status === 404;
  }

  function refresh() {
    if (closed || active || state.phase === 'denied') return;
    if (activePending || activeOlder) {
      refreshAfterRead = true;
      return;
    }
    const uncertainty = state.pending === 'unconfirmed' || state.pending === 'dismissing' ? 'unconfirmed' : undefined;
    if (!presentation.connected || !presentation.presented) {
      publish({ phase: presentation.connected ? 'pending-presentation' : 'pending-connection', snapshot: state.snapshot, pending: uncertainty });
      return;
    }
    const request = new AbortController();
    const epoch = presentation.epoch;
    const observedMarkerVersion = markerVersion;
    active = request;
    refreshAfterRead = false;
    publish({ phase: 'in-flight', snapshot: state.snapshot, pending: uncertainty });
    const ownsRequest = () => active === request && !request.signal.aborted && presentation.epoch === epoch;
    const accept = (result: NativeChatStartup) => {
      if (!ownsRequest()) return;
      active = undefined;
      const previous = state.snapshot;
      const sameScope = previous?.session_id === result.session_id && previous.session_key === result.session_key && previous.access === result.access;
      if (!sameScope) hidden = undefined;
      const snapshot = sameScope &&
        observedMarkerVersion !== markerVersion ? { ...result, session_read_marker: previous.session_read_marker,
          session_attention: previous.session_attention } : result;
      const retained = extended && sameScope
        ? prependRetainedPrefix(previous.history.messages, snapshot.history.messages) : undefined;
      if (retained && previous) {
        publish({ phase: 'committed', snapshot: { ...snapshot, history: { ...snapshot.history, messages: retained,
          hasMore: previous.history.hasMore, olderCursor: previous.history.olderCursor } } });
      } else {
        extended = false;
        publish({ phase: 'committed', snapshot });
      }
      if (refreshAfterRead) refresh();
    };
    const reject = (error: unknown) => {
      if (!ownsRequest()) return;
      active = undefined;
      const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
      if (failedRead(error)) publish({ phase: 'denied' });
      else if (code === 'NATIVE_CHAT_SESSION_UNAVAILABLE' || code === 'NATIVE_CHAT_TARGET_MISMATCH') {
        extended = false;
        publish({ phase: 'failed' });
      } else publish({ phase: 'failed', snapshot: state.snapshot, pending: uncertainty });
      if (refreshAfterRead) refresh();
    };
    void read(route.conversationId, request.signal).then(accept).catch(async (error: unknown) => {
      const status = readStatus(error);
      if (status !== 502 && status !== 503 && status !== 504) return reject(error);
      if (!ownsRequest()) return;
      await waitForHistoryRetry(request.signal);
      if (ownsRequest()) await read(route.conversationId, request.signal).then(accept).catch(reject);
    });
  }

  async function loadOlder(): Promise<boolean> {
    const snapshot = state.snapshot;
    const boundary = olderHistoryBoundary(snapshot);
    if (!snapshot || !boundary || !readOlder || closed || active || activeOlder || activePending ||
      !presentation.connected || !presentation.presented || state.phase !== 'committed') return false;
    const request = new AbortController();
    activeOlder = request;
    publish({ ...state, older: 'loading' });
    try {
      const first = await readOlder(route.conversationId, boundary, request.signal);
      if (activeOlder !== request || request.signal.aborted) return false;
      const sameSession = (page: NativeChatStartup) => page.session_id === snapshot.session_id && page.session_key === snapshot.session_key;
      if (!sameSession(first)) {
        publish({ ...state, older: 'failed' });
        return false;
      }
      const cursor = 'cursor' in boundary ? boundary.cursor : first.history.olderCursor;
      const page = 'messageId' in boundary && cursor
        ? await readOlder(route.conversationId, { cursor, sessionId: snapshot.session_id }, request.signal) : first;
      if (activeOlder !== request || request.signal.aborted) return false;
      if (!sameSession(page) || cursor !== undefined && page.history.olderCursor === cursor) {
        publish({ ...state, older: 'failed' });
        return false;
      }
      const current = state.snapshot;
      if (!current || !sameSession(current)) return false;
      extended = true;
      publish({ ...state, older: undefined, snapshot: { ...current, history: { ...current.history,
        messages: prependUniqueNativeMessages(page.history.messages, current.history.messages),
        olderCursor: page.history.olderCursor, hasMore: page.history.hasMore } } });
      return true;
    } catch (error: unknown) {
      if (activeOlder !== request || request.signal.aborted) return false;
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'NATIVE_CHAT_HISTORY_BOUNDARY_CHANGED') {
        extended = false;
        refreshAfterRead = true;
        return false;
      }
      publish(failedRead(error) ? { phase: 'denied' } : { ...state, older: 'failed' });
      return false;
    } finally {
      if (activeOlder === request) {
        activeOlder = undefined;
        if (refreshAfterRead) refresh();
      }
    }
  }

  async function changePending(inputId?: string): Promise<boolean> {
    const snapshot = state.snapshot;
    const page = snapshot?.pending_inputs;
    if (!pendingGateway || !snapshot || !page || snapshot.access !== 'owner' || snapshot.session_archived ||
      closed || active || activeOlder || activePending || state.phase !== 'committed' ||
      state.pending === 'unconfirmed' || !presentation.connected || !presentation.presented) return false;
    const before = page.next_before;
    if (inputId !== undefined && !page.items.some(item => item.id === inputId && item.state === 'cancelled' && !item.queued)) return false;
    if (inputId === undefined && before === undefined) return false;
    const scope = { conversationId: route.conversationId, sessionKey: snapshot.session_key, sessionId: snapshot.session_id };
    const request = new AbortController();
    activePending = request;
    publish({ ...state, pending: inputId === undefined ? 'loading' : 'dismissing' });
    const ownsRequest = () => activePending === request && !request.signal.aborted &&
      state.snapshot?.session_key === scope.sessionKey && state.snapshot?.session_id === scope.sessionId;
    try {
      let next: NativeChatPendingPage;
      if (inputId !== undefined) {
        await pendingGateway.dismiss(scope, inputId, request.signal);
        next = { ...page, items: page.items.filter(item => item.id !== inputId) };
        if (ownsRequest()) refreshAfterRead = true;
      } else if (before !== undefined) {
        const older = await pendingGateway.read(scope, before, request.signal);
        if (older.next_before !== undefined && older.next_before >= before) throw new Error('Invalid pending cursor');
        const unique = new Map(page.items.map(item => [item.id, item]));
        for (const item of older.items) unique.set(item.id, item);
        next = { ...older, items: [...unique.values()] };
      } else return false;
      if (!ownsRequest() || !state.snapshot) return false;
      publish({ ...state, snapshot: { ...state.snapshot, pending_inputs: next }, pending: undefined });
      return true;
    } catch (error) {
      if (!ownsRequest()) return false;
      if (inputId !== undefined) refreshAfterRead = false;
      publish(failedRead(error) ? { phase: 'denied' } : { ...state, pending: inputId === undefined ? 'failed' : 'unconfirmed' });
      return false;
    } finally {
      if (activePending === request) {
        activePending = undefined;
        if (refreshAfterRead) refresh();
      }
    }
  }

  return {
    route,
    snapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    present(next: HistoryPresentation) {
      if (closed || (next.epoch === presentation.epoch && next.connected === presentation.connected && next.presented === presentation.presented)) return;
      if (!next.connected || !next.presented || next.epoch !== presentation.epoch) retire();
      presentation = next;
      refresh();
    },
    refresh,
    loadOlder,
    loadPending: () => changePending(),
    dismissPending: (id: string) => changePending(id),
    hidePreviousMessages(sessionId: string): boolean {
      const snapshot = state.snapshot;
      if (closed || !presentation.presented || state.phase === 'denied' || snapshot?.session_id !== sessionId) return false;
      const sources = new Set(snapshot.history.messages.flatMap(message => nativeSource(message) ?? []));
      if (!sources.size) return false;
      hidden = { sessionId, sources };
      publish(state);
      return true;
    },
    showPreviousMessages() {
      if (!hidden) return;
      hidden = undefined;
      publish(state);
    },
    observeCommittedTurn() {
      if (active || activeOlder || activePending) refreshAfterRead = true;
      else if (presentation.connected && presentation.presented) refresh();
    },
    observeArchiveState(sessionKey: string, sessionId: string, archived: boolean) {
      const snapshot = state.snapshot;
      if (closed || snapshot?.session_id !== sessionId || snapshot.session_key !== sessionKey) return;
      retire();
      publish({ phase: 'committed', snapshot: { ...snapshot, session_archived: archived } });
      refresh();
    },
    observeReadMarker(sessionKey: string, sessionId: string, marker: NativeChatReadMarker, attention?: NativeSessionAttention | null) {
      const snapshot = state.snapshot;
      if (closed || snapshot?.session_id !== sessionId || snapshot.session_key !== sessionKey) return;
      markerVersion++;
      publish({ ...state, snapshot: { ...snapshot, session_read_marker: marker,
        ...(attention !== undefined && { session_attention: attention ?? undefined }) } });
    },
    resetHistory() {
      if (closed || state.phase === 'denied') return;
      retire();
      extended = false;
      publish({ phase: 'idle' });
      refresh();
    },
    confirmRestoredAccess(snapshot: NativeChatStartup) {
      if (closed) return;
      retire();
      extended = false;
      refreshAfterRead = false;
      publish({ phase: 'committed', snapshot });
    },
    revoke() {
      retire();
      publish({ phase: 'denied' });
    },
    dispose() {
      closed = true;
      retire();
      publish({ phase: 'idle' });
      listeners.clear();
    },
  };
}
