import { useEffect, useState } from 'react';
import { ApiError, api } from '@/services/api';
import { useChatStore } from '@/stores/chat.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import type { Conversation } from '@/types/chat';

type Summary = Omit<Conversation, 'id' | 'updated_at'> & { conversation_id: string; last_message_at: string };

export function isLedgerConversation(row: Conversation | undefined) {
  return Boolean(row?.is_agent_task || row?.is_delegated || row?.is_heartbeat || row?.read_only);
}

/** An exact deep link may point outside the first page of the sidebar. */
export function useChatConversationSummary(id: string, enabled: boolean) {
  const listed = useChatStore(state => state.conversations.find(row => row.id === id));
  const revoked = useChatWorkspaceStore(state => state.byConversation[id]?.revoked === true);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ id: string; attempt: number } & (
    { status: 'ready'; record: Conversation } | { status: 'denied' | 'failed' }
  )>();
  useEffect(() => {
    if (!enabled || listed || revoked) return;
    const controller = new AbortController();
    void api.get<{ data: Summary }>(`/conversations/threads/${encodeURIComponent(id)}/summary`, {}, { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (data?.conversation_id !== id) throw new ApiError('BAD_RESPONSE', 'La conversación no coincide.');
        setResult({ id, attempt, status: 'ready', record: { ...data, id, updated_at: data.last_message_at } });
      }).catch(error => {
        if (controller.signal.aborted) return;
        const status = error instanceof ApiError && (error.status === 403 || error.status === 404) ? 'denied' : 'failed';
        setResult({ id, attempt, status });
      });
    return () => controller.abort();
  }, [attempt, enabled, id, listed, revoked]);

  const observed = revoked ? { status: 'denied' as const } : listed ? { status: 'ready' as const, record: listed }
    : result?.id === id && result.attempt === attempt ? result : { status: 'loading' as const };
  return { ...observed, retry: () => setAttempt(value => value + 1) };
}
