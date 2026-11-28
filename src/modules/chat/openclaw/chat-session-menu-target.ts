import { readSessionDetail } from '@/modules/gateway/tabs/personal-session-api';
import type { ObservedSession } from '@/modules/gateway/lib/personal-sessions';
import { useAuthStore } from '@/stores/auth.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import type { ChatSendScope } from './chat-send-contract';

export function ownsChatSessionAction({ principal, conversationId }: ChatSendScope) {
  const auth = useAuthStore.getState();
  return auth.logoutState === 'idle' && `${auth.user?.id}:${auth.sessionGeneration}` === principal &&
    !useChatWorkspaceStore.getState().byConversation[conversationId]?.revoked;
}

export async function observeChatMenuSession(scope: ChatSendScope, signal: AbortSignal, includeArchived = false) {
  const { sessionKey: key, sessionId } = scope;
  const agentId = key.split(':')[1];
  const row = await readSessionDetail({ key, sessionId, agentId }, signal);
  signal.throwIfAborted();
  if (!ownsChatSessionAction(scope) || row.key !== key || row.sessionId !== sessionId || row.agentId !== agentId ||
      !row.lifecycleRevision || row.sharingRole === 'viewer' || row.archived && !includeArchived) throw new Error('CHAT_SESSION_ACTION_UNAVAILABLE');
  const target: ObservedSession = { key, sessionId, agentId, lifecycleRevision: row.lifecycleRevision, archived: row.archived === true };
  return { row, target };
}
