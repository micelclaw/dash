import { readWorkshopReviewNotice, type WorkshopReviewNotice } from './chat-workshop-review-notice.ts';
/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-thread-grouping.ts, message-extract.ts and message-visibility.ts.
 */

import { stripInternalRuntimeContext } from './chat-display-text.ts';
import { chatInlineAppReferences, type ChatInlineAppReference } from './chat-inline-app-reference.ts';
import { readMessageAttachments, type MessageAttachment } from './chat-message-attachment-content.ts';
import type { ChatHumanIdentity, ChatSpeaker } from './chat-speaker-avatar';
import type { Agent } from '@/types/chat';

type NativeRecord = Record<string, unknown>;
const asRecord = (value: unknown): NativeRecord | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as NativeRecord : undefined;
const textValue = (value: unknown) => typeof value === 'string' ? value : undefined;

export type ThreadMessage = {
  key: string;
  sourceMessageId: string | undefined;
  runId?: string;
  workshopReview?: WorkshopReviewNotice;
  command?: 'status';
  truncated?: true;
  activitySourceId?: string;
  thinking?: string;
  text: string;
  error: string | undefined;
  timestamp: number | undefined;
  completesTurn?: true;
  inlineApps?: ChatInlineAppReference[];
  attachments?: MessageAttachment[];
};
export type ThreadGroup = {
  key: string;
  role: 'user' | 'assistant';
  senderLabel: string | undefined;
  speaker?: ChatSpeaker;
  messages: ThreadMessage[];
  timestamp: number | undefined;
  runId?: string;
  displayActor?: string;
  startsTurn?: true;
  independent?: true;
  workChunks?: ReadonlyMap<string, readonly ThreadMessage[]>;
};
export function isChatActivityGroup(group: ThreadGroup) {
  return group.role === 'assistant' && group.messages.length > 0 &&
    group.messages.every(row => row.activitySourceId && !row.text.trim() && !row.thinking && !row.error &&
      !row.truncated && !row.inlineApps?.length && !row.attachments?.length);
}

/** e31bbf0 coalesceActivityRuns: an uninterrupted operations log has one disclosure. */
export function coalesceChatActivity(groups: readonly ThreadGroup[]) {
  const result: ThreadGroup[] = [];
  let activity: ThreadGroup | undefined;
  for (const group of groups) {
    if (isChatActivityGroup(group)) {
      if (activity && !group.startsTurn && !group.independent && !activity.independent && activity.displayActor === group.displayActor) {
        activity.messages.push(...group.messages);
      }
      else {
        activity = { ...group, messages: [...group.messages] };
        result.push(activity);
      }
    } else {
      activity = undefined;
      result.push(group);
    }
  }
  return result;
}
const textTypes = new Set(['text', 'input_text', 'output_text']);

/** The startup history is already redacted by the personal Gateway. */
function readText(message: NativeRecord, showCommentary: boolean) {
  const hideCommentary = message.role === 'assistant' && !showCommentary;
  if (!Array.isArray(message.content)) {
    return hideCommentary && message.phase === 'commentary' ? '' : textValue(message.content) ?? textValue(message.text) ?? '';
  }
  return message.content.flatMap(value => {
    const block = asRecord(value);
    if (!block || !textTypes.has(textValue(block.type) ?? '') || typeof block.text !== 'string') return [];
    if (hideCommentary) {
      let phase = message.phase;
      if (typeof block.textSignature === 'string' && block.textSignature.startsWith('{')) {
        try {
          const signature = asRecord(JSON.parse(block.textSignature));
          if (signature?.v === 1 && (signature.phase === 'commentary' || signature.phase === 'final_answer')) phase = signature.phase;
        } catch { /* legacy or malformed signatures leave the known message phase in control */ }
      }
      if (phase === 'commentary') return [];
    }
    return [block.text];
  }).join('\n');
}

export function readChatUserInput(value: unknown, originalUserText: ReadonlyMap<string, string>) {
  const message = asRecord(value);
  if (!message || message.role !== 'user' || message.display === false) return;
  const native = asRecord(message.__openclaw);
  const source = textValue(native?.id);
  const original = source ? originalUserText.get(source) : undefined;
  if (original === undefined && native?.truncated === true) return;
  const text = stripInternalRuntimeContext(original ?? readText(message, true));
  if (text.trim()) return { text, ts: typeof message.timestamp === 'number' && Number.isFinite(message.timestamp) ? message.timestamp : 0 };
}

