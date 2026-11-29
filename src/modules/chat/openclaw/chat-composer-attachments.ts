/* Micelclaw boundary for the attachment payload owner from the OpenClaw port. */
import { chatDraftKey, readAvailableChatDraft, writeChatDraft } from '@/lib/chat-composer-draft';
import { uploadChatAttachment } from '@/services/chat-attachments.service';
import { downloadChatArtifact, downloadChatFile, type ChatFilePreview } from '@/services/openclaw-chat-files.service';
import { useAuthStore } from '@/stores/auth.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import type { ChatSendScope } from './chat-send-contract';

function authorizedDraft(scope: ChatSendScope): string | undefined {
  const { user, sessionGeneration, logoutState } = useAuthStore.getState();
  if (!user || logoutState !== 'idle' || `${user.id}:${sessionGeneration}` !== scope.principal ||
    useChatWorkspaceStore.getState().byConversation[scope.conversationId]?.revoked) return;
  return chatDraftKey(user.id, scope.conversationId, '');
}

export async function stageChatAttachments(scope: ChatSendScope, files: readonly File[], signal?: AbortSignal) {
  return stageFiles(() => authorizedDraft(scope), files, signal);
}

export async function stageNewChatAttachments(principal: string, agent: string, files: readonly File[], signal: AbortSignal) {
  return stageFiles(() => {
    const { user, sessionGeneration, logoutState } = useAuthStore.getState();
    if (user && logoutState === 'idle' && `${user.id}:${sessionGeneration}` === principal) {
      return chatDraftKey(user.id, null, `welcome:${agent}`);
    }
  }, files, signal);
}

async function stageFiles(authorizedKey: () => string | undefined, files: readonly File[], signal?: AbortSignal) {
  const draftKey = authorizedKey();
  if (!draftKey || !files.length || signal?.aborted || !readAvailableChatDraft(draftKey)) {
    return { attached: 0, failed: files.length };
  }
  const results = await Promise.allSettled(files.map(file => uploadChatAttachment(file, signal)));
  if (signal?.aborted || authorizedKey() !== draftKey) return { attached: 0, failed: files.length };
  const uploaded = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  const draft = readAvailableChatDraft(draftKey);
  const written = draft && uploaded.length && writeChatDraft(draftKey, { ...draft, files: [...draft.files, ...uploaded] });
  return { attached: written ? uploaded.length : 0, failed: files.length - (written ? uploaded.length : 0) };
}

export async function attachNativeWorkspaceFile(scope: ChatSendScope, preview: ChatFilePreview, signal: AbortSignal) {
  if (signal.aborted || !authorizedDraft(scope)) return false;
  const contents = preview.artifact_id ? await downloadChatArtifact(scope, preview.artifact_id, signal) : await downloadChatFile(scope, preview.path, signal);
  if (signal.aborted || !authorizedDraft(scope)) return false;
  const file = new File([contents.blob], preview.name, { type: preview.mime_type ?? contents.mime });
  return (await stageChatAttachments(scope, [file], signal)).attached === 1;
}
