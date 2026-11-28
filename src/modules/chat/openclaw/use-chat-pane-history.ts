/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/pages/chat/chat-pane-state-owner.ts and chat-history-state.ts.
 */

import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { sharedChatHistory } from './chat-history-registry';

export function useChatPaneHistory(conversationId: string, presented: boolean) {
  const userId = useAuthStore(state => state.user?.id);
  const identityGeneration = useAuthStore(state => state.sessionGeneration);
  const connected = useWebSocketStore(state => state.status === 'connected');
  const revoked = useChatWorkspaceStore(state => state.byConversation[conversationId]?.revoked === true);
  const principal = `${userId ?? ''}:${identityGeneration}`;
  const shared = useMemo(() => sharedChatHistory({ principal, conversationId }), [conversationId, principal]);
  const { owner } = shared;
  const [pane] = useState(() => Symbol('chat-pane'));
  const history = useSyncExternalStore(owner.subscribe, owner.snapshot, owner.snapshot);

  useLayoutEffect(() => {
    if (!userId || revoked) {
      owner.revoke();
      return;
    }
    return shared.present(pane, { epoch: identityGeneration, presented, connected });
  }, [connected, identityGeneration, owner, pane, presented, revoked, shared, userId]);

  // Shell can deliver revocation before the next layout effect. Do not expose its old snapshot on that frame.
  const actions = { retry: owner.refresh, loadOlder: owner.loadOlder, showPreviousMessages: owner.showPreviousMessages,
    loadPending: owner.loadPending, dismissPending: owner.dismissPending };
  return { ...(!userId || revoked ? { phase: 'denied' as const, snapshot: undefined, older: undefined, pending: undefined } : history), ...actions };
}
