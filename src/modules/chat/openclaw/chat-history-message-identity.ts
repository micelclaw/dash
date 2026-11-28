/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/lib/chat/history-message-identity.ts.
 */
type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : undefined;
}

export function nativeSource(row: unknown): string | undefined {
  const source = record(record(row)?.__openclaw);
  if (typeof source?.id === 'string' && source.id) return `id:${source.id}`;
  if (typeof source?.seq === 'number' && Number.isSafeInteger(source.seq) && source.seq > 0) return `seq:${source.seq}`;
}

export function oldestNativeChatMessageId(messages: readonly unknown[]): string | undefined {
  for (const row of messages) {
    const id = record(record(row)?.__openclaw)?.id;
    if (typeof id === 'string' && id) return id;
  }
}

function projectionIdentity(row: unknown) {
  const source = nativeSource(row);
  if (!source) return;
  const projection = { ...record(row) };
  delete projection.openclawResponsesInputReplay;
  const metadata = record(projection.__openclaw);
  if (metadata) {
    const projected = { ...metadata };
    delete projected.recordTimestampMs;
    projection.__openclaw = projected;
  }
  return `${source}:${JSON.stringify(projection)}`;
}

/** Match overlapping occurrences, keeping different siblings from one native row. */
export function prependUniqueNativeMessages(older: unknown[], current: unknown[]): unknown[] {
  const incomingSources = new Set(older.map(nativeSource));
  const duplicates = new Map<string, number>();
  for (const row of current) {
    if (!incomingSources.has(nativeSource(row))) continue;
    const identity = projectionIdentity(row);
    if (identity) duplicates.set(identity, (duplicates.get(identity) ?? 0) + 1);
  }
  const unique = older.filter(row => {
    const identity = projectionIdentity(row);
    if (!identity) return true;
    const remaining = duplicates.get(identity) ?? 0;
    if (!remaining) return true;
    duplicates.set(identity, remaining - 1);
    return false;
  });
  return [...unique, ...current];
}

/** Never splice a disconnected tail onto a different branch or assumed boundary. */
export function prependRetainedPrefix(retained: unknown[], tail: unknown[]): unknown[] | undefined {
  const anchor = projectionIdentity(tail[0]);
  if (!anchor) return;
  const boundary = retained.findIndex(row => projectionIdentity(row) === anchor);
  if (boundary >= 0) return prependUniqueNativeMessages(retained.slice(0, boundary), tail);
}
