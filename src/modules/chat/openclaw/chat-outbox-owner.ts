/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-outbox-owner.ts and chat-send-delivery.ts.
 */
import { api } from '@/services/api';
import { toast } from 'sonner';
import { chatDraftKey, confirmChatDraft, readChatDraft, restoreRejectedChatDraft, writeChatDraft,
  type ChatDraft, type ChatDraftSubmission } from '@/lib/chat-composer-draft';
import { useAuthStore } from '@/stores/auth.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { useProfileStore } from '@/stores/profile.store';
import { useChatStore } from '@/stores/chat.store';
import { captureOrdinaryChatSend, type ChatQueueItem, type ChatSendScope } from './chat-send-contract';
import { createChatOutboxAdmissions, projectChatReceipt, runtimeChangedNotice } from './chat-outbox-admissions';
import { createChatTurnQueue } from './chat-outbox-queue';
import type { ChatWorkContext } from './chat-work-context';
import type { ChatAttachment } from '@/types/chat';
import { permitsChatSendAfterAccessChange } from './chat-history-registry';

const scopes = new Map<string, ChatSendScope>();
const pendingPrefix = 'micelclaw.chat.pending:';
const pendingKey = (scope: ChatSendScope) => `${pendingPrefix}${JSON.stringify([
  scope.principal, scope.conversationId, scope.sessionKey, scope.sessionId,
])}`;

type PendingSubmission = { id: string; status: boolean; goal?: { objective: string; issuedAt: number } };
function readPending(scope: ChatSendScope): PendingSubmission | undefined {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(pendingKey(scope)) ?? 'null');
    if (saved && typeof saved === 'object' && 'id' in saved && typeof saved.id === 'string' &&
        /^[0-9a-f-]{36}$/iu.test(saved.id) && 'status' in saved && typeof saved.status === 'boolean') {
      const goal = 'goal' in saved ? saved.goal as Partial<NonNullable<PendingSubmission['goal']>> | null : null;
      return { id: saved.id, status: saved.status,
        ...(!saved.status && goal && typeof goal.objective === 'string' && goal.objective.trim() && goal.objective.length <= 16000 &&
          typeof goal.issuedAt === 'number' && Number.isSafeInteger(goal.issuedAt) && goal.issuedAt > 0 && { goal: {
            objective: goal.objective, issuedAt: goal.issuedAt,
          } }) };
    }
  } catch { /* Session storage can be unavailable. */ }
}

function forgetPending(item: ChatQueueItem) {
  try {
    if (readPending(item.scope)?.id === item.id) sessionStorage.removeItem(pendingKey(item.scope));
  } catch { /* In-memory delivery still settles. */ }
}

function reservePending(item: ChatQueueItem): boolean {
  try {
    const key = pendingKey(item.scope);
    if (sessionStorage.getItem(key) !== null) {
      toast.error('Todavía hay un envío por comprobar en esta conversación.');
      return false;
    }
    const pending: PendingSubmission = { id: item.id, status: item.goalIssuedAt === undefined && item.text.trim() === '/status',
      ...(item.goalIssuedAt !== undefined && { goal: { objective: item.text, issuedAt: item.goalIssuedAt } }) };
    sessionStorage.setItem(key, JSON.stringify(pending));
    return true;
  } catch {
    toast.error('No se pudo guardar el intento de envío. El borrador se conserva.');
    return false;
  }
}

export const nativeChatQueue = createChatTurnQueue(typeof window === 'undefined' ? undefined : {
  getItem: key => sessionStorage.getItem(key),
  setItem: (key, value) => sessionStorage.setItem(key, value),
  removeItem: key => sessionStorage.removeItem(key),
}, operation => toast.error(operation === 'read'
  ? 'No se pudo consultar la cola de mensajes.' : 'No se pudo guardar la cola de mensajes.'));
function applyQueuedReceipt(item: ChatQueueItem, state: 'admitted' | 'rejected') {
  if (item.action !== 'queue') return false;
  return state === 'admitted' ? nativeChatQueue.remove(item.scope, item.id, true)
    : nativeChatQueue.hold(item.scope, item.id, crypto.randomUUID());
}

