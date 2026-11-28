/**
 * Query adaptation from OpenClaw 2026.11.7 e31bbf056de321127988ec5c1a36ff1b59297de0,
 * ui/src/pages/sessions/list-query.ts and ui/src/lib/sessions/{session-requests,transcript-search}.ts.
 * Copyright (c) 2026 OpenClaw Foundation. MIT, see LICENSES/OpenClaw-MIT.txt.
 */

export type SessionArchiveFilter = 'active' | 'archived' | 'all';

export type SessionReference = { key: string; sessionId: string };
export type SessionTarget = SessionReference & { agentId?: string };
export type ObservedSession = SessionTarget & { lifecycleRevision: string; archived: boolean; updatedAt?: number };

// Fields of the native compact row and search-hit schemas used by this view.
export type SessionRow = {
  modelSelectionLocked?: boolean;
  category?: string;
  channel?: string;
  icon?: string;
  color?: string;
  pinnedAt?: number;
  owner?: { actor: { id?: string; label?: string; groupKey?: string } };
  key: string;
  sessionId?: string;
  label?: string;
  displayName?: string;
  derivedTitle?: string;
  archived?: boolean;
  updatedAt?: number | null;
  lifecycleRevision?: string;
  agentId?: string;
  kind?: string;
  sharingRole?: string;
  status?: string;
  archiveReason?: string;
  archivedAt?: number;
  createdAt?: number;
  lastMessagePreview?: string;
  isMain?: boolean;
  pinned?: boolean;
  unread?: boolean;
  markedUnreadAt?: number;
  hiddenFromInvolvingMe?: boolean;
  snoozedUntil?: number;
  sidebarRoot?: boolean;
  parentSessionKey?: string | null;
  parentSessionId?: string;
  spawnedBy?: string | null;
  createdVia?: string;
  spawnDepth?: number;
  forkedFromParent?: boolean;
  forkSource?: boolean;
  hasActiveRun?: boolean;
  activeRunIds?: string[];
  runtimeMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  contextTokens?: number;
  totalTokensFresh?: boolean;
  estimatedCostUsd?: number;
};

export type SessionRuntime = { id: string; label?: string; source?: string };
export type SessionOption = { id: string; label?: string };
export type SessionCommunicationMode = 'always' | 'ask' | 'never';
export type SessionDetail = SessionRow & {
  attention?: import('@/services/openclaw-react-chat.service').NativeSessionAttention | null;
  gatewayHasActiveRun?: boolean;
  hasActiveSubagentRun?: boolean;
  hasArchiveDescendants?: boolean;
  hasAutomation?: boolean;
  communication?: Partial<Record<'send' | 'receive', SessionCommunicationMode>>;
  effectiveCommunication?: Record<'send' | 'receive', SessionCommunicationMode>;
  model?: string; modelProvider?: string; activeModel?: string; activeModelProvider?: string;
  modelOverrideSource?: string | null; sessionModelRevision?: string; runtimeSelectionLocked?: boolean;
  agentRuntime?: SessionRuntime; contextWindow?: string; contextWindows?: SessionOption[]; contextWindowDefault?: string;
  icon?: string; category?: string; color?: string; permissionMode?: string; sandboxMode?: string;
  sandboxReset?: { revision: string; canRestore: boolean; revokesConsent: boolean };
  toolOverrides?: { mcpServers?: Record<string, boolean>; mcpToolsDeny?: Record<string, string[]>; skills?: Record<string, boolean>; webSearch?: boolean };
  permissionModePending?: boolean; thinkingLevel?: string; thinkingDefault?: string; thinkingLevels?: SessionOption[];
  verboseLevel?: string; reasoningLevel?: string; reasoningDefault?: string;
  fastMode?: boolean | string; effectiveFastMode?: boolean | string; effectiveFastModeSource?: string;
};
type SessionModelCapabilities = {
  thinkingLevels?: SessionOption[]; thinkingDefault?: string;
  contextWindows?: SessionOption[]; contextWindowDefault?: string;
};
export type SessionModel = SessionModelCapabilities & {
  id: string; provider: string; name: string; agentRuntime?: SessionRuntime;
  runtimeChoices?: (SessionModelCapabilities & { agentRuntime: SessionRuntime; available?: boolean; manualSelectionAllowed?: boolean })[];
};
export type SessionPatch = Partial<{
  permissionMode: 'read-only' | 'guarded' | 'workspace' | null;
  expectedPermissionMode: 'read-only' | 'guarded' | 'workspace' | 'full' | null;
  communication: Partial<Record<'send' | 'receive', SessionCommunicationMode | null>>;
  label: string | null; category: string | null; color: string | null; icon: string | null;
  expectedCategory: string | null;
  model: string | null; agentRuntime: string | null; contextWindow: string | null; thinkingLevel: string | null;
  verboseLevel: 'off' | 'on' | 'full' | null; reasoningLevel: 'off' | 'on' | 'stream' | null;
  fastMode: boolean | 'auto' | 'ultrafast' | null; pinned: boolean; unread: boolean; snoozedUntil: number | null;
  sidebarRoot: boolean;
  expectedMarkedUnreadAt: number | null;
}>;

