/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-turn-presentation.ts, chat-work-chunks.ts and chat-agent-run-grouping.ts.
 */
import { isChatActivityGroup, type ThreadGroup, type ThreadMessage } from './chat-thread-grouping.ts';

function flushCompletedWork(parts: readonly ThreadGroup[]): ThreadGroup | undefined {
  const replyIndex = parts.findLastIndex(group => group.messages.some(message => message.completesTurn));
  const reply = parts[replyIndex];
  // The final answer owns actions. An interrupted turn or later output keeps its own frame.
  if (!reply || replyIndex !== parts.length - 1 || !reply.messages.at(-1)?.completesTurn || parts.length < 2) return;
  const chunks = new Map<string, ThreadMessage[]>();
  let work: ThreadMessage[] | undefined;
  for (const part of parts.slice(0, replyIndex)) {
    if (!isChatActivityGroup(part)) {
      work = undefined;
      continue;
    }
    if (!work) {
      const first = part.messages[0];
      if (!first) continue;
      work = [];
      chunks.set(first.key, work);
    }
    work.push(...part.messages);
  }
  if (!chunks.size) return;
  return { ...reply, messages: parts.flatMap(part => part.messages), workChunks: chunks };
}

/** Completed work and its reply share one presentation frame without changing recorded message ownership. */
export function coalesceAgentRunFrames(groups: readonly ThreadGroup[], activeRunId?: string): ThreadGroup[] {
  const result: ThreadGroup[] = [];
  let parts: ThreadGroup[] = [];
  const flush = () => {
    if (!parts.length) return;
    const frame = flushCompletedWork(parts);
    if (frame) result.push(frame);
    else result.push(...parts);
    parts = [];
  };
  for (const group of groups) {
    if (group.role === 'user' || group.independent || !group.runId || group.runId === activeRunId ||
      group.messages.some(message => message.error || message.command)) {
      flush();
      result.push(group);
      continue;
    }
    const previous = parts.at(-1);
    if (group.startsTurn || previous && (previous.runId !== group.runId || previous.displayActor !== group.displayActor ||
      previous.messages.some(message => message.completesTurn))) flush();
    parts.push(group);
  }
  flush();
  return result;
}

/** The active stream retains contiguous activity already stored for this exact run. */
export function splitActiveRunActivity(groups: readonly ThreadGroup[], activeRunId?: string) {
  let boundary = groups.length;
  if (activeRunId) {
    const last = groups.at(-1);
    for (let index = groups.length - 1; index >= 0; index--) {
      const group = groups[index];
      if (!group || group.runId !== activeRunId || group.independent || group.displayActor !== last?.displayActor ||
        !isChatActivityGroup(group)) break;
      boundary = index;
      if (group.startsTurn) break;
    }
  }
  return { settled: groups.slice(0, boundary), active: groups.slice(boundary).flatMap(group => group.messages) };
}
