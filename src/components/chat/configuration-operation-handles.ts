import type { ToolCallRecord } from '@/types/chat';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const configurationTool = /(?:^|__)configuration_(?:prepare|request_credential|result)$/;
const nativeConfigurationTool = /^configuration_(?:prepare|request_credential|result)$/;
/** Extract opaque handles only. All form labels, targets and authority are re-read from Core. */
export function configurationOperationHandles(tools: readonly ToolCallRecord[]): string[] {
  const ids = new Set<string>();
  for (const tool of tools) {
    const wrapped = tool.tool === 'dispatch_action';
    if (!wrapped && !configurationTool.test(tool.tool) && !/(?:^|__)claw_configuration$/.test(tool.tool)) continue;
    let nodes = 0;
    const visit = (value: unknown, depth: number, insideConfiguration: boolean): void => {
      if (depth > 7 || ++nodes > 1500 || ids.size >= 20) return;
      if (typeof value === 'string') {
        if (value.length > 262144) return;
        const trimmed = value.trim(); if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return;
        try { visit(JSON.parse(trimmed), depth + 1, insideConfiguration); } catch { /* Not structured tool output. */ }
        return;
      }
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) { value.forEach(v => visit(v, depth + 1, insideConfiguration)); return; }
      const row = value as Record<string, unknown>;
      if (!insideConfiguration) {
        const descriptor = row.tool as Record<string, unknown> | undefined;
        // Native dispatch wraps the actual tool result. Scan only the result
        // of a Configuration action from the canonical native plugin.
        if (descriptor?.source === 'openclaw' && typeof descriptor.name === 'string'
          && nativeConfigurationTool.test(descriptor.name) && descriptor.id === `openclaw:claw-core-tools:${descriptor.name}`) {
          visit(row.result, depth + 1, true);
        }
        return;
      }
      if (row.kind === 'configuration_change_v1' && typeof row.change_id === 'string' && uuid.test(row.change_id)
        && (typeof row.credential_request_id === 'string' || row.human_action_required === true)) ids.add(row.change_id);
      for (const nested of Object.values(row)) visit(nested, depth + 1, true);
    };
    visit(tool.output, 0, !wrapped); visit(tool.presentation?.technical.output, 0, !wrapped);
  }
  return [...ids];
}
