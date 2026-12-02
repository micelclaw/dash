import { api, ApiError } from '@/services/api';
import { mcpAppsService } from '@/services/mcp-apps.service';
import type { NativeSessionAttention } from '@/services/openclaw-react-chat.service';
import type { MutationReceipt, ObservedSession, SessionDetail, SessionListResult, SessionModel, SessionPatch, SessionTarget } from '../lib/personal-sessions';
import { readSession } from './native-session-actions';
import type { ToolCallRecord } from '@/types/chat';

const prefix = '/conversations/native-sessions';
const post = async <T>(endpoint: string, data: unknown, options?: { timeout?: number; signal?: AbortSignal }) =>
  (await api.post<{ data: T }>(prefix + endpoint, data, options)).data;

export const readSessionDetail = (target: SessionTarget, signal: AbortSignal) =>
  post<SessionDetail & { involvementAvailable?: boolean }>('/detail', target, { signal });
export const readSessionAgents = (signal: AbortSignal) =>
  post<{ id: string; name: string; label: string; avatar: string | null }[]>('/agents', {}, { signal });
export const readSessionGroups = (signal: AbortSignal) => post<string[]>('/groups', {}, { signal });
export async function readInvolvingSessions(signal: AbortSignal) {
  const ids: string[] = [];
  let offset = 0;
  for (;;) {
    const page = await post<SessionListResult & { relatedChatIds: string[] }>('/list',
      { limit: 100, offset, archived: 'all', involvingMe: true }, { signal });
    ids.push(...page.relatedChatIds);
    if (!page.hasMore) return new Set(ids);
    if (typeof page.nextOffset !== 'number' || page.nextOffset <= offset) throw new Error('SESSION_LIST_CURSOR');
    offset = page.nextOffset;
    signal.throwIfAborted();
  }
}
export type SessionOwnerAssignment = { type: 'human' | 'agent'; id: string };
export const readSessionOwners = (target: SessionTarget, signal: AbortSignal) =>
  post<{ available: boolean; choices: (SessionOwnerAssignment & { label: string })[] }>('/owners', target, { signal });
export const assignSessionOwner = (target: SessionTarget, owner: SessionOwnerAssignment) =>
  post<MutationReceipt>('/owners/assign', { target, owner }, { timeout: 55000 });
export const readSessionSections = (target: SessionTarget, signal: AbortSignal) =>
  post<{ id: string; label: string; includesSession: boolean }[]>('/sections', target, { signal });
export type ChatCollection = { id: string; label: string; conversationIds: string[] };
export const readChatCollections = async (signal: AbortSignal) => (await api.get<{ data: ChatCollection[] }>(
  `${prefix}/chat-collections`, undefined, { signal })).data;
export const readSessionPin = (target: SessionTarget, signal: AbortSignal) =>
  post<{ pinned: boolean }>('/pin', target, { signal });
export type HiddenRunObservation = { pending: number; attention?: NativeSessionAttention | null };
export const observeHiddenRuns = (root: SessionTarget, write: boolean, signal: AbortSignal) =>
  post<HiddenRunObservation>(write ? '/read-hidden' : '/hidden-attention', root, { signal, timeout: 45000 });
export const acknowledgeHiddenRuns = (root: SessionTarget, signal: AbortSignal) => observeHiddenRuns(root, true, signal);
export const setSessionPin = (target: SessionTarget, pinned: boolean) =>
  post<MutationReceipt>('/pin/set', { target, pinned }, { timeout: 40000 });
export const setSessionInvolvement = (target: SessionTarget, hidden: boolean) =>
  post<MutationReceipt>('/involvement', { target, hidden }, { timeout: 28000 });
export type SectionSelection = { id: string } | { label: string; operationId?: string };
export const addSessionSection = (target: SessionTarget, selection: SectionSelection) =>
  post<MutationReceipt>('/sections/add', { target, selection }, { timeout: 34000 });
export const removeSessionSection = (target: SessionTarget, id: string) =>
  post<MutationReceipt>('/sections/remove', { target, id }, { timeout: 34000 });
export const readSessionHistory = (target: SessionTarget & { cron?: { jobId: string; runId: string }; includeActivity?: true }, signal: AbortSignal) =>
  post<{ messages: { role: 'user' | 'assistant'; text: string; timestamp?: number; tools?: ToolCallRecord[] }[]; hasMore: boolean }>(
    '/history', target, { signal });
