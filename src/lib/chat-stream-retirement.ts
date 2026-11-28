type Retirement = 'stream' | 'history' | 'cancelled';
const retiredByConversation = new Map<string, Map<string, Retirement>>();

function retirement(conversationId: string, runId: string) {
  return retiredByConversation.get(conversationId)?.get(runId);
}

/** A terminal run cannot be reopened by late events or an older snapshot. */
function retire(conversationId: string, runId: string, reason: Retirement) {
  const retired = retiredByConversation.get(conversationId) ?? new Map<string, Retirement>();
  retired.set(runId, reason);
  while (retired.size > 32) retired.delete(retired.keys().next().value!);
  retiredByConversation.set(conversationId, retired);
  while (retiredByConversation.size > 100) retiredByConversation.delete(retiredByConversation.keys().next().value!);
}

export function retireChatRun(conversationId: string, runId: string, fromHistory = false) {
  retire(conversationId, runId, fromHistory ? 'history' : retirement(conversationId, runId) ?? 'stream');
}

export function retireCancelledChatRun(conversationId: string, runId: string) {
  if (!isChatRunSettledFromHistory(conversationId, runId)) retire(conversationId, runId, 'cancelled');
}

/** A late terminal may have committed rows after the first cancellation read. */
export function takeCancelledRunTerminal(conversationId: string, runId: string) {
  if (retirement(conversationId, runId) !== 'cancelled') return false;
  retire(conversationId, runId, 'stream');
  return true;
}

export function isRetiredChatRun(conversationId: string, runId: string) {
  return retirement(conversationId, runId) !== undefined;
}

export function isChatRunSettledFromHistory(conversationId: string, runId: string) {
  return retirement(conversationId, runId) === 'history';
}

export function resetRetiredChatRuns() {
  retiredByConversation.clear();
}
