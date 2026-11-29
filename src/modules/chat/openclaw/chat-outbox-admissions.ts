/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-outbox-admissions.ts and chat-send-ack.ts.
 */
import { matchChatAdmission, sameChatSendScope, type ChatAdmission, type ChatQueueItem, type ChatSendScope } from './chat-send-contract.ts';
import { readChatAdmissionEvidence } from '../../../lib/chat-composer-draft.ts';

type TerminalObservation = { runId: string; advanceQueue: boolean };
type Delivery = Readonly<{ item: ChatQueueItem; terminal?: boolean; terminalHint?: TerminalObservation; terminalAllowsQueue?: boolean } & (
  { state: 'waiting-ack' | 'unconfirmed' } |
  { state: 'rejected'; detail?: string } |
  { state: 'admitted'; admission: ChatAdmission; streamRunId?: string }
)>;
type AdmissionDeps = {
  reserve?: (item: ChatQueueItem) => boolean;
  send: (item: ChatQueueItem) => boolean;
  readReceipt: (item: ChatQueueItem, signal: AbortSignal) => Promise<unknown>;
  deadlineMs: number;
  onAdmitted?: (item: ChatQueueItem) => void;
  onRejected?: (item: ChatQueueItem) => void;
  onSettled?: (item: ChatQueueItem) => void;
  onRecoveredTerminal?: (item: ChatQueueItem, admission: ChatAdmission) => void;
};
type ReceiptRead = { controller: AbortController; readAgain?: true };

const scopeKey = (scope: ChatSendScope) => JSON.stringify([scope.principal, scope.conversationId, scope.sessionKey, scope.sessionId]);
export const runtimeChangedNotice = 'Core se recargó antes de enviar el mensaje. El borrador se conserva.';

export function projectChatReceipt(item: ChatQueueItem,
  receipt: { id: string; admission?: unknown; terminal?: unknown; rejection?: unknown } | undefined, statusCompleted: boolean) {
  if (receipt?.id !== item.id) return;
  const rejection = receipt.rejection as { code?: unknown; sessionId?: unknown; session_id?: unknown } | null | undefined;
  if (receipt.admission == null && rejection?.code === 'CORE_CHAT_RUNTIME_CHANGED' &&
      (rejection.sessionId ?? rejection.session_id) === item.scope.sessionId) {
    return { conversation_id: item.scope.conversationId, client_temp_id: item.id, native_session_id: item.scope.sessionId,
      rejection_code: rejection.code };
  }
  const admitted = readChatAdmissionEvidence(receipt.admission);
  if (!admitted || admitted.session !== item.scope.sessionId) return;
  const terminal = receipt.terminal as { sessionId?: unknown; session_id?: unknown; runId?: unknown; run_id?: unknown } | null | undefined;
  return { conversation_id: item.scope.conversationId, client_temp_id: receipt.id,
    native_session_id: admitted.session, gateway_run_id: admitted.run,
    method: admitted.method, status: admitted.status,
    committed_result: (terminal?.sessionId ?? terminal?.session_id) === admitted.session &&
      (terminal?.runId ?? terminal?.run_id) === admitted.run ||
      statusCompleted && admitted.method === 'chat.send' };
}