export const readSessionMarkdown = (target: SessionTarget, locale: 'es' | 'en', signal: AbortSignal) =>
  post<{ markdown: string | null }>('/transcript-markdown', { ...target, locale }, { signal, timeout: 90000 });
export const readSessionModels = (target: SessionTarget, signal: AbortSignal) =>
  post<{ models: SessionModel[] }>('/models', target, { signal, timeout: 32000 });
async function readObservedToolPolicy<T extends { target: ObservedSession }>(path: string, target: SessionTarget,
  signal: AbortSignal, filters?: { includeUnavailable?: true }) {
  const policy = await post<T>(path, filters ? { ...target, ...filters } : target, { signal, timeout: 40000 });
  signal.throwIfAborted();
  const observed = policy?.target;
  if (!observed || observed.key !== target.key || observed.sessionId !== target.sessionId ||
      typeof observed.agentId !== 'string' || !observed.agentId || (target.agentId && observed.agentId !== target.agentId) ||
      typeof observed.lifecycleRevision !== 'string' || !observed.lifecycleRevision || typeof observed.archived !== 'boolean') {
    throw new Error('SESSION_TARGET_CHANGED');
  }
  return policy;
}
export type SessionWebSearchPolicy = {
  target: ObservedSession;
  webSearchOverride: boolean | null;
  webSearchAvailable: boolean;
  overrideCount?: number;
  overrideRevision?: string | null;
};
export const readSessionWebSearchPolicy = (target: SessionTarget, signal: AbortSignal) =>
  readObservedToolPolicy<SessionWebSearchPolicy>('/tool-policy', target, signal);
export const setSessionWebSearchPolicy = (policy: SessionWebSearchPolicy, blocked: boolean) =>
  post<MutationReceipt>('/tool-policy/web-search', {
    target: policy.target, expected: policy.webSearchOverride, blocked,
  }, { timeout: 40000 });
export const resetSessionToolPolicy = (target: ObservedSession, expectedRevision: string) =>
  post<MutationReceipt>('/tool-policy/reset', { target, expectedRevision }, { timeout: 40000 });
export type SessionSkillPolicy = { key: string; name: string; available: boolean; override: boolean | null;
  unavailableReason?: 'disabled' | 'blocked' | 'requirements' | 'not-offered' };
export type SessionSkillCatalog = { target: ObservedSession; skills: SessionSkillPolicy[] };
export async function readSessionSkillCatalog(target: SessionTarget, signal: AbortSignal, filters?: { includeUnavailable: true }) {
  const catalog = await readObservedToolPolicy<SessionSkillCatalog>('/tool-policy/skills', target, signal, filters);
  if (!Array.isArray(catalog.skills) || !catalog.skills.every(row => row && typeof row.key === 'string' && row.key.trim() &&
      typeof row.name === 'string' && typeof row.available === 'boolean' && (row.override === null || typeof row.override === 'boolean') &&
      (row.unavailableReason === undefined || ['disabled','blocked','requirements','not-offered'].includes(row.unavailableReason)))) {
    throw new Error('SESSION_SKILL_CATALOG_INVALID');
  }
  return catalog;
}
export const setSessionSkillPolicy = (target: ObservedSession, skill: SessionSkillPolicy, blocked: boolean) =>
  post<MutationReceipt>('/tool-policy/skills/set', { target, key: skill.key, expected: skill.override, blocked },
    { timeout: 55000 });
export type SessionMcpCatalog = {
  target: ObservedSession;
  servers: { server: string; configured: boolean; override: boolean | null;
    catalogIssue?: 'pending' | 'stale' | 'error';
    toolsRevision?: string | null;
    tools: { tool: string; offered: boolean; blocked: boolean }[] }[];
};
export type SessionMcpChange =
  ({ kind: 'server'; server: string; expected: boolean | null } |
   { kind: 'tool'; server: string; tool: string; expected: boolean }) & { blocked: boolean };

