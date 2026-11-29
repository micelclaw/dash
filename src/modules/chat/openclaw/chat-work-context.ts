/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · packages/gateway-protocol/src/chat-work-context.ts, src/chat/work-context.ts
 */

const WORK_CONTEXT_LIMITS = { page: 64, title: 96, sessionKey: 192, sessionId: 64, agentId: 64,
  workspace: 224, file: 224, selection: 640 } as const;
const DETAIL_LIMITS = { fields: 4, key: 32, value: 128 } as const;
type WorkContextField = keyof typeof WORK_CONTEXT_LIMITS;

export type ChatWorkContext = Readonly<{ page: string; detail?: Readonly<Record<string, string>> } &
  Partial<Record<Exclude<WorkContextField, 'page'>, string>>>;

function truncateUtf16Safe(input: string, maxLen: number): string {
  if (input.length <= maxLen) return input;
  const last = input.charCodeAt(maxLen - 1);
  const next = input.charCodeAt(maxLen);
  return input.slice(0, last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff ? maxLen - 1 : maxLen);
}

function captureText(text: string, limit: number): string {
  let value = truncateUtf16Safe(text.trim(), limit);
  for (;;) {
    const excess = JSON.stringify(value).length - limit;
    if (excess <= 0) return value.trimEnd();
    value = truncateUtf16Safe(value, Math.max(0, value.length - excess));
  }
}

/** This JSON describes the surface. Authority and recipient come from Core. */
export function captureChatWorkContext(context: ChatWorkContext): ChatWorkContext {
  const snapshot: Partial<Record<WorkContextField, string>> & { page: string } = { page: '' };
  for (const key of Object.keys(WORK_CONTEXT_LIMITS) as WorkContextField[]) {
    const value = captureText(context[key] ?? '', WORK_CONTEXT_LIMITS[key]);
    if (value) snapshot[key] = value;
  }
  const detail = context.detail;
  if (!detail) return Object.freeze(snapshot);
  const captured = Object.fromEntries(Object.keys(detail)
    .filter(key => key.length > 0 && JSON.stringify(key).length <= DETAIL_LIMITS.key + 2)
    .sort().slice(0, DETAIL_LIMITS.fields)
    .map(key => [key, captureText(detail[key] ?? '', DETAIL_LIMITS.value)]));
  return Object.freeze({ ...snapshot, detail: Object.freeze(captured) });
}
