/**
 * Sessions page buckets from OpenClaw 11.7 ui/src/lib/sessions/grouping.ts.
 * Copyright (c) 2026 OpenClaw Foundation. MIT, see LICENSES/OpenClaw-MIT.txt.
 */
import type { SessionRow, SessionsView } from './personal-sessions';

const dateOrder = ['today', 'yesterday', 'week', 'older', ''] as const;

export function sessionGroupOwnerId(row: SessionRow): string {
  return row.owner?.actor.groupKey ?? '';
}

export function groupSessionRows(rows: readonly SessionRow[], mode: SessionsView['groupBy'],
  knownCategories: readonly string[], now = Date.now()) {
  if (!mode || mode === 'none') return [{ id: '', rows }];
  const today = new Date(now);
  // Calendar boundaries avoid moving rows across buckets on DST days.
  const day = (daysAgo: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysAgo).getTime();
  const [startToday, startYesterday, startWeek] = [day(0), day(1), day(6)];
  function resolveGroup(row: SessionRow) {
    switch (mode) {
      case 'date':
        if (!row.updatedAt || row.updatedAt <= 0) return '';
        if (row.updatedAt >= startToday) return 'today';
        if (row.updatedAt >= startYesterday) return 'yesterday';
        return row.updatedAt >= startWeek ? 'week' : 'older';
      case 'category': return row.category?.trim() ?? '';
      case 'person': return sessionGroupOwnerId(row);
      case 'channel': return row.channel ?? /^agent:[^:]+:([^:]+):.+$/u.exec(row.key)?.[1] ?? '';
      case 'kind': return /^(?:cron:|agent::*[^:]+:+cron:+[^:])/u.test(row.key.trim().toLowerCase()) ? 'cron' : row.kind ?? '';
      case 'agent': return /^agent:([^:]+):/iu.exec(row.key)?.[1] ?? '';
    }
    return '';
  }
  const buckets = new Map<string, SessionRow[]>();
  for (const row of rows) {
    const id = resolveGroup(row);
    const bucket = buckets.get(id);
    if (bucket) bucket.push(row);
    else buckets.set(id, [row]);
  }
  const populated = [...buckets.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b));
  const groups = mode === 'date' ? dateOrder.filter(id => buckets.has(id))
    : mode === 'category' ? [...new Set([...knownCategories.map(name => name.trim()).filter(Boolean), ...populated]), '']
    : [...populated, ...(buckets.has('') ? [''] : [])];
  return groups.map(id => ({ id, rows: buckets.get(id) ?? [] }));
}