export const nativeChatOutbox = createChatOutboxAdmissions({
  deadlineMs: 10000,
  reserve: reservePending,
  onSettled: forgetPending,
  onAdmitted(item) {
    const actor = useAuthStore.getState().user;
    if (actor && item.scope.principal === currentPrincipal()) {
      confirmChatDraft(actor.id, item.scope.conversationId, item.id, item.scope.sessionId);
      applyQueuedReceipt(item, 'admitted');
    }
  },
  onRejected(item) {
    const actor = useAuthStore.getState().user;
    if (!actor || !authorizedScope(item.scope)) return;
    restoreRejectedChatDraft(actor.id, item.scope.conversationId, item.id, item.scope.sessionId);
    applyQueuedReceipt(item, 'rejected');
    scopes.delete(item.id);
  },
  onRecoveredTerminal(item, admission) {
    const { scope } = item;
    const stream = useChatStore.getState().streams.get(scope.conversationId);
    // The receipt closes its own run. An independently started run keeps the queue parked.
    if (stream && (stream.nativeSessionId !== scope.sessionId || stream.gatewayRunId !== admission.runId)) return;
    dispatchNextNativeTurn(scope);
  },
  send: item => useWebSocketStore.getState().send('chat.send', {
    conversation_id: item.scope.conversationId,
    expected_native_session_id: item.scope.sessionId,
    ...(item.scope.initialAgent && { agent: item.scope.initialAgent }),
    client_temp_id: item.id,
    message: item.text,
    ...(item.goalIssuedAt !== undefined && { goal_start: { session_id: item.scope.sessionId, issued_at_ms: item.goalIssuedAt } }),
    erp_profile_id: item.erpProfileId,
    ...(item.attachments && { attachments: item.attachments }),
    ...(item.workContext && { context: {
      module: item.workContext.page,
      active_item: item.workContext.file || item.workContext.title ? {
        id: item.workContext.file, title: item.workContext.title,
      } : null,
      ...(item.workContext.detail || item.workContext.selection ? {
        editor_context: { ...item.workContext.detail, selection: item.workContext.selection },
      } : {}),
    } }),
  }).accepted,
  async readReceipt(item, signal) {
    const result = await api.get<{
      data?: Array<{ role?: string; metadata?: { native_command?: string; native_context_free_submission_id?: string } }>;
      meta?: { submission?: { id: string; admission?: unknown; terminal?: unknown; rejection?: unknown } };
    }>(
      `/conversations/threads/${encodeURIComponent(item.scope.conversationId)}`,
      { limit: 12, submission: item.id }, { signal, timeout: 8000 },
    );
    const statusCompleted = item.goalIssuedAt === undefined && item.text.trim() === '/status' && result.data?.some(row =>
      row.role === 'assistant' && row.metadata?.native_command === 'status' &&
      row.metadata.native_context_free_submission_id === item.id) === true;
    return projectChatReceipt(item, result.meta?.submission, statusCompleted);
  },
});

function currentPrincipal() {
  const { user, sessionGeneration, logoutState } = useAuthStore.getState();
  return logoutState === 'idle' && user ? `${user.id}:${sessionGeneration}` : undefined;
}

function authorizedScope(scope: ChatSendScope) {
  return scope.principal === currentPrincipal() && !useChatWorkspaceStore.getState().byConversation[scope.conversationId]?.revoked &&
    permitsChatSendAfterAccessChange(scope);
}