/** One admission lane per physical session and actor, with read-only recovery. */
export function createChatOutboxAdmissions(deps: AdmissionDeps) {
  const deliveries = new Map<string, Delivery>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const receiptReads = new Map<string, ReceiptRead>();
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };

  function set(key: string, result: Delivery) {
    clearTimeout(timers.get(key));
    timers.delete(key);
    deliveries.set(key, result);
    if (result.state === 'rejected' || result.state === 'admitted' && result.terminal) deps.onSettled?.(result.item);
    notify();
  }

  function observeReceipt(scope: ChatSendScope, event: unknown): boolean {
    const key = scopeKey(scope);
    const current = deliveries.get(key);
    if (!current || current.state === 'rejected' || current.terminal) return false;
    const admission = matchChatAdmission(current.item, scope, event);
    if (!admission) return false;
    const receipt = event as Record<string, unknown>;
    const observedRunId = typeof receipt.run_id === 'string' && receipt.run_id ? receipt.run_id : undefined;
    if (current.state === 'admitted' && (current.admission.runId !== admission.runId ||
        (current.streamRunId && observedRunId && current.streamRunId !== observedRunId))) return false;
    const streamRunId = (current.state === 'admitted' ? current.streamRunId : undefined) ?? observedRunId;
    const hint = streamRunId && current.terminalHint?.runId === streamRunId ? current.terminalHint : undefined;
    const terminal = receipt.committed_result === true || Boolean(hint);
    if (current.state === 'admitted' && !terminal && streamRunId === current.streamRunId) return false;
    set(key, { item: current.item, state: 'admitted', admission, streamRunId, terminal, terminalHint: current.terminalHint,
      ...(terminal && { terminalAllowsQueue: hint?.advanceQueue ?? true }) });
    if (current.state !== 'admitted') deps.onAdmitted?.(current.item);
    return true;
  }

  function observeRejection(scope: ChatSendScope, submissionId: string, detail?: string) {
    const key = scopeKey(scope);
    const current = deliveries.get(key);
    if (current?.item.id !== submissionId || current.state === 'admitted' || current.state === 'rejected') return false;
    set(key, { item: current.item, state: 'rejected', detail });
    deps.onRejected?.(current.item);
    return true;
  }

  async function reconcile(scope: ChatSendScope, readAgainIfBusy = false): Promise<boolean> {
    const key = scopeKey(scope);
    const delivery = deliveries.get(key);
    if (!delivery || delivery.state !== 'unconfirmed' && !(delivery.state === 'admitted' && !delivery.terminal)) return false;
    const active = receiptReads.get(key);
    if (active) {
      // A reconnect or terminal event can arrive while the previous read is still in flight.
      if (readAgainIfBusy) active.readAgain = true;
      return false;
    }
    const read: ReceiptRead = { controller: new AbortController() };
    const { signal } = read.controller;
    receiptReads.set(key, read);
    try {
      const evidence = await deps.readReceipt(delivery.item, signal);
      const newest = deliveries.get(key);
      if (signal.aborted || newest?.item !== delivery.item) return false;
      if (newest.state === 'unconfirmed') {
        const rejection = evidence as Record<string, unknown> | null | undefined;
        if (rejection?.rejection_code === 'CORE_CHAT_RUNTIME_CHANGED' && rejection.client_temp_id === newest.item.id &&
          rejection.conversation_id === scope.conversationId && rejection.native_session_id === scope.sessionId) {
          return observeRejection(scope, newest.item.id, runtimeChangedNotice);
        }
        if (!observeReceipt(scope, evidence)) return false;
        const resolved = deliveries.get(key);
        if (resolved?.item === newest.item && resolved.state === 'admitted' && resolved.terminalAllowsQueue) {
          deps.onRecoveredTerminal?.(resolved.item, resolved.admission);
        }
        return true;
      }
      if (newest.state !== 'admitted' || newest.terminal || typeof evidence !== 'object' || evidence === null ||
        !('committed_result' in evidence) || evidence.committed_result !== true ||
        matchChatAdmission(newest.item, scope, evidence)?.runId !== newest.admission.runId) return false;
      set(key, { ...newest, terminal: true, terminalAllowsQueue: true });
      deps.onRecoveredTerminal?.(newest.item, newest.admission);
      return true;
    } catch {
      return false;
    } finally {
      if (receiptReads.get(key) === read) {
        receiptReads.delete(key);
        if (read.readAgain && deliveries.get(key)?.item === delivery.item) void reconcile(scope);
      }
    }
  }

  return {
    snapshot(scope: ChatSendScope) { return deliveries.get(scopeKey(scope)); },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    begin(item: ChatQueueItem, scope: ChatSendScope, persistDraft?: (item: ChatQueueItem) => boolean) {
      const key = scopeKey(scope);
      const existing = deliveries.get(key);
      if (!sameChatSendScope(item.scope, scope) || existing && existing.state !== 'rejected' &&
        !(existing.state === 'admitted' && existing.terminal)) return false;
      if (deps.reserve && !deps.reserve(item)) return false;
      // The composer must be able to clear the exact draft on acknowledgement.
      if (persistDraft && !persistDraft(item)) {
        deps.onSettled?.(item);
        return false;
      }
      const pending = { item, state: 'waiting-ack' } as const;
      set(key, pending);
      if (!deps.send(item)) {
        set(key, { item, state: 'rejected' });
        return false;
      }
      if (deliveries.get(key) === pending) {
        timers.set(key, setTimeout(() => {
          const current = deliveries.get(key);
          if (current?.item !== item || current.state !== 'waiting-ack') return;
          set(key, { ...current, state: 'unconfirmed' });
          void reconcile(scope);
        }, deps.deadlineMs));
      }
      return true;
    },
    restore(item: ChatQueueItem, scope: ChatSendScope) {
      const key = scopeKey(scope);
      const before = deliveries.get(key);
      if (!sameChatSendScope(item.scope, scope) || before && before.state !== 'rejected' &&
        !(before.state === 'admitted' && before.terminal)) return false;
      set(key, { item, state: 'unconfirmed' });
      return true;
    },
    connectionLost() {
      for (const { controller } of receiptReads.values()) controller.abort();
      receiptReads.clear();
      for (const [key, pending] of deliveries) {
        if (pending.state === 'waiting-ack') set(key, { ...pending, state: 'unconfirmed' });
      }
    },
    reconcile,
    observeReceipt,
    observeTerminal(scope: ChatSendScope, submissionId: string, streamRunId: string,
      { gatewayRunId, advanceQueue = true }: { gatewayRunId?: string; advanceQueue?: boolean } = {}) {
      const key = scopeKey(scope);
      const current = deliveries.get(key);
      if (current?.item.id !== submissionId || current.terminal || current.state === 'rejected' || !streamRunId) return false;
      if (current.state !== 'admitted' || !current.streamRunId && !gatewayRunId) {
        // A close can arrive before admission. Only a matching receipt can settle it.
        const previous = current.terminalHint;
        const allowsQueue = advanceQueue && !(previous?.runId === streamRunId && previous.advanceQueue === false);
        deliveries.set(key, { ...current, terminalHint: { runId: streamRunId, advanceQueue: allowsQueue } });
        if (current.state !== 'waiting-ack') void reconcile(scope, true);
        return false;
      }
      if (current.streamRunId && current.streamRunId !== streamRunId ||
          gatewayRunId && current.admission.runId !== gatewayRunId) return false;
      deliveries.set(key, { ...current, terminal: true, terminalAllowsQueue: advanceQueue });
      deps.onSettled?.(current.item);
      notify();
      return true;
    },
    observeRejection,
    retire(scope: ChatSendScope) {
      const key = scopeKey(scope);
      clearTimeout(timers.get(key));
      timers.delete(key);
      receiptReads.get(key)?.controller.abort();
      receiptReads.delete(key);
      if (deliveries.delete(key)) notify();
    },
    clear() {
      for (const timer of timers.values()) clearTimeout(timer);
      for (const { controller } of receiptReads.values()) controller.abort();
      timers.clear();
      receiptReads.clear();
      deliveries.clear();
      notify();
    },
  };
}
