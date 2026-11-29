/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-outbox-queue, chat-queue-order and outbox-store-projection.
 */
import { captureChatWorkContext, type ChatWorkContext } from './chat-work-context.ts';
import { sameChatSendScope, type ChatQueueItem, type ChatSendScope } from './chat-send-contract.ts';

export type QueuedChatTurn = { item: ChatQueueItem; state: 'queued' | 'pending' | 'held';
  requiresWorkContext?: true; workContextUnavailable?: true; requiredAttachmentCount?: number; attachmentsUnavailable?: true };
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

type StoredAttachment = NonNullable<ChatQueueItem['attachments']>[number];

function isStoredAttachment(value: unknown): value is StoredAttachment {
  if (!value || typeof value !== 'object') return false;
  const file = value as Partial<StoredAttachment>;
  return typeof file.id === 'string' && Boolean(file.id) && typeof file.filepath === 'string' && Boolean(file.filepath) &&
    typeof file.filename === 'string' && typeof file.mime_type === 'string' &&
    typeof file.size_bytes === 'number' && Number.isFinite(file.size_bytes) && file.size_bytes >= 0;
}

export function createChatTurnQueue(
  store?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  onStorageFailure?: (operation: 'read' | 'write') => void,
) {
  const lanes = new Map<string, readonly QueuedChatTurn[]>();
  const edits = new Map<string, string>();
  const listeners = new Set<() => void>();

  function readLane(scope: ChatSendScope): readonly QueuedChatTurn[] | undefined {
    const key = storageKey(scope);
    const cached = lanes.get(key);
    if (cached) return cached;
    const restored: QueuedChatTurn[] = [];
    try {
      const raw = store?.getItem(key);
      const value: unknown = raw == null ? [] : JSON.parse(raw);
      if (!Array.isArray(value)) return;
      const ids = new Set<string>();
      for (const record of value) {
        const item = record?.item as ChatQueueItem | undefined;
        // Skipping an unreadable row would expose later messages for dispatch
        // and overwrite the skipped data on the next successful local edit.
        if (!item?.scope || !sameChatSendScope(item.scope, scope) || typeof item.id !== 'string' ||
          !/^[\da-f-]{36}$/iu.test(item.id) || typeof item.text !== 'string' || !Number.isFinite(item.createdAt) ||
          item.action !== 'queue' || /^\s*\//u.test(item.text) || ids.has(item.id) ||
          (record.state !== 'queued' && record.state !== 'pending' && record.state !== 'held')) return;
        ids.add(item.id);
        const storedAttachments = Array.isArray(item.attachments) ? item.attachments : [];
        const attachments = storedAttachments.filter(isStoredAttachment);
        const attachmentCount = Number.isSafeInteger(record.requiredAttachmentCount) && record.requiredAttachmentCount > 0
          ? record.requiredAttachmentCount : storedAttachments.length;
        const attachmentsUnavailable = record.attachmentsUnavailable === true ||
          (item.attachments !== undefined && !Array.isArray(item.attachments)) ||
          attachments.length !== storedAttachments.length || attachments.length !== attachmentCount;
        const workContext = restoreWorkContext(item.workContext);
        const required = record.requiresWorkContext === true || Object.hasOwn(item, 'workContext');
        const unavailable = record.workContextUnavailable === true || required && !workContext;
        const restoredItem = { ...item, scope, workContext, attachments: attachments.length ? attachments : undefined };
        // A reload is not permission to resend an uncertain delivery.
        restored.push({ item: restoredItem, state: record.state === 'pending' ? 'pending' : 'held',
          ...(required && { requiresWorkContext: true as const }),
          ...(unavailable && { workContextUnavailable: true as const }),
          ...(attachmentCount > 0 && { requiredAttachmentCount: attachmentCount }),
          ...(attachmentsUnavailable && { attachmentsUnavailable: true as const }) });
      }
    } catch { return undefined; }
    lanes.set(key, restored);
    return restored;
  }

  function readForUpdate(scope: ChatSendScope) {
    const rows = readLane(scope);
    if (!rows) onStorageFailure?.('read');
    return rows;
  }

  function publish(scope: ChatSendScope, rows: readonly QueuedChatTurn[], forget = false) {
    const key = storageKey(scope);
    try {
      if (!rows.length) store?.removeItem(key);
      else store?.setItem(key, JSON.stringify(rows));
    } catch {
      if (!forget) {
        onStorageFailure?.('write');
        return false;
      }
    }
    lanes.set(key, rows.length ? rows : empty);
    listeners.forEach(listener => listener());
    return true;
  }

  return {
    read: (scope: ChatSendScope) => readLane(scope) ?? empty,
    isReadable: (scope: ChatSendScope) => readLane(scope) !== undefined,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    enqueue(scope: ChatSendScope, item: ChatQueueItem) {
      if (!sameChatSendScope(scope, item.scope) || item.action !== 'queue') return false;
      const rows = readForUpdate(scope);
      if (!rows || rows.some(row => row.item.id === item.id)) return false;
      return publish(scope, [...rows, { item, state: 'queued',
        ...(item.workContext && { requiresWorkContext: true as const }),
        ...(item.attachments?.length && { requiredAttachmentCount: item.attachments.length }) }]);
    },
    replace(scope: ChatSendScope, item: ChatQueueItem) {
      if (!sameChatSendScope(scope, item.scope)) return false;
      const rows = readForUpdate(scope);
      const existing = rows?.find(row => row.item.id === item.id && row.state !== 'pending');
      if (!rows || !existing) return false;
      const updated = { ...existing.item, text: item.text, attachments: item.attachments };
      return publish(scope, rows.map(row => row === existing ? { ...row, item: updated,
        requiredAttachmentCount: row.attachmentsUnavailable ? row.requiredAttachmentCount : item.attachments?.length || undefined,
      } : row));
    },
    remove(scope: ChatSendScope, id: string, confirmed = false) {
      const rows = readForUpdate(scope);
      if (!rows) return false;
      if (!confirmed && edits.get(storageKey(scope)) === id) return false;
      if (!rows.some(row => row.item.id === id && (confirmed || row.state !== 'pending'))) return false;
      return publish(scope, rows.filter(row => row.item.id !== id));
    },
    move(scope: ChatSendScope, id: string, step: -1 | 1) {
      const rows = readForUpdate(scope);
      if (!rows) return false;
      const index = rows.findIndex(row => row.item.id === id);
      const source = rows[index];
      const other = rows[index + step];
      if (!source || !other || source.state === 'pending' || other.state === 'pending') return false;
      const editing = edits.get(storageKey(scope));
      if (editing === source.item.id || editing === other.item.id) return false;
      const arranged = [...rows];
      [arranged[index], arranged[index + step]] = [other, source];
      return publish(scope, arranged);
    },
    beginEdit(scope: ChatSendScope, id: string) {
      const key = storageKey(scope);
      if (edits.has(key) || !readForUpdate(scope)?.some(row => row.item.id === id && row.state !== 'pending')) return false;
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
      const rows = readForUpdate(scope);
      if (!rows) return false;
      const item = rows[0];
      if (!item || item.workContextUnavailable || item.attachmentsUnavailable || edits.get(storageKey(scope)) === item.item.id ||
          item.state !== 'queued' && !(manually && item.state === 'held')) return false;
      // Mark the exact input pending before attempting transport. A new pane
      // cannot start it twice, even if the receipt arrives after navigation.
      if (!publish(scope, [{ ...item, state: 'pending' }, ...rows.slice(1)])) return false;
      if (dispatch(item.item)) return true;
      publish(scope, [{ ...item, state: 'held' }, ...rows.slice(1)]);
      return false;
    },
    hold(scope: ChatSendScope, id: string, retryId = id) {
      const rows = readForUpdate(scope);
      if (!rows?.some(row => row.item.id === id && row.state !== 'held')) return false;
      return publish(scope, rows.map(row => row.item.id === id ? { ...row, item: { ...row.item, id: retryId }, state: 'held' } : row));
    },
    forget(scope: ChatSendScope) { edits.delete(storageKey(scope)); publish(scope, empty, true); },
    clearMemory() { edits.clear(); lanes.clear(); listeners.forEach(listener => listener()); },
  };
}