function submitItem(item: ChatQueueItem, scope: ChatSendScope, draft?: ChatDraft) {
  if (!nativeChatQueue.isReadable(scope)) {
    toast.error('No se pudo consultar la cola de mensajes. El borrador se conserva.');
    return false;
  }
  const previous = nativeChatOutbox.snapshot(scope);
  const actorId = useAuthStore.getState().user?.id;
  const draftKey = draft && actorId ? chatDraftKey(actorId, scope.conversationId, '') : undefined;
  let persisted = false;
  const persistDraft = draft && draftKey ? ({ id, createdAt }: ChatQueueItem) => {
    persisted = writeChatDraft(draftKey, { ...draft, submission: {
      id, text: draft.text, files: draft.files.map(file => file.id), startedAt: createdAt, nativeSessionId: scope.sessionId,
    } });
    if (!persisted) toast.error('No se pudo guardar el intento de envío. El borrador se conserva.');
    return persisted;
  } : undefined;
  scopes.set(item.id, scope);
  if (nativeChatOutbox.begin(item, scope, persistDraft)) {
    if (previous && previous.item.id !== item.id) scopes.delete(previous.item.id);
    return true;
  }
  if (persisted && actorId) restoreRejectedChatDraft(actorId, scope.conversationId, item.id, scope.sessionId);
  scopes.delete(item.id);
  return false;
}

