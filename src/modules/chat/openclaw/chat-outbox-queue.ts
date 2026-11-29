/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-outbox-queue, chat-queue-order and outbox-store-projection.
 */
import { captureChatWorkContext, type ChatWorkContext } from './chat-work-context.ts';
import { sameChatSendScope, type ChatQueueItem, type ChatSendScope } from './chat-send-contract.ts';

export type QueuedChatTurn = { item: ChatQueueItem; state: 'queued' | 'pending' | 'held';
  requiresWorkContext?: true; workContextUnavailable?: true };
const empty: readonly QueuedChatTurn[] = Object.freeze([]);
const storageKey = (scope: ChatSendScope) => `micelclaw.chat.outbox:${JSON.stringify([
  scope.principal, scope.conversationId, scope.sessionKey, scope.sessionId,
])}`;

function restoreWorkContext(value: unknown): ChatWorkContext | undefined {
  if (!value || typeof value !== 'object' || !('page' in value) || typeof value.page !== 'string') return;
  const detail = 'detail' in value ? value.detail : undefined;
  if (detail !== undefined && (!detail || typeof detail !== 'object' || Array.isArray(detail))) return;
  try {
    const snapshot = captureChatWorkContext(value as ChatWorkContext);
    if (snapshot.page) return snapshot;
  } catch { /* A damaged snapshot must not grant delivery. */ }
}

export function createChatTurnQueue(store?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  const lanes = new Map<string, readonly QueuedChatTurn[]>();
  const edits = new Map<string, string>();
  const listeners = new Set<() => void>();

  function read(scope: ChatSendScope): readonly QueuedChatTurn[] {
    const key = storageKey(scope);
    const cached = lanes.get(key);
    if (cached) return cached;
    let restored = empty;
    try {
      const value: unknown = JSON.parse(store?.getItem(key) ?? 'null');
      if (Array.isArray(value)) restored = value.flatMap(record => {
        const item = record?.item as ChatQueueItem | undefined;
        if (!item?.scope || !sameChatSendScope(item.scope, scope) || typeof item.id !== 'string' ||
          !/^[\da-f-]{36}$/iu.test(item.id) || typeof item.text !== 'string' || !Number.isFinite(item.createdAt) ||
          item.action !== 'queue' || /^\s*\//u.test(item.text)) return [];
        if (item.attachments?.some(file => !file || typeof file.id !== 'string' || typeof file.filepath !== 'string')) return [];
        const workContext = restoreWorkContext(item.workContext);
        const required = record.requiresWorkContext === true || Object.hasOwn(item, 'workContext');
        const unavailable = record.workContextUnavailable === true || required && !workContext;
        const restoredItem = { ...item, scope, workContext };
        // A reload is not permission to resend an uncertain delivery.
        return [{ item: restoredItem, state: record.state === 'pending' ? 'pending' as const : 'held' as const,
          ...(required && { requiresWorkContext: true as const }),
          ...(unavailable && { workContextUnavailable: true as const }) }];
      });
    } catch { /* local data cannot grant delivery */ }
    lanes.set(key, restored);
    return restored;
  }

  function publish(scope: ChatSendScope, rows: readonly QueuedChatTurn[]) {
    const key = storageKey(scope);
    try {
      if (!rows.length) store?.removeItem(key);
      else store?.setItem(key, JSON.stringify(rows));
    } catch { /* a queue can still be used by the connected owner */ }
    lanes.set(key, rows.length ? rows : empty);
    listeners.forEach(listener => listener());
  }

  return {
    read,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    enqueue(scope: ChatSendScope, item: ChatQueueItem) {
      if (!sameChatSendScope(scope, item.scope) || item.action !== 'queue' || read(scope).some(row => row.item.id === item.id)) return false;
      publish(scope, [...read(scope), { item, state: 'queued',
        ...(item.workContext && { requiresWorkContext: true as const }) }]);
      return true;
    },
    replace(scope: ChatSendScope, item: ChatQueueItem) {
      const existing = read(scope).find(row => row.item.id === item.id && row.state !== 'pending');
      if (!existing || !sameChatSendScope(scope, item.scope)) return false;
      const updated = { ...existing.item, text: item.text, attachments: item.attachments };
      publish(scope, read(scope).map(row => row === existing ? { ...row, item: updated } : row));
      return true;
    },
    remove(scope: ChatSendScope, id: string, confirmed = false) {
      const rows = read(scope);
      if (!confirmed && edits.get(storageKey(scope)) === id) return false;
      if (!rows.some(row => row.item.id === id && (confirmed || row.state !== 'pending'))) return false;
      publish(scope, rows.filter(row => row.item.id !== id));
      return true;
    },
    move(scope: ChatSendScope, id: string, step: -1 | 1) {
      const rows = read(scope);
      const index = rows.findIndex(row => row.item.id === id);
      const source = rows[index];
      const other = rows[index + step];
      if (!source || !other || source.state === 'pending' || other.state === 'pending') return false;
      const editing = edits.get(storageKey(scope));
      if (editing === source.item.id || editing === other.item.id) return false;
      const arranged = [...rows];
      [arranged[index], arranged[index + step]] = [other, source];
      publish(scope, arranged);
      return true;
    },
    beginEdit(scope: ChatSendScope, id: string) {
      const key = storageKey(scope);
      if (edits.has(key) || !read(scope).some(row => row.item.id === id && row.state !== 'pending')) return false;
      edits.set(key, id);
      return true;
    },
    endEdit(scope: ChatSendScope, id: string) {
      const key = storageKey(scope);
      if (edits.get(key) === id) edits.delete(key);
    },
    hasEdit(principal: string, conversationId: string) {
      for (const [key, id] of edits) {
        const scope = lanes.get(key)?.find(row => row.item.id === id)?.item.scope;
        if (scope?.principal === principal && scope.conversationId === conversationId) return true;
      }
      return false;
    },
    drain(scope: ChatSendScope, dispatch: (item: ChatQueueItem) => boolean, manually = false) {
      const rows = read(scope);
      const item = rows[0];
      if (!item || item.workContextUnavailable || edits.get(storageKey(scope)) === item.item.id ||
          item.state !== 'queued' && !(manually && item.state === 'held')) return false;
      // Mark the exact input pending before attempting transport. A new pane
      // cannot start it twice, even if the receipt arrives after navigation.
      publish(scope, [{ ...item, state: 'pending' }, ...rows.slice(1)]);
      if (dispatch(item.item)) return true;
      publish(scope, [{ ...item, state: 'held' }, ...rows.slice(1)]);
      return false;
    },
    hold(scope: ChatSendScope, id: string, retryId = id) {
      const rows = read(scope);
      if (rows.some(row => row.item.id === id && row.state !== 'held')) {
        publish(scope, rows.map(row => row.item.id === id ? { ...row, item: { ...row.item, id: retryId }, state: 'held' } : row));
      }
    },
    forget(scope: ChatSendScope) { edits.delete(storageKey(scope)); publish(scope, empty); },
    clearMemory() { edits.clear(); lanes.clear(); listeners.forEach(listener => listener()); },
  };
}
