/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-thread-items.ts and chat-thread-inline-view.tsx.
 */
import type { ToolCallRecord } from '../../../types/chat.ts';
import { mergeToolParent } from '../../../lib/tool-call-record.ts';

type NativeRecord = Record<string, unknown>;
const asRecord = (value: unknown): NativeRecord | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as NativeRecord : undefined;
const text = (value: unknown) => typeof value === 'string' ? value : undefined;
const toolName = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9._:/-]{1,128}$/u.test(value);

/** Preserve native call/result boundaries before UI filtering. Core's projected
 * ledger remains the authority for arguments, output, structured chips and icons. */
export function projectNativeHistoryActivity(history: readonly unknown[]): Map<string, ToolCallRecord[]> {
  const byMessage = new Map<string, ToolCallRecord[]>();
  const calls = new Map<string, ToolCallRecord>();
  const ambiguous = new Set<string>();
  const sources = new Set<string>();
  for (const candidate of history) {
    const row = asRecord(candidate);
    if (!row) continue;
    if (row.role === 'user') {
      calls.clear();
      ambiguous.clear();
      continue;
    }
    if (row.role === 'assistant') {
      const source = text(asRecord(row.__openclaw)?.id);
      if (!source || sources.has(source) || !Array.isArray(row.content)) continue;
      sources.add(source);
      const tools: ToolCallRecord[] = [];
      let offset = 0;
      let count = 0;
      for (const candidate of row.content) {
        const block = asRecord(candidate);
        if (!block) continue;
        if (['text', 'input_text', 'output_text'].includes(String(block.type)) && typeof block.text === 'string') {
          if (count++) offset++;
          offset += block.text.length;
        }
        if (block.type !== 'toolCall' && block.type !== 'tool_use') continue;
        const callId = text(block.id);
        if (!callId || callId.length > 256 || !toolName(block.name)) continue;
        const metadata = asRecord(row.__openclaw);
        const messageRun = text(metadata?.runId) ?? text(row.runId);
        const callRun = text(block.runId);
        const runId = messageRun ?? callRun;
        const parent = text(block.parentToolCallId);
        const record: ToolCallRecord = { id: callId, tool: block.name as string, text_offset: offset, sequence_index: tools.length,
          status: 'pending', ...(runId && { run_id: runId }),
          ...(runId && (!callRun || callRun === runId) && metadata?.catalogSource !== true &&
            parent && parent.length <= 1024 && { parent_tool_call_id: parent }) };
        const previous = calls.get(callId);
        if (previous) {
          ambiguous.add(callId);
          delete previous.native_output_message_id;
        }
        calls.set(callId, record);
        tools.push(record);
      }
      if (tools.length) byMessage.set(source, tools);
      continue;
    }
    if (typeof row.role !== 'string' || !['toolresult', 'tool'].includes(row.role.toLowerCase())) continue;
    const callId = text(row.toolCallId) ?? text(row.tool_use_id);
    if (!callId || ambiguous.has(callId)) continue;
    const record = calls.get(callId);
    if (!record || row.toolName !== undefined && row.toolName !== record.tool) continue;
    const metadata = asRecord(row.__openclaw);
    const resultRun = text(metadata?.runId) ?? text(row.runId);
    if (record.run_id && resultRun && record.run_id !== resultRun) continue;
    if (record.status !== 'pending') {
      delete record.native_output_message_id;
      continue;
    }
    record.status = row.isError === true ? 'error' : 'success';
    const parent = text(row.parentToolCallId);
    if (resultRun && record.run_id === resultRun && row.toolName === record.tool && metadata?.catalogSource !== true &&
        parent && parent.length <= 1024) record.parent_tool_call_id = mergeToolParent(record.parent_tool_call_id, parent);
    const messageId = text(metadata?.id);
    if (row.toolName === record.tool && metadata?.catalogSource !== true &&
        messageId && /^[A-Za-z0-9_.:-]{1,128}$/u.test(messageId)) record.native_output_message_id = messageId;
  }
  return byMessage;
}
