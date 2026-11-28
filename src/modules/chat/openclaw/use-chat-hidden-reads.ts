/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-pane-session.ts handles read acknowledgement for folded runs.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { observeHiddenRuns, type HiddenRunObservation } from '@/modules/gateway/tabs/personal-session-api';
import type { NativeChatStartup, NativeSessionAttention } from '@/services/openclaw-react-chat.service';
import { ownsChatSessionAction } from './chat-session-menu-target';
import type { ChatSendScope } from './chat-send-contract';

// The shared history owner supplies the same snapshot to all panes of a session.
type History = NativeChatStartup['history'];
const attempts = new WeakMap<History, Partial<Record<'read' | 'write', Promise<HiddenRunObservation>>>>();

export function useChatHiddenReads(principal: string, conversationId: string, snapshot: NativeChatStartup | undefined,
  active: boolean, canWrite: boolean, observe?: (pending: boolean, attention: NativeSessionAttention | null) => void) {
  const latest = useRef(observe);
  useLayoutEffect(() => { latest.current = observe; }, [observe]);
  const history = snapshot?.history;
  const sessionKey = snapshot?.session_key;
  const sessionId = snapshot?.session_id;
  const hasChildRuns = snapshot?.session_has_child_runs === true;
  const [observed, setObserved] = useState<{ history: History; value: HiddenRunObservation }>();
  useEffect(() => {
    if (!active || !history || !sessionKey || !sessionId || !hasChildRuns) return;
    const controller = new AbortController();
    const scope: ChatSendScope = { principal, conversationId, sessionKey, sessionId };
    const acknowledge = () => queueMicrotask(() => {
      if (controller.signal.aborted || document.visibilityState !== 'visible' || !ownsChatSessionAction(scope)) return;
      const target = { key: sessionKey, sessionId, agentId: sessionKey.split(':')[1] };
      const entry = attempts.get(history) ?? {};
      attempts.set(history, entry);
      const mode = canWrite ? 'write' : 'read';
      const outcome = entry[mode] ??= observeHiddenRuns(target, canWrite, controller.signal);
      void outcome.then(value => {
        if (controller.signal.aborted || !ownsChatSessionAction(scope)) return;
        setObserved({ history, value });
        latest.current?.(value.pending > 0, value.attention ?? null);
      }).catch(() => { /* A new native observation can reconcile an uncertain acknowledgement. */ });
    });
    acknowledge();
    document.addEventListener('visibilitychange', acknowledge);
    return () => { controller.abort(); document.removeEventListener('visibilitychange', acknowledge); };
  }, [active, canWrite, conversationId, hasChildRuns, history, principal, sessionId, sessionKey]);
  return observed?.history === history ? observed?.value.attention : undefined;
}
