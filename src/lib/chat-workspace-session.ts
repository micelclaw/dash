import { useChatStore } from '@/stores/chat.store';
import { useAuthStore } from '@/stores/auth.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useCanvasStore } from '@/stores/canvas.store';
import { useNativeCanvasBoardStore } from '@/stores/native-canvas-board.store';
import { clearSharedChatHistory } from '@/modules/chat/openclaw/chat-history-registry';
import { clearNativeChatOutbox } from '@/modules/chat/openclaw/chat-outbox-owner';
import { clearChatFileDrafts } from '@/modules/chat/openclaw/chat-file-drafts';
import { clearChatCompanionDrafts } from '@/modules/chat/openclaw/chat-companion-drafts';
import { clearChatInputHistory } from '@/modules/chat/openclaw/chat-input-history';
import { clearChatProcessStops } from '@/modules/chat/openclaw/chat-process-stop';

function adoptSession(clearChat = false) {
  const s = useAuthStore.getState();
  clearSharedChatHistory();
  clearNativeChatOutbox(clearChat);
  if (clearChat) {
    clearChatInputHistory();
    clearChatFileDrafts();
    clearChatCompanionDrafts();
    clearChatProcessStops();
  }
  if (clearChat) useChatStore.setState({ activeConversationId: null, conversations: [], conversationsGeneration: undefined, nativeTitles: new Map(), messages: new Map(), olderHistoryBefore: new Map(), unreadByConv: new Map(), streams: new Map(), streamingMessage: null, pendingDraft: null, bubbleMessage: null, backgroundRuns: new Map(), agents: [], agentsPrincipal: undefined });
  useChatWorkspaceStore.setState({ owner: s.user?.id ?? null, generation: s.sessionGeneration, byConversation: {} });
  useCanvasStore.setState({ canvasStates: new Map(), canvasHistory: new Map(), currentCanvasIndex: new Map(), browserSessions: new Map(), activeMode: null });
  useNativeCanvasBoardStore.setState({ byConversation: new Map(), previews: new Map() });
}
adoptSession();
// Clear synchronously at the identity boundary, including when the panel is hidden.
useAuthStore.subscribe((s, previous) => {
  if (s.sessionGeneration !== previous.sessionGeneration || s.user?.id !== previous.user?.id) adoptSession(true);
});
