import { useEffect } from 'react';
import { useChatStore } from '@/stores/chat.store';
import { useAuthStore } from '@/stores/auth.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { normalizeToolCallRecords } from '@/lib/tool-call-record';
import { retireChatRun } from '@/lib/chat-stream-retirement';
import { notifySharedChatHistory } from '@/modules/chat/openclaw/chat-history-registry';

/** Every committed row is applied in receive order, before a later access/reset frame. */
export function useChatLedgerSubscription(): void {
  const client = useWebSocketStore(s => s.client);
  const generation = useAuthStore(s => s.sessionGeneration);
  useEffect(() => {
    if (!client) return;
    const applyRow = client.on('chat.ledger_message', event => {
      const identity = useAuthStore.getState();
      if (identity.sessionGeneration !== generation) return;
      const data = event.data as { id: string; conversation_id: string | null; from_agent: string; text: string; tool_calls?: Array<Record<string, unknown>> | null; thinking?: string | null; created_at: string; incremental?: boolean; native_run_id?: string };
      if (!data.id || !data.conversation_id || useChatWorkspaceStore.getState().byConversation[data.conversation_id]?.revoked) return;
      const store = useChatStore.getState();
      store.upsertLedgerMessage({ id: data.id, conversation_id: data.conversation_id, role: 'assistant', content: data.text, agent: data.from_agent, timestamp: data.created_at, tool_calls: normalizeToolCallRecords(data.tool_calls), thinking: data.thinking ?? undefined });
      if (data.incremental === true) return;
      notifySharedChatHistory({ principal: `${identity.user?.id ?? ''}:${generation}`, conversationId: data.conversation_id }, 'committed');
      const live = store.streams.get(data.conversation_id);
      if (live?.runId && data.native_run_id && live.gatewayRunId === data.native_run_id) {
        retireChatRun(data.conversation_id, live.runId, true);
        store.clearStream(data.conversation_id);
      }
    });
    const applyCompletion = client.on('chat.synced', ({ data }) => {
      if (useAuthStore.getState().sessionGeneration !== generation) return;
      const { conversation_id: conversation, completed_run_id: run } = data;
      if (typeof conversation !== 'string' || typeof run !== 'string'
        || useChatWorkspaceStore.getState().byConversation[conversation]?.revoked) return;
      const store = useChatStore.getState();
      if (store.streams.get(conversation)?.runId !== run) return;
      retireChatRun(conversation, run, true);
      store.clearStream(conversation);
    });
    return () => { applyRow(); applyCompletion(); };
  }, [client, generation]);
}