// OpenClaw 11.7 resolveSidebarSessionParentKey: implicit operator home
// linkage does not place a session beneath its Home row.
export function isNestedSession(row: SessionRow): boolean {
  const parent = row.parentSessionKey?.trim() || row.spawnedBy?.trim();
  if (!parent || row.sidebarRoot || /^agent:[^:]+:subagent:/iu.test(row.key)) return false;
  const implicitHome = parent === `agent:${row.agentId}:main` &&
    row.createdVia === 'operator' && row.spawnDepth === 0 &&
    !row.parentSessionId && !row.spawnedBy && !row.forkSource && !row.forkedFromParent;
  return !implicitHome;
}
export type MutationStatus = 'confirmed' | 'conflict' | 'rejected' | 'unknown';
export type MutationReceipt = { status: MutationStatus; worktreePreserved?: string; branch?: SessionReference };
export type SessionSort = 'updated' | 'key' | 'kind' | 'tokens';

/** OpenClaw 11.7 resolveSessionSnoozePresets. Calendar times use the viewer's timezone. */
export function sessionSnoozePresets(now: Date) {
  const hour = 3_600_000;
  const presets: { id: 'hour' | 'threeHours' | 'evening' | 'tomorrow' | 'nextWeek'; time: number }[] = [
    { id: 'hour', time: now.getTime() + hour },
    { id: 'threeHours', time: now.getTime() + 3 * hour },
  ];
  const evening = new Date(now);
  evening.setHours(18, 0, 0, 0);
  if (evening.getTime() - now.getTime() > hour) presets.push({ id: 'evening', time: evening.getTime() });
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  presets.push({ id: 'tomorrow', time: tomorrow.getTime() });
  const nextMonday = new Date(now);
  nextMonday.setDate(nextMonday.getDate() + ((8 - nextMonday.getDay()) % 7 || 7));
  nextMonday.setHours(9, 0, 0, 0);
  if (nextMonday.getTime() !== tomorrow.getTime()) presets.push({ id: 'nextWeek', time: nextMonday.getTime() });
  return presets;
}

export function localSnoozeInputValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function parseCustomSnooze(value: string, now = Date.now()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u.test(value)) return null;
  const date = new Date(value);
  return date.getTime() > now && localSnoozeInputValue(date) === value ? date.getTime() : null;
}

export function observedSession(row: SessionRow): ObservedSession | undefined {
  if (!row.sessionId || !row.lifecycleRevision) return;
  return { key: row.key, sessionId: row.sessionId, agentId: row.agentId, lifecycleRevision: row.lifecycleRevision,
    archived: row.archived === true, updatedAt: row.updatedAt ?? undefined };
}

export function sessionIdentity(row: { key: string; sessionId?: string; agentId?: string }) {
  return JSON.stringify([row.key, row.agentId, row.sessionId]);
}

export function sessionEditable(row: SessionRow) {
  return !!observedSession(row) && row.sharingRole !== 'viewer';
}

export function sessionArchivable(row: SessionRow) {
  return sessionEditable(row) && !row.isMain && row.kind !== 'unknown' && row.kind !== 'global';
}

export function sessionDeletable(row: SessionRow) {
  return sessionArchivable(row) && row.archived === true && row.updatedAt != null;
}

export function sessionRunLabel(row: SessionRow) {
  if (row.status === 'queued') return 'queued';
  if (row.hasActiveRun === true) return 'running';
  if (row.hasActiveRun === false && (!row.status || row.status === 'running')) return 'idle';
  return row.status ?? 'unknown';
}

export function orderSessions(rows: SessionRow[], field: SessionSort, descending: boolean) {
  return [...rows].sort((a, b) => {
    const pinned = (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0);
    if (pinned) return pinned;
    const comparison = field === 'updated' ? (a.updatedAt ?? 0) - (b.updatedAt ?? 0)
      : field === 'tokens' ? (a.totalTokens ?? -1) - (b.totalTokens ?? -1)
      : field === 'kind' ? (a.kind ?? '').localeCompare(b.kind ?? '')
      : a.key.localeCompare(b.key);
    return descending ? -comparison : comparison;
  });
}