function readThinking(message: NativeRecord) {
  if (!Array.isArray(message.content)) return undefined;
  const parts = message.content.flatMap(value => {
    const block = asRecord(value);
    return block?.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim() ? [block.thinking.trim()] : [];
  });
  return parts.length ? parts.join('\n') : undefined;
}

/** Legacy model wrappers only apply to assistant output, outside the quoted message. */
export function splitAssistantReply(text: string) {
  const opening = /^\s*<think>/iu.exec(text);
  if (!opening) return { text: text.replace(/^\s*<final>([\s\S]*)<\/final>\s*$/iu, '$1') };
  const raw = text.slice(opening[0].length);
  const boundary = /<\/think>|<final>/iu.exec(raw);
  if (!boundary) return { text: '', thinking: raw.trim() };
  const thinking = raw.slice(0, boundary.index).trim();
  const answer = raw.slice(boundary.index + boundary[0].length);
  return { text: answer.replace(/^\s*<final>/iu, '').replace(/<\/final>\s*$/iu, '').trim(), thinking };
}

/** Keep source boundaries even when activity is projected separately from the bubbles. */
export function groupChatHistory(history: readonly unknown[], activitySources?: ReadonlySet<string>,
  attachmentSources?: ReadonlySet<string>, originalUserText?: ReadonlyMap<string, string>, showThinking = true,
  showCommentary = true, identities?: {
    people?: ReadonlyMap<string, ChatHumanIdentity>;
    agents?: readonly Agent[];
    sessionAgentId?: string;
  }): ThreadGroup[] {
  const groups: ThreadGroup[] = [];
  const statusSubmissions = new Set<string>();
  const attachedActivity = new Set<string>();
  let current: ThreadGroup | undefined;
  let boundary: string | undefined;
  let afterActivity = false;
  let structuralBoundary = false;
  const seen = new Map<string, number>();
  for (const [index, value] of history.entries()) {
    const row = asRecord(value);
    if (!row) continue;
    const { role } = row;
    if (role !== 'user' && role !== 'assistant') {
      afterActivity = true;
      if (role !== 'toolResult' && role !== 'tool' &&
        (role !== 'custom' || !Array.isArray(row.content) || !row.content.some(block => asRecord(block)?.type === 'toolCall'))) {
        structuralBoundary = true;
      }
      continue;
    }
    const projected = asRecord(row.__openclaw);
    const sourceMessageId = textValue(projected?.id);
    const activitySourceId = role === 'assistant' && sourceMessageId && activitySources?.has(sourceMessageId) &&
      !attachedActivity.has(sourceMessageId) ? sourceMessageId : undefined;
    const workshopReview = role === 'assistant' && sourceMessageId ? readWorkshopReviewNotice(row.openclawDeliveryMirror) : undefined;
    const truncated = role === 'assistant' && Boolean(sourceMessageId) && projected?.truncated === true && !row.openclawMessageToolMirror;
    const rawText = stripInternalRuntimeContext(readText(row, showCommentary));
    const projectedReply = role === 'assistant' ? splitAssistantReply(rawText) : undefined;
    const text = truncated && projected?.reason === 'oversized' && rawText.trim() === '[chat.history omitted: message too large]'
      ? '' : projectedReply?.text ?? (sourceMessageId ? originalUserText?.get(sourceMessageId) ?? rawText : rawText);
    const thinking = role === 'assistant' && showThinking ? readThinking(row) || projectedReply?.thinking : undefined;
    const submission = projected?.contextFreeCommand === true
      ? textValue(projected.idempotencyKey)?.replace(/:user$/u, '') : undefined;
    if (submission && role === 'user' && text.trim() === '/status') statusSubmissions.add(submission);
    const status = role === 'assistant' && submission !== undefined &&
      (row.native_command === 'status' || statusSubmissions.has(submission));
    const inlineApps = role === 'assistant' && sourceMessageId ? chatInlineAppReferences(row.content) : [];
    const attachments = readMessageAttachments(row.content);
    const error = role === 'assistant' && (row.stopReason === 'error' || row.stopReason === 'aborted')
      ? textValue(row.errorMessage) || (row.stopReason === 'aborted' ? 'Turno interrumpido' : 'Error en la respuesta')
      : undefined;
    const internalReply = role === 'assistant' && /^(?:NO_REPLY|HEARTBEAT_OK)$/u.test(text.trim());
    if (internalReply && !attachments.length) {
      afterActivity = true;
      continue;
    }
    const hasAttachments = role === 'user' && sourceMessageId && attachmentSources?.has(sourceMessageId);
    if (!text.trim() && !truncated && !error && !activitySourceId && !thinking && !hasAttachments && !inlineApps.length && !attachments.length && !workshopReview) {
      afterActivity ||= role === 'assistant' && Array.isArray(row.content) && row.content.some(block => {
        const type = asRecord(block)?.type;
        return type === 'toolCall' || type === 'tool_use';
      });
      continue;
    }
    const sender = asRecord(row.sender);
    const senderSession = asRecord(row.senderSession);
    const provenance = asRecord(row.provenance);
    const automation = asRecord(row.openclawAutomation);
    const independent = role === 'assistant' && (Boolean(workshopReview) || Boolean(senderSession) ||
      provenance?.kind === 'inter_session' || provenance?.kind === 'internal_system' || automation?.kind === 'cron');
    const rawSenderLabel = textValue(row.senderLabel) ?? textValue(senderSession?.label) ??
      (role === 'user' ? textValue(projected?.senderName) : undefined);
    const person = role === 'user' && sourceMessageId ? identities?.people?.get(sourceMessageId) : undefined;
    const originalAgentId = role === 'assistant' ? textValue(senderSession?.agentId) ?? (!independent ? identities?.sessionAgentId : undefined) : undefined;
    const agentMatches = originalAgentId ? identities?.agents?.filter(candidate => candidate.native_agent_id === originalAgentId) : undefined;
    const agent = agentMatches?.length === 1 ? agentMatches[0] : undefined;
    const speaker: ChatSpeaker | undefined = person ? { kind: 'human', person } : agent ? { kind: 'agent', agent } : undefined;
    const senderLabel = person?.label ?? agent?.display_name ?? (rawSenderLabel?.startsWith('micelclaw:user:') ? undefined : rawSenderLabel);
    const idempotencyKey = textValue(projected?.idempotencyKey ?? row.idempotencyKey)?.trim().replace(/:user$/u, '');
    const turnIdentity = textValue(projected?.runId ?? row.runId ?? asRecord(row.openclawStreamFallback)?.runId)?.trim() ||
      (!projected?.mirrorOrigin ? idempotencyKey : undefined);
    const runId = role === 'user' ? textValue(projected?.steerTargetRunId) ?? turnIdentity : turnIdentity;
    const activityOnly = Boolean(activitySourceId && !text.trim() && !thinking && !error && projected?.truncated !== true &&
      !inlineApps.length && !attachments.length);
    const displayActor = JSON.stringify([person?.id, rawSenderLabel, sender?.identity ?? projected?.senderIdentity, senderSession?.sessionKey,
      senderSession?.agentId, row.replyToId, row.sourceClients]);
    const identity = JSON.stringify([role, displayActor, runId, error !== undefined, status, activityOnly]);
    const source = String(projected?.id ?? projected?.seq ?? row.id ?? `position:${index}`);
    const count = (seen.get(source) ?? 0) + 1;
    seen.set(source, count);
    const key = JSON.stringify([source, count]);
    const timestamp = typeof row.timestamp === 'number' && Number.isFinite(new Date(row.timestamp).valueOf()) ? row.timestamp : undefined;
    const completesTurn = role === 'assistant' && !error && !status && !independent && row.stopReason !== 'toolUse' &&
      (attachments.length > 0 || !internalReply && Boolean(text.trim()) && (!showCommentary || readText(row, false).trim() !== ''));
    const message: ThreadMessage = { key, sourceMessageId, text: internalReply ? '' : text, thinking, error, timestamp,
      ...(workshopReview && { workshopReview }),
      ...(status && { command: 'status' }),
      ...(runId && { runId }), ...(completesTurn && { completesTurn: true }),
      ...(inlineApps.length > 0 && { inlineApps }),
      ...(attachments.length > 0 && { attachments }),
      ...(truncated && { truncated: true }),
      ...(activitySourceId && { activitySourceId }) };
    if (activitySourceId) attachedActivity.add(activitySourceId);
    const startsTurn = structuralBoundary || projected?.turnBoundary === true;
    if (!current || identity !== boundary || startsTurn || independent || afterActivity) {
      current = { key: `group:${role}:${key}`, role, senderLabel, speaker, messages: [], timestamp, displayActor, runId,
        ...(startsTurn && { startsTurn: true }), ...(independent && { independent: true }) };
      groups.push(current);
      boundary = identity;
    }
    current.messages.push(message);
    afterActivity = false;
    structuralBoundary = false;
  }
  return groups;
}
