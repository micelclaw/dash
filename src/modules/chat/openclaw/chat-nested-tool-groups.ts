/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · src/chat/tool-call-grouping.ts, adapted to the Dash ledger.
 */
import type { ToolCallRecord } from '@/types/chat';

export type ChatToolGroup = { tool: ToolCallRecord; children: ChatToolGroup[] };

/** A nested call must belong to the same run and have exactly one recorded parent. */
export function groupChatToolCalls(tools: readonly ToolCallRecord[]): ChatToolGroup[] {
  const groups = tools.map((tool): ChatToolGroup => ({ tool, children: [] }));
  const identities = new Map<string, ChatToolGroup | null>();
  for (const group of groups) {
    const { run_id, id } = group.tool;
    if (run_id) {
      const key = JSON.stringify([run_id, id]);
      identities.set(key, identities.has(key) ? null : group);
    }
  }
  const parents = new Map<ChatToolGroup, ChatToolGroup>();
  for (const group of groups) {
    const { run_id, id, parent_tool_call_id } = group.tool;
    if (!run_id || !parent_tool_call_id || parent_tool_call_id === id ||
        identities.get(JSON.stringify([run_id, id])) !== group) continue;
    const parent = identities.get(JSON.stringify([run_id, parent_tool_call_id]));
    if (parent) parents.set(group, parent);
  }

  const visited = new Set<ChatToolGroup>();
  for (const group of groups) {
    const path: ChatToolGroup[] = [];
    let current: ChatToolGroup | undefined = group;
    while (current && !visited.has(current)) {
      visited.add(current);
      path.push(current);
      current = parents.get(current);
    }
    const cycleStart = current ? path.indexOf(current) : -1;
    if (cycleStart >= 0) {
      for (const member of path.slice(cycleStart)) parents.delete(member);
    }
  }

  const roots: ChatToolGroup[] = [];
  for (const group of groups) {
    const parent = parents.get(group);
    (parent ? parent.children : roots).push(group);
  }
  return roots;
}