export function normalizeSessionLabel(value: string): string | null {
  return value.trim() || null;
}

export function nativeFastMode(value: string): SessionPatch['fastMode'] {
  return value === 'on' ? true : value === 'off' ? false : value === 'auto' || value === 'ultrafast' ? value : null;
}

export type SessionListResult = {
  forkAvailable?: boolean;
  involvementAvailable?: boolean;
  sessions: SessionRow[];
  count: number;
  totalCount?: number;
  offset?: number;
  hasMore?: boolean;
  nextOffset?: number | null;
  limitApplied?: number;
};

export function completeArchivedSelection(list: SessionListResult) {
  if (!list.sessions.length || list.hasMore !== false || (list.offset ?? 0) !== 0 ||
      list.totalCount !== list.sessions.length ||
      new Set(list.sessions.map(row => JSON.stringify([row.agentId, row.key]))).size !== list.sessions.length) return [];
  const rows = list.sessions.flatMap(row => {
    const target = observedSession(row);
    return target && sessionDeletable(row) && target.updatedAt !== undefined
      ? [{ target, label: sessionLabel(row) }] : [];
  });
  return rows.length === list.sessions.length ? rows : [];
}

export type SessionSearchResult = {
  forkAvailable?: boolean;
  involvementAvailable?: boolean;
  sessions?: SessionRow[];
  results: {
    sessionKey: string;
    sessionId: string;
    messageId: string;
    timestamp: number;
    snippet: string;
  }[];
  indexing?: boolean;
  truncated?: boolean;
  archivedTranscriptsExcluded?: number;
};

export const SESSION_PAGE_SIZE = 50;
export const SESSION_DISPLAY_PAGE_SIZE = 25;

export type SessionsView = {
  status: SessionArchiveFilter;
  filter: string;
  transcript: string;
  offset: number;
  selected?: SessionReference;
  agentId?: string;
  labelFilter?: string;
  kindFilter?: string;
  activeMinutes?: number;
  includeGlobal?: boolean;
  includeUnknown?: boolean;
  groupBy?: 'none' | 'agent' | 'kind' | 'date' | 'category' | 'channel' | 'person';
  limit?: number;
  pageSize?: number;
  sort?: SessionSort;
  descending?: boolean;
};

export const initialSessionsView: SessionsView = { status: 'active', filter: '', transcript: '', offset: 0 };

// Router state belongs to one login. Search text stays out of URLs, links and HTTP logs.
export type SessionsReturn = { identity: string; view: SessionsView };

export function sessionsReturnFor(state: unknown, identity: string): SessionsReturn | undefined {
  const origin = (state as { sessionsReturn?: SessionsReturn } | null)?.sessionsReturn;
  return origin?.identity === identity ? origin : undefined;
}

export const sessionsListHref = '/gateway?tab=sessions';

export function buildSessionsRead({ status, filter, transcript, offset, agentId, labelFilter, limit,
  activeMinutes, includeGlobal, includeUnknown }: Omit<SessionsView, 'selected'>) {
  const search = filter.trim();
  const query = transcript.trim();
  // buildSessionsListQuery -> buildSessionListParams. Core supplies the fixed
  // compact roster defaults. Search keeps the roster scope, without pagination.
  const scope = {
    ...(search && { search }),
    ...(agentId && { agentId }),
    ...(labelFilter?.trim() && { label: labelFilter.trim() }),
    ...(status === 'active' && activeMinutes !== undefined && { activeMinutes }),
    ...(includeGlobal !== undefined && { includeGlobal }),
    ...(includeUnknown !== undefined && { includeUnknown }),
    ...(status === 'archived' && { archived: true as const }),
    ...(status === 'all' && { archived: 'all' as const }),
  };
  if (query) return { kind: 'search' as const, body: { query, scope } };
  return {
    kind: 'list' as const,
    body: { ...scope, limit: limit ?? SESSION_PAGE_SIZE, ...(offset > 0 && { offset }) },
  };
}

export function sameSession(ref: SessionReference | undefined, row: SessionRow): boolean {
  return ref?.key === row.key && ref.sessionId === row.sessionId;
}

export function sessionLabel(row: SessionRow): string {
  return [row.label, row.displayName, row.derivedTitle].find(value => value?.trim() && value !== row.key)
    ?? row.key;
}