function validMcpServer(row: SessionMcpCatalog['servers'][number]) {
  return row && typeof row.server === 'string' && row.server.trim() !== '' &&
    typeof row.configured === 'boolean' && (row.override === null || typeof row.override === 'boolean') &&
    (row.catalogIssue === undefined || ['pending', 'stale', 'error'].includes(row.catalogIssue)) &&
    (row.toolsRevision == null || typeof row.toolsRevision === 'string' && /^[a-f0-9]{64}$/u.test(row.toolsRevision)) &&
    Array.isArray(row.tools) && row.tools.every(tool => tool && typeof tool.tool === 'string' && tool.tool.trim() !== '' &&
      typeof tool.offered === 'boolean' && typeof tool.blocked === 'boolean') &&
    new Set(row.tools.map(tool => tool.tool)).size === row.tools.length;
}

export async function readSessionMcpCatalog(target: SessionTarget, signal: AbortSignal) {
  const catalog = await readObservedToolPolicy<SessionMcpCatalog>('/tool-policy/mcp', target, signal);
  if (!Array.isArray(catalog.servers) || !catalog.servers.every(validMcpServer) ||
      new Set(catalog.servers.map(row => row.server)).size !== catalog.servers.length) {
    throw new Error('SESSION_MCP_CATALOG_INVALID');
  }
  return catalog;
}
export type SessionMcpDiscovery = { catalog: SessionMcpCatalog; discoveryIssue?: 'unconfirmed' | 'runtime-unavailable' };
export async function rediscoverSessionMcpCatalog(target: SessionTarget, signal: AbortSignal): Promise<SessionMcpDiscovery> {
  const destination = await readSession(target.key, target.sessionId, signal);
  if (target.agentId && destination.agent_id !== target.agentId) throw new Error('SESSION_TARGET_CHANGED');
  let discoveryIssue: SessionMcpDiscovery['discoveryIssue'] = destination.conversation_id ? undefined : 'unconfirmed';
  if (destination.conversation_id) {
    try {
      const discovered = await mcpAppsService.list(destination.conversation_id, signal);
      if (!discovered.enabled || discovered.owner_only) discoveryIssue = 'unconfirmed';
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof ApiError) || ![502, 503, 504].includes(error.status ?? 0)) throw error;
      discoveryIssue = error.code === 'MCP_APP_SESSION_RUNTIME_UNAVAILABLE' ? 'runtime-unavailable' : 'unconfirmed';
    }
  }
  signal.throwIfAborted();
  const catalog = await readSessionMcpCatalog(target, signal);
  return { catalog, discoveryIssue };
}
export const setSessionMcpPolicy = (target: ObservedSession, change: SessionMcpChange) =>
  post<MutationReceipt>('/tool-policy/mcp/set', { target, ...change }, { timeout: 55000 });
export const toggleSessionServerTools = (target: ObservedSession, server: string, expectedRevision: string) =>
  post<MutationReceipt>('/tool-policy/mcp/toggle-tools', { target, server, expectedRevision }, { timeout: 55000 });

export const editSession = (target: ObservedSession, patch: SessionPatch) =>
  post<MutationReceipt>('/edit', { target, patch }, { timeout: 28000 });
export const inheritSessionSandbox = (target: ObservedSession, revision: string) =>
  post<MutationReceipt>('/sandbox/inherit', { target, revision }, { timeout: 40000 });
export const forkSession = (target: ObservedSession, operationId: string) =>
  post<MutationReceipt>('/fork', { target, operationId }, { timeout: 90000 });
export const archiveSessions = (targets: ObservedSession[], archived: boolean) =>
  post<{ outcomes: MutationReceipt[] }>('/archive', { targets, archived }, { timeout: 610000 });
export type ArchiveTreePreview = { members: SessionTarget[]; revision: string; active: boolean; automations: boolean };
export const previewArchiveTree = (root: SessionTarget, signal: AbortSignal) =>
  post<ArchiveTreePreview>('/archive/preview-tree', root, { signal, timeout: 55000 });
export const archiveSessionTree = (root: SessionTarget, treeRevision: string) =>
  post<{ outcomes: MutationReceipt[] }>('/archive', { root, treeRevision, archived: true }, { timeout: 610000 });
export const deleteArchivedSession = (target: ObservedSession) =>
  post<MutationReceipt>('/delete', target, { timeout: 28000 });

export function failedSessionMutation(error: unknown): MutationReceipt {
  if (!(error instanceof ApiError) || !error.status || error.status >= 500) return { status: 'unknown' };
  return { status: error.status === 409 ? 'conflict' : 'rejected' };
}
