/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/pages/chat/chat-send-contract.ts, chat-send-submit.ts, chat-send-ack.ts
 */

import { webchatConversationId } from '../../../services/native-shell-contract.ts';
import { captureChatWorkContext, type ChatWorkContext } from './chat-work-context.ts';
import type { ChatAttachment } from '../../../types/chat';

export type ChatSendMode = 'send' | 'queue' | 'steer' | 'interrupt';
export type ChatSendScope = Readonly<{ principal: string; conversationId: string; sessionKey: string; sessionId: string; initialAgent?: string }>;
export type ChatQueueItem = Readonly<{
  id: string;
  scope: ChatSendScope;
  text: string;
  action: ChatSendMode;
  createdAt: number;
  erpProfileId?: string | null;
  attachments?: readonly Omit<ChatAttachment, 'preview_url'>[];
  workContext?: ChatWorkContext;
  goalIssuedAt?: number;
}>;
type ChatHost = { getWorkContext?: () => ChatWorkContext | undefined };

/** Capture at the user's action, before awaiting attachment preparation or an ACK. */
export function captureOrdinaryChatSend(host: ChatHost, scope: ChatSendScope, input: {
  id: string; text: string; action: ChatSendMode; createdAt: number; editedItem?: ChatQueueItem; ordinary: boolean; erpProfileId?: string | null;
  attachments?: readonly ChatAttachment[];
}): ChatQueueItem | null {
  if (!scope.principal || !scope.sessionId || webchatConversationId(scope.sessionKey) !== scope.conversationId) return null;
  if (input.editedItem && !sameChatSendScope(input.editedItem.scope, scope)) return null;
  const context = input.ordinary ? input.editedItem ? input.editedItem.workContext : host.getWorkContext?.() : undefined;
  const workContext = context && captureChatWorkContext(context);
  const attachments = input.attachments?.map(({ id, filename, mime_type, size_bytes, filepath }) =>
    Object.freeze({ id, filename, mime_type, size_bytes, filepath }));
  return Object.freeze({ id: input.id, scope: Object.freeze({ ...scope }), text: input.text, action: input.action,
    createdAt: input.createdAt, erpProfileId: input.editedItem ? input.editedItem.erpProfileId : input.erpProfileId,
    ...(attachments?.length && { attachments: Object.freeze(attachments) }),
    ...(workContext?.page && { workContext }) });
}

export function sameChatSendScope(a: ChatSendScope, b: ChatSendScope) {
  return a.principal === b.principal && a.conversationId === b.conversationId && a.sessionKey === b.sessionKey && a.sessionId === b.sessionId;
}

export type ChatAdmission = Readonly<{ runId: string; method: 'agent' | 'chat.send'; status: 'accepted' | 'started' | 'in_flight' | 'ok' }>;

/** Core's event/ledger envelope is already authenticated. Local socket delivery is not admission. */
export function matchChatAdmission(item: ChatQueueItem, current: ChatSendScope, value: unknown): ChatAdmission | null {
  if (!sameChatSendScope(item.scope, current) || typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { conversation_id, client_temp_id, gateway_run_id, method, status, native_session_id } = value as Record<string, unknown>;
  if (conversation_id !== item.scope.conversationId || client_temp_id !== item.id || typeof gateway_run_id !== 'string' || !gateway_run_id.trim()) return null;
  if (method === 'agent' && status === 'accepted' && native_session_id === item.scope.sessionId) return { runId: gateway_run_id, method, status };
  // For chat.send Core reserves our submission ID as the native idempotency/run ID.
  if (method === 'chat.send' && native_session_id === item.scope.sessionId && gateway_run_id === item.id &&
    (status === 'started' || status === 'in_flight' || status === 'ok')) {
    return { runId: gateway_run_id, method, status };
  }
  return null;
}
