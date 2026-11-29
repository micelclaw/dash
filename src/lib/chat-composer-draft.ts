import type { ChatAttachment } from '@/types/chat';

export type ChatDraftSubmission = {
  id: string;
  text: string;
  files: string[];
  startedAt: number;
  nativeSessionId?: string;
};
export type ChatDraftReply = { messageId: string; sessionId: string; senderLabel: string; text: string };
export type ChatDraft = { text: string; files: ChatAttachment[]; submission?: ChatDraftSubmission; reply?: ChatDraftReply };
export const emptyChatDraft: ChatDraft = { text: '', files: [] };
export const CHAT_DRAFT_CHANGED = 'micelclaw:chat-draft-changed';

export function chatDraftKey(actorId: string, conversationId: string | null, agent: string) {
  return `micelclaw.chat.draft.v1:${JSON.stringify([actorId, conversationId, conversationId ? null : agent])}`;
}

export function readChatDraft(key: string | null): ChatDraft {
  return readAvailableChatDraft(key) ?? emptyChatDraft;
}

export function readAvailableChatDraft(key: string | null): ChatDraft | undefined {
  if (!key) return emptyChatDraft;
  try {
    const raw = sessionStorage.getItem(`${key}:composer`);
    if (!raw) return { text: sessionStorage.getItem(key) ?? '', files: [] };
    const stored = JSON.parse(raw) as Partial<ChatDraft>;
    const files = Array.isArray(stored.files) ? stored.files.filter(file => file
      && typeof file.id === 'string' && typeof file.filename === 'string' && typeof file.mime_type === 'string'
      && Number.isFinite(file.size_bytes) && typeof file.filepath === 'string') : [];
    const pending = stored.submission;
    const submission = pending && typeof pending.id === 'string' && typeof pending.text === 'string'
      && Array.isArray(pending.files) && pending.files.every(id => typeof id === 'string')
      && Number.isFinite(pending.startedAt)
      && (pending.nativeSessionId === undefined || typeof pending.nativeSessionId === 'string') ? pending : undefined;
    const candidate = stored.reply;
    const reply = candidate && typeof candidate.messageId === 'string' && candidate.messageId.length <= 128 &&
      typeof candidate.sessionId === 'string' && candidate.sessionId.length <= 128 && typeof candidate.senderLabel === 'string' &&
      candidate.senderLabel.length <= 120 && typeof candidate.text === 'string' && candidate.text.length <= 1000 ? candidate : undefined;
    return { text: typeof stored.text === 'string' ? stored.text : '', files, submission, reply };
  } catch { return undefined; }
}

export function writeChatDraft(key: string, draft: ChatDraft): boolean {
  try {
    if (draft.text || draft.files.length || draft.submission || draft.reply) sessionStorage.setItem(`${key}:composer`, JSON.stringify(draft));
    else sessionStorage.removeItem(`${key}:composer`);
    sessionStorage.removeItem(key);
    window.dispatchEvent(new CustomEvent(CHAT_DRAFT_CHANGED, { detail: key }));
    return true;
  } catch { return false; }
}

export function confirmChatDraft(owner: string, conversation: string, submissionId: string, nativeSessionId?: string) {
  const key = chatDraftKey(owner, conversation, '');
  const current = readChatDraft(key);
  if (current.submission?.id !== submissionId ||
      current.submission.nativeSessionId && current.submission.nativeSessionId !== nativeSessionId) return false;
  const sent = current.submission;
  return writeChatDraft(key, {
    text: current.text === sent.text ? '' : current.text,
    files: current.files.filter(file => !sent.files.includes(file.id)),
  });
}

export function restoreRejectedChatDraft(owner: string, conversation: string, submissionId: string, nativeSessionId?: string): boolean {
  const key = chatDraftKey(owner, conversation, '');
  const current = readChatDraft(key);
  if (current.submission?.id !== submissionId ||
      nativeSessionId !== undefined && current.submission.nativeSessionId !== nativeSessionId) return false;
  return writeChatDraft(key, { text: current.text, files: current.files, reply: current.reply });
}

export function isChatAdmission(value: unknown): boolean {
  return readChatAdmissionEvidence(value) !== undefined;
}

export function readChatAdmissionEvidence(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const evidence = value as Record<string, unknown>;
  const run = evidence.runId ?? evidence.run_id;
  const session = evidence.sessionId ?? evidence.session_id;
  const { method, status } = evidence;
  if (typeof run !== 'string' || !run.trim() ||
    !(method === 'agent' && status === 'accepted' || method === 'chat.send' &&
      (status === 'started' || status === 'in_flight' || status === 'ok'))) return undefined;
  return { run, session: typeof session === 'string' ? session : undefined, method, status };
}
