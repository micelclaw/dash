import { api } from '@/services/api';
import type { ClawWebSocket } from '@/services/websocket';
import type { ChatSendScope } from './chat-send-contract';

type Scope = Pick<ChatSendScope, 'principal' | 'conversationId' | 'sessionId'>;
type Resource = 'processes' | 'progress' | 'pull-requests';
export type ChatPullRequestSnapshot = {
  status: 'ready' | 'rate-limited' | 'unavailable';
  discardPrevious?: true;
  count?: number;
  rows: { owner: string; repo: string; number: number; url: string; title: string;
    state?: 'open' | 'draft' | 'merged' | 'closed'; additions?: number; deletions?: number; changedFiles?: number; headSha?: string;
    branch?: string; author?: { login: string };
    checks?: { state: 'pending' | 'passing' | 'failing'; passed: number; failed: number; skipped: number; running: number } }[];
};
type WorkspaceListener = (snapshot?: ChatPullRequestSnapshot) => void;
const targetKey = (conversationId: string, sessionId: string, resource: Resource) => JSON.stringify([conversationId, sessionId, resource]);
const readKey = (scope: Scope) => JSON.stringify([scope.principal, scope.conversationId, scope.sessionId]);

function createObserver(client: ClawWebSocket) {
  const targets = new Map<string, { scope: Scope; resource: Resource; listeners: Set<WorkspaceListener>; snapshot?: ChatPullRequestSnapshot }>();
  let unsubscribe: (() => void) | undefined;
  let pending = false;
  const publish = () => {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      client.send('chat.workspace.watch', { targets: [...targets.values()].slice(-16).map(({ scope, resource }) => ({
        conversation_id: scope.conversationId, session_id: scope.sessionId, resource,
      })) });
    });
  };
  return {
    retain(scope: Scope, resource: Resource, listener: WorkspaceListener) {
      const key = targetKey(scope.conversationId, scope.sessionId, resource);
      const entry = targets.get(key) ?? { scope, resource, listeners: new Set<WorkspaceListener>() };
      if (!unsubscribe) {
        const offInvalidation = client.on('chat.workspace.invalidate', ({ data }) => {
          if (typeof data.conversation_id !== 'string' || typeof data.session_id !== 'string' ||
              (data.resource !== 'processes' && data.resource !== 'progress')) return;
          const current = targets.get(targetKey(data.conversation_id, data.session_id, data.resource));
          if (!current) return;
          // A notification must reread from the server even if an earlier read is still loading.
          if (current.resource === 'processes') invalidateSessionProcessesRead(current.scope);
          current.listeners.forEach(notify => notify());
        });
        const offPullRequests = client.on('chat.workspace.pull-requests', ({ data }) => {
          if (typeof data.conversation_id !== 'string' || typeof data.session_id !== 'string' || data.resource !== 'pull-requests') return;
          const snapshot = data.snapshot as ChatPullRequestSnapshot | undefined;
          if (!snapshot || !Array.isArray(snapshot.rows)) return;
          const current = targets.get(targetKey(data.conversation_id, data.session_id, data.resource));
          if (!current) return;
          const previous = current.snapshot;
          current.snapshot = previous && snapshot.status !== 'ready' && !snapshot.discardPrevious && !snapshot.rows.length
            ? { ...previous, status: snapshot.status } : snapshot;
          current.listeners.forEach(notify => notify(current.snapshot));
        });
        unsubscribe = () => { offInvalidation(); offPullRequests(); };
      }
      if (!targets.has(key)) { targets.set(key, entry); publish(); }
      entry.listeners.add(listener);
      if (entry.snapshot) listener(entry.snapshot);
      return () => {
        if (!entry.listeners.delete(listener) || entry.listeners.size) return;
        targets.delete(key);
        publish();
        if (!targets.size) { unsubscribe?.(); unsubscribe = undefined; }
      };
    },
  };
}

const observers = new WeakMap<ClawWebSocket, ReturnType<typeof createObserver>>();

export function retainChatWorkspaceWatch(client: ClawWebSocket, scope: Scope, resource: Resource, listener: WorkspaceListener) {
  const observer = observers.get(client) ?? createObserver(client);
  observers.set(client, observer);
  return observer.retain(scope, resource, listener);
}

type ProcessRead = { readers: number; controller: AbortController; result: Promise<unknown> };
const reads = new Map<string, ProcessRead>();

export function invalidateSessionProcessesRead(scope: Scope) {
  reads.delete(readKey(scope));
}

/** A divided pane can share an in-flight read. Losing one consumer keeps the other alive. */
export async function readSessionProcesses<T extends { session_id: string }>(scope: Scope, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  const key = readKey(scope);
  let read = reads.get(key);
  if (!read) {
    const controller = new AbortController();
    const result = api.get<{ data: T }>(`/conversations/threads/${encodeURIComponent(scope.conversationId)}/processes`,
      { session_id: scope.sessionId }, { signal: controller.signal }).then(({ data }) => data);
    read = { controller, result, readers: 0 };
    reads.set(key, read);
  }
  const current = read;
  current.readers++;
  const release = () => {
    signal.removeEventListener('abort', release);
    if (--current.readers === 0) {
      if (reads.get(key) === current) reads.delete(key);
      current.controller.abort();
    }
  };
  signal.addEventListener('abort', release, { once: true });
  try {
    const data = await current.result as T;
    signal.throwIfAborted();
    return data;
  } finally {
    if (!signal.aborted) release();
  }
}
