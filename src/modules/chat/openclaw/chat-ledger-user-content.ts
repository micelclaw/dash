import { readChatAdmissionEvidence } from '@/lib/chat-composer-draft';
import type { ChatAttachment, Message } from '@/types/chat';
import type { NativeChatStartup } from '@/services/openclaw-react-chat.service';
import type { ChatHumanIdentity } from './chat-speaker-avatar';

/** A ledger row enriches native input only when its admission proves the same source and session. */
export function correlateChatUserContent(conversationId: string | undefined, snapshot?: NativeChatStartup, rows?: readonly Message[]) {
  const attachmentsBySource = new Map<string, ChatAttachment[]>();
  const originalUserText = new Map<string, string>();
  const authorsBySource = new Map<string, ChatHumanIdentity>();
  if (!snapshot || !rows) return { attachmentsBySource, originalUserText, authorsBySource };
  const knownUsers = new Set<string>();
  const nativeIds = new Map<string, string>();
  for (const message of snapshot.history.messages) {
    const row = message as { role?: unknown; __openclaw?: { id?: unknown; idempotencyKey?: unknown } } | undefined;
    const meta = row?.__openclaw;
    if (row?.role !== 'user' || typeof meta?.id !== 'string') continue;
    knownUsers.add(meta.id);
    if (typeof meta.idempotencyKey !== 'string') continue;
    if (!nativeIds.has(meta.idempotencyKey)) nativeIds.set(meta.idempotencyKey, meta.id);
    else nativeIds.set(meta.idempotencyKey, '');
  }
  const ambiguous = new Set<string>();
  const ambiguousAuthors = new Set<string>();
  for (const row of rows) {
    const reference = row.message_metadata?.source_openclaw_event_id;
    const admitted = row.message_metadata?.source_gateway_admission;
    if (row.conversation_id !== conversationId || row.role !== 'user' || !row.author) continue;
    const direct = typeof reference === 'string' && reference.startsWith('openclaw-message:')
      ? reference.slice('openclaw-message:'.length) : undefined;
    const evidence = readChatAdmissionEvidence(admitted);
    if (evidence && evidence.session !== snapshot.session_id) continue;
    const id = evidence && nativeIds.get(`${evidence.run}:user`);
    const authorId = id || (!evidence && direct && knownUsers.has(direct) ? direct : undefined);
    if (authorId && (reference === undefined || reference === `openclaw-message:${authorId}`)) {
      if (authorsBySource.has(authorId)) ambiguousAuthors.add(authorId);
      authorsBySource.set(authorId, { id: row.author.id, label: row.author.display_name, avatar: row.author.avatar_url });
    }
    if (!id || (typeof reference === 'string' && reference !== `openclaw-message:${id}`)) continue;
    if (originalUserText.has(id)) ambiguous.add(id);
    originalUserText.set(id, row.content);
    if (row.attachments?.length) attachmentsBySource.set(id, row.attachments);
  }
  for (const id of ambiguous) { attachmentsBySource.delete(id); originalUserText.delete(id); }
  for (const id of ambiguousAuthors) authorsBySource.delete(id);
  return { attachmentsBySource, originalUserText, authorsBySource };
}