export function submitNativeTurn(scope: ChatSendScope, text: string, getWorkContext?: () => ChatWorkContext | undefined,
  draft?: ChatDraft) {
  if (!authorizedScope(scope)) return;
  const attachments = draft?.files;
  if ((!text.trim() && !attachments?.length) || /^\s*\//u.test(text) && (text.trim() !== '/status' || attachments?.length)) return;
  const item = captureOrdinaryChatSend({ getWorkContext }, scope, {
    id: crypto.randomUUID(), text, action: 'send', createdAt: Date.now(), ordinary: text.trim() !== '/status',
    erpProfileId: useProfileStore.getState().activeProfileId,
    attachments,
  });
  if (!item) return;
  if (submitItem(item, scope, draft)) return item.id;
}

export function queueNativeTurn(scope: ChatSendScope, text: string, getWorkContext?: () => ChatWorkContext | undefined,
  attachments?: readonly ChatAttachment[], editId?: string) {
  if (!authorizedScope(scope) || (!text.trim() && !attachments?.length) || /^\s*\//u.test(text)) return false;
  const original = editId ? nativeChatQueue.read(scope).find(row => row.item.id === editId)?.item : undefined;
  if (editId && !original) return false;
  const item = captureOrdinaryChatSend({ getWorkContext }, scope, { id: original?.id ?? crypto.randomUUID(), text, action: 'queue',
    createdAt: original?.createdAt ?? Date.now(), ordinary: true, editedItem: original,
    erpProfileId: useProfileStore.getState().activeProfileId, attachments });
  if (!item) return false;
  return editId ? nativeChatQueue.replace(scope, item) : nativeChatQueue.enqueue(scope, item);
}

export function dispatchNextNativeTurn(scope: ChatSendScope, manually = false) {
  if (!authorizedScope(scope) || useWebSocketStore.getState().status !== 'connected') return false;
  const current = nativeChatOutbox.snapshot(scope);
  const streaming = useChatStore.getState().streams.get(scope.conversationId);
  if (current && current.state !== 'rejected' && !(current.state === 'admitted' && current.terminal)) return false;
  if (!manually && current?.terminalAllowsQueue === false) return false;
  if (manually && streaming?.nativeSessionId === scope.sessionId) return false;
  return nativeChatQueue.drain(scope, item => submitItem(item, scope), manually);
}

export async function reconcileQueuedNativeTurn(scope: ChatSendScope, id: string) {
  if (!authorizedScope(scope)) return false;
  const queued = nativeChatQueue.read(scope).find(row => row.item.id === id && row.state === 'pending');
  if (!queued) return false;
  const delivery = nativeChatOutbox.snapshot(scope);
  if (delivery?.item.id === id && (delivery.state === 'admitted' || delivery.state === 'rejected')) {
    const updated = applyQueuedReceipt(delivery.item, delivery.state);
    return delivery.state === 'rejected' || delivery.terminal ? updated : await nativeChatOutbox.reconcile(scope) || updated;
  }
  if (nativeChatOutbox.restore(queued.item, scope)) scopes.set(id, scope);
  if (nativeChatOutbox.snapshot(scope)?.item.id !== id) return false;
  return nativeChatOutbox.reconcile(scope);
}

export function submitNativeStatus(scope: ChatSendScope) {
  return Boolean(submitNativeTurn(scope, '/status'));
}

export function submitNativeGoal(scope: ChatSendScope, objective: string, getWorkContext: () => ChatWorkContext | undefined) {
  if (!authorizedScope(scope) || scope.initialAgent || !objective.trim() || objective.length > 16000) return { reason: 'unavailable' } as const;
  const now = Date.now();
  const item = captureOrdinaryChatSend({ getWorkContext }, scope, { id: crypto.randomUUID(), text: objective.trim(),
    action: 'send', createdAt: now, ordinary: true });
  if (!item) return { reason: 'unavailable' } as const;
  const context = item.workContext;
  // 11.7 only admits a literal Goal start with no resource context.
  if (context && (context.page !== 'chat' || context.file || context.title || context.selection || context.detail)) {
    return { reason: 'context' } as const;
  }
  return submitItem({ ...item, goalIssuedAt: now }, scope) ? { id: item.id } as const : { reason: 'unavailable' } as const;
}

export async function recoverNativeChatSubmission(scope: ChatSendScope, draft: ChatDraftSubmission) {
  const actor = useAuthStore.getState().user;
  if (!actor || !authorizedScope(scope) || draft.nativeSessionId !== scope.sessionId) return false;
  const current = nativeChatOutbox.snapshot(scope);
  if (current?.state === 'rejected' && current.item.id === draft.id) {
    return restoreRejectedChatDraft(actor.id, scope.conversationId, draft.id, scope.sessionId);
  }
  if (current?.state === 'admitted' && current.item.id === draft.id) {
    const cleaned = confirmChatDraft(actor.id, scope.conversationId, draft.id, scope.sessionId);
    return current.terminal ? cleaned : await nativeChatOutbox.reconcile(scope) || cleaned;
  }
  const item = captureOrdinaryChatSend({}, scope, { id: draft.id, text: draft.text, action: 'send',
    createdAt: draft.startedAt, ordinary: false });
  if (!item) return false;
  if (nativeChatOutbox.restore(item, scope)) scopes.set(item.id, scope);
  if (nativeChatOutbox.snapshot(scope)?.item.id !== item.id) return false;
  return nativeChatOutbox.reconcile(scope);
}

export function observePendingNativeTurn(scope: ChatSendScope) {
  const actor = useAuthStore.getState().user;
  if (!actor || !authorizedScope(scope)) return;
  const delivery = nativeChatOutbox.snapshot(scope);
  if (delivery) {
    if (delivery.state === 'admitted' || delivery.state === 'rejected') applyQueuedReceipt(delivery.item, delivery.state);
    if (delivery.state === 'rejected') {
      restoreRejectedChatDraft(actor.id, scope.conversationId, delivery.item.id, scope.sessionId);
      return;
    }
    if (delivery.state === 'admitted') confirmChatDraft(actor.id, scope.conversationId, delivery.item.id, scope.sessionId);
    void nativeChatOutbox.reconcile(scope);
    return;
  }
  const pending = readPending(scope);
  if (!pending) {
    const queued = nativeChatQueue.read(scope)[0];
    if (queued?.state === 'pending') {
      void reconcileQueuedNativeTurn(scope, queued.item.id);
      return;
    }
    const draft = readChatDraft(chatDraftKey(actor.id, scope.conversationId, '')).submission;
    if (draft) void recoverNativeChatSubmission(scope, draft);
    return;
  }
  const row = nativeChatQueue.read(scope).find(row => row.state === 'pending' && row.item.id === pending.id);
  const recovered = captureOrdinaryChatSend({}, scope, { id: pending.id, text: pending.goal?.objective ?? (pending.status ? '/status' : ''),
    action: 'send', createdAt: pending.goal?.issuedAt ?? 0, ordinary: false });
  const item = row?.item ?? (recovered && pending.goal ? { ...recovered, goalIssuedAt: pending.goal.issuedAt } : recovered);
  if (item && nativeChatOutbox.restore(item, scope)) {
    scopes.set(item.id, scope);
    void nativeChatOutbox.reconcile(scope);
  }
}

export function observeNativeChatSubmission(event: string, data: Record<string, unknown>) {
  const { client_temp_id: id, conversation_id: conversation } = data;
  if (event === 'chat.stream.cancellation' && data.status === 'confirmed' && typeof conversation === 'string') {
    const stream = useChatStore.getState().streams.get(conversation);
    if (!stream || !stream.runId || stream.runId !== data.run_id || !stream.nativeSessionId || !stream.gatewayRunId ||
        data.native_session_id !== undefined && data.native_session_id !== stream.nativeSessionId) return;
    for (const [submission, scope] of scopes) {
      if (scope.principal !== currentPrincipal() || scope.conversationId !== conversation || scope.sessionId !== stream.nativeSessionId) continue;
      const current = nativeChatOutbox.snapshot(scope);
      if (current?.state === 'admitted' && current.admission.runId === stream.gatewayRunId) {
        if (nativeChatOutbox.observeTerminal(scope, submission, stream.runId, { gatewayRunId: stream.gatewayRunId })) {
          dispatchNextNativeTurn(scope);
        }
      }
    }
    return;
  }
  const scope = typeof id === 'string' ? scopes.get(id) : undefined;
  if (!scope || scope.principal !== currentPrincipal() || conversation !== scope.conversationId || typeof id !== 'string') return;
  if (event === 'chat.stream.admitted' && nativeChatOutbox.observeReceipt(scope, data) && nativeChatOutbox.snapshot(scope)?.terminal) {
    dispatchNextNativeTurn(scope);
  }
  if (event === 'chat.stream.error' && data.submission_rejected === true) {
    const detail = data.error_type === 'CHAT_OFFICE_SELECTION_CHANGED'
      ? 'La selección de Office cambió o ya no tienes acceso. Selecciona el texto otra vez antes de enviar.'
      : data.error_type === 'native_session_changed' ? 'La sesión cambió. Vuelve a abrir la conversación antes de enviar.'
        : data.error_type === 'CORE_CHAT_RUNTIME_CHANGED' ? runtimeChangedNotice
        : data.error_type === 'native_goal_start_rejected' && typeof data.error === 'string' && data.error.length <= 220 ? data.error : undefined;
    nativeChatOutbox.observeRejection(scope, id, detail);
  }
  if (event === 'chat.stream.done' && typeof data.run_id === 'string' &&
      (data.native_session_id === undefined || data.native_session_id === scope.sessionId)) {
    const advanceQueue = !data.error_type && !data.cancellation_reason;
    if (nativeChatOutbox.observeTerminal(scope, id, data.run_id, { advanceQueue }) && advanceQueue) dispatchNextNativeTurn(scope);
  }
}

export function retireNativeChatSubmission(conversationId: string) {
  for (const [id, scope] of scopes) {
    if (scope.conversationId !== conversationId || scope.principal !== currentPrincipal()) continue;
    const current = nativeChatOutbox.snapshot(scope);
    if (current) forgetPending(current.item);
    nativeChatOutbox.retire(scope);
    nativeChatQueue.forget(scope);
    scopes.delete(id);
  }
}

export function clearNativeChatOutbox(retireIdentity: boolean) {
  scopes.clear();
  nativeChatOutbox.clear();
  nativeChatQueue.clearMemory();
  if (!retireIdentity) return;
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(pendingPrefix)) sessionStorage.removeItem(key);
    }
  } catch { /* Session storage can be unavailable. */ }
}

// The shell's connection recovers admitted and uncertain sends even when
// their pane is parked. Presented composers join the same in-flight read.
const releaseSocketObservation = useWebSocketStore.subscribe((next, previous) => {
  if (previous.status === 'connected' && next.status !== 'connected') {
    nativeChatOutbox.connectionLost();
    return;
  }
  if (next.status !== 'connected' || previous.connectionGeneration === next.connectionGeneration) return;
  for (const [id, scope] of scopes) {
    if (nativeChatOutbox.snapshot(scope)?.item.id === id && authorizedScope(scope)) void nativeChatOutbox.reconcile(scope);
  }
});
import.meta.hot?.dispose(() => {
  releaseSocketObservation();
  clearNativeChatOutbox(false);
});
