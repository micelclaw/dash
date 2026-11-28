/** Copyright (c) 2026 Micelclaw (Víctor García Valdunciel). */
import { toolEmoji } from '@/config/tool-rendering';
import type { ToolPresentationPayload } from '@/types/chat';

export function ToolDomainIcon({ payload, size = 16 }: {
  payload: ToolPresentationPayload;
  size?: number;
}) {
  return <span aria-hidden data-tool-icon="emoji"
    style={{ display: 'inline-block', fontSize: size, width: size, lineHeight: 1, flexShrink: 0 }}>
    {toolEmoji(payload.tool_name, payload)}
  </span>;
}
