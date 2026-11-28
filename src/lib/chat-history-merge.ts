import type { Message } from '../types/chat';

/** The Core row ID wins. A durable client_temp_id may confirm the exact
 * optimistic human row even when the socket's final receipt was lost. */
export function mergeChatHistory(
  confirmed: readonly Message[],
  existing: readonly Message[],
  replaced?: ReadonlySet<string> | null,
): Message[] {
  const confirmedIds = new Set(confirmed.map(message => message.id));
  const confirmedSubmissions = new Set(confirmed.flatMap(message =>
    message.role === 'user' && message.client_temp_id ? [message.client_temp_id] : []));
  const remaining = existing.filter(message => {
    if (confirmedIds.has(message.id)) return false;
    if (message.approval) return true;
    if (replaced?.has(message.id)) return false;
    return message.role !== 'user' || !confirmedSubmissions.has(message.client_temp_id ?? message.id);
  });
  return [...confirmed, ...remaining].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
}
