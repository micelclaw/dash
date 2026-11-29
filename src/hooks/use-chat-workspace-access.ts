import { retireChatStreamPresentation } from './use-chat-stream-subscription';
import { useEffect } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { useChatStore } from '@/stores/chat.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useNativeCanvasBoardStore } from '@/stores/native-canvas-board.store';
import { useCanvasStore } from '@/stores/canvas.store';
import { notifySharedChatHistory } from '@/modules/chat/openclaw/chat-history-registry';
import { retireNativeChatSubmission } from '@/modules/chat/openclaw/chat-outbox-owner';

/** Shell owns access/history invalidation even while another module is visible. */
export function useChatWorkspaceAccess(): void {
  const client = useWebSocketStore(s => s.client);
  const generation = useAuthStore(s => s.sessionGeneration);
  useEffect(() => {
    if (!client) return;
    return client.on('*', event => {
      const identity = useAuthStore.getState();
      if (identity.sessionGeneration !== generation) return;
      const chat = event.data.conversation_id;
      if (typeof chat !== 'string' || !chat) return;
      const store = useChatWorkspaceStore.getState();
      if (event.event === 'chat.access.revoked' || event.event === 'canvas.access_revoked') {
        notifySharedChatHistory({ principal: `${identity.user?.id ?? ''}:${generation}`, conversationId: chat }, 'revoked');
        retireNativeChatSubmission(chat);
        if (event.event === 'chat.access.revoked') { retireChatStreamPresentation(chat); useChatStore.getState().clearConversationMessages(chat); }
        store.revokeSource(chat); useNativeCanvasBoardStore.getState().revoke(chat); useCanvasStore.getState().clearCanvas(chat);
      } else if (event.event === 'chat.collaboration.changed') {
        if (store.byConversation[chat]?.revoked) return;
        notifySharedChatHistory({ principal: `${identity.user?.id ?? ''}:${generation}`, conversationId: chat }, 'access-changed');
        store.revalidate(chat);
        useNativeCanvasBoardStore.getState().invalidate(chat);
      } else if (event.event === 'canvas.access_changed') {
        for (const [id, value] of Object.entries(store.byConversation)) if (id === chat || Object.values(value.resources).some(r => r.sourceConversationId === chat)) store.revalidate(id);
        useNativeCanvasBoardStore.getState().invalidate(chat);
      } else if (event.event === 'chat.stream.cleared' || event.event === 'chat.synced' && (event.data.history_reset === true || event.data.history_replaced === true)) {
        if (store.byConversation[chat]?.revoked) return;
        notifySharedChatHistory({ principal: `${identity.user?.id ?? ''}:${generation}`, conversationId: chat }, 'reset');
        retireNativeChatSubmission(chat);
        retireChatStreamPresentation(chat); useChatStore.getState().clearConversationMessages(chat);
        if (event.event === 'chat.synced') void useChatStore.getState().loadMessages(chat, { replace: true });
      }
    });
  }, [client, generation]);
}
