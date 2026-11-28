/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-file-drafts.ts. Dash keys retention to the authenticated pane and physical session.
 */
import type { ChatFileScope } from '@/services/openclaw-chat-files.service';

export type ChatFileDraft = { content: string; original: string; revision: string; identity?: string };
export type ChatFileWriteState = 'saving' | 'uncertain' | 'conflict' | 'failed';

const retained = new Map<string, { draft: ChatFileDraft; write?: Exclude<ChatFileWriteState, 'saving'> }>();

function warnBeforeReload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = '';
}

export function chatFileDraftKey(scope: ChatFileScope, principal: string, instance: string | undefined, path: string) {
  return JSON.stringify([principal, scope.conversationId, scope.sessionId, instance, path]);
}

export function readChatFileDraft(key: string) {
  return retained.get(key);
}

export function retainChatFileDraft(key: string, draft?: ChatFileDraft, write?: ChatFileWriteState) {
  const hadDrafts = retained.size > 0;
  if (draft && draft.content !== draft.original) retained.set(key, { draft, write: write === 'saving' ? 'uncertain' : write });
  else retained.delete(key);
  if (typeof window === 'undefined') return;
  if (!hadDrafts && retained.size) window.addEventListener('beforeunload', warnBeforeReload);
  if (hadDrafts && !retained.size) window.removeEventListener('beforeunload', warnBeforeReload);
}

export function clearChatFileDrafts() {
  retained.clear();
  if (typeof window !== 'undefined') window.removeEventListener('beforeunload', warnBeforeReload);
}
