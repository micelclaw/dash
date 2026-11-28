/** Copyright (c) 2026 Micelclaw (Víctor García Valdunciel). */
import { classify } from '@/config/tool-rendering';
import type { ToolCallRecord, ToolPresentationPayload, ToolRunState } from '@/types/chat';
import { truncateLine } from './shared';

function normalizedState(tool: ToolCallRecord): ToolRunState {
  if (tool.presentation?.state) return tool.presentation.state;
  return tool.status ?? 'success';
}

function legacyPresentation(tool: ToolCallRecord): ToolPresentationPayload {
  const def = classify(tool.tool);
  const mcp = /^([a-z0-9][a-z0-9_-]*)__(.+)$/i.exec(tool.tool);
  const externalMcp = mcp && !tool.tool.startsWith('claw-os__');
  const title = externalMcp ? `${mcp[1]} · ${mcp[2]}` : (def.label || tool.tool);
  const state = normalizedState(tool);
  const fallback = state === 'running' || state === 'pending'
    ? `Ejecutando ${title}…`
    : state === 'error' ? `${title} no se pudo completar` : `${title} completada`;
  return {
    version: 1,
    definition_version: 1,
    tool_name: tool.tool,
    domain: externalMcp ? mcp[1]! : 'legacy',
    result_kind: 'generic',
    operation: 'execute',
    title,
    action_label: 'Ejecutar tool',
    summary: truncateLine(tool.summary, 90) || fallback,
    state,
    visibility: 'normal',
    approval_level: 0,
    facts: [],
    items: [],
    technical: { input: null, output: null, metadata: {}, truncated: false },
    // Historical/MCP raw input and output are intentionally not promoted to
    // technical details. Only Core's sanitized snapshot may be mounted.
  };
}

export function getToolPresentation(tool: ToolCallRecord): ToolPresentationPayload {
  return tool.presentation ?? legacyPresentation(tool);
}
