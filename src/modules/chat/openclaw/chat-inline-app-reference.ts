/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/lib/chat/message-normalizer.ts:readCanvasContentPreview.
 */
const idPattern = /^[A-Za-z0-9:_-]{1,200}$/u;
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export type ChatInlineAppReference = { viewId: string; title?: string };

export function chatInlineAppReferences(content: unknown): ChatInlineAppReference[] {
  if (!Array.isArray(content)) return [];
  const references = new Map<string, ChatInlineAppReference>();
  for (const candidate of content) {
    const block = record(candidate);
    const preview = record(block?.preview);
    if (block?.type !== 'canvas' || preview?.kind !== 'canvas' || preview.surface !== 'assistant_message' || preview.render !== 'url') continue;
    const viewId = record(preview.mcpApp)?.viewId;
    if (typeof viewId !== 'string' || !idPattern.test(viewId) || references.has(viewId)) continue;
    const title = typeof preview.title === 'string' && preview.title.length <= 240 ? preview.title.trim() : undefined;
    references.set(viewId, { viewId, title });
  }
  return [...references.values()];
}
