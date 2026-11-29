import { retireChatStreamPresentation } from './use-chat-stream-subscription';
import { useEffect } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { useChatStore } from '@/stores/chat.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useNativeCanvasBoardStore } from '@/stores/native-canvas-board.store';
import { useCanvasStore } from '@/stores/canvas.store';
import { confirmRestoredChatAccess, notifySharedChatHistory } from '@/modules/chat/openclaw/chat-history-registry';
import { retireNativeChatSubmission } from '@/modules/chat/openclaw/chat-outbox-owner';
import { readOpenClawChatStartup } from '@/services/openclaw-react-chat.service';

/** Shell owns access/history invalidation even while another module is visible. */
export function useChatWorkspaceAccess(): void {
  const client = useWebSocketStore(s => s.client);
  const generation = useAuthStore(s => s.sessionGeneration);
  useEffect(() => {
    if (!client) return;
    const restoring = new Map<string, AbortController>();
    const stop = client.on('*', event => {
      const identity = useAuthStore.getState();
      if (identity.sessionGeneration !== generation) return;
      const chat = event.data.conversation_id;
      if (typeof chat !== 'string' || !chat) return;
      const store = useChatWorkspaceStore.getState();
      const route = { principal: `${identity.user?.id ?? ''}:${generation}`, conversationId: chat };
      if (event.event === 'chat.access.revoked' || event.event === 'canvas.access_revoked') {
        restoring.get(chat)?.abort();
        restoring.delete(chat);
        notifySharedChatHistory(route, 'revoked');
        retireNativeChatSubmission(chat);
        if (event.event === 'chat.access.revoked') { retireChatStreamPresentation(chat); useChatStore.getState().clearConversationMessages(chat); }
        store.revokeSource(chat, event.event === 'chat.access.revoked' ? 'conversation' : 'canvas');
        useNativeCanvasBoardStore.getState().revoke(chat); useCanvasStore.getState().clearCanvas(chat);
      } else if (event.event === 'chat.collaboration.changed') {
        const previous = store.byConversation[chat];
        if (previous?.revoked) {
          if (previous.revokedBy !== 'conversation' || restoring.has(chat) || !identity.user) return;
          const request = new AbortController();
          restoring.set(chat, request);
          // The event asks for a read. Only Core can restore the scope.
          void readOpenClawChatStartup(chat, request.signal).then(snapshot => {
            const auth = useAuthStore.getState();
            const workspace = useChatWorkspaceStore.getState();
            const current = workspace.byConversation[chat];
            if (request.signal.aborted || useWebSocketStore.getState().client !== client ||
                auth.sessionGeneration !== generation || auth.user?.id !== identity.user?.id ||
                !current?.revoked || current.epoch !== previous.epoch || current.revokedBy !== 'conversation' ||
                !['owner', 'participant', 'viewer'].includes(snapshot.access ?? '')) return;
            confirmRestoredChatAccess(route, snapshot);
            workspace.authorize(chat);
            useNativeCanvasBoardStore.getState().clear(chat);
          }).catch(() => { /* Wait for an authorized read or a later membership event. */ }).finally(() => {
            if (restoring.get(chat) === request) restoring.delete(chat);
          });
          return;
        }
        notifySharedChatHistory(route, 'access-changed');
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
    return () => {
      stop();
      for (const request of restoring.values()) request.abort();
      restoring.clear();
    };
  }, [client, generation]);
}
