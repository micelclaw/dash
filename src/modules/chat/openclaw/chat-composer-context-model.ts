/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-composer-context-model.ts and lib/sessions/context-budget.ts.
 */
import type { NativeChatConfiguration } from '../../../services/openclaw-react-chat.service.ts';

export function nonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

const compactTokens = new Intl.NumberFormat('es', { notation: 'compact', maximumFractionDigits: 1 });

export function formatContextTokens(value: number | undefined) {
  return value === undefined ? '—' : compactTokens.format(value);
}

type ContextFields = Pick<NativeChatConfiguration, 'totalTokens' | 'totalTokensFresh' | 'contextTokens' |
  'contextBudgetStatus' | 'inputTokens' | 'outputTokens'> & { estimatedCostUsd?: number };

export function getContextNoticeViewModel(session?: ContextFields) {
  const used = nonNegative(session?.totalTokens);
  const promptBudget = nonNegative(session?.contextBudgetStatus?.promptBudgetBeforeReserve);
  const limit = promptBudget || nonNegative(session?.contextTokens);
  if (used === undefined || !limit) return null;
  const approximate = session?.totalTokensFresh === false;
  const ratio = used / limit;
  const warning = !approximate && ratio >= 0.85;
  return {
    fromLastPrompt: Boolean(promptBudget), used, limit, approximate, warning,
    pct: Math.min(Math.round(ratio * 100), 100),
    warningMix: Math.min(Math.max((ratio - 0.85) / 0.1, 0), 1) * 100,
    input: nonNegative(session?.inputTokens), output: nonNegative(session?.outputTokens),
    cost: nonNegative(session?.estimatedCostUsd),
    detail: `${approximate ? '~' : ''}${formatContextTokens(used)} / ${formatContextTokens(limit)}`,
  };
}

export type ChatContextQuota = {
  principal: string;
  sessionId: string;
  agentId: string;
  provider: string;
  modelRevision: string;
  displayName: string;
  accountEmail?: string;
  plan?: string;
  windows: readonly { label: string; usedPercent: number; resetAt?: number }[];
  budgets: readonly { label?: string; used: number; limit: number; unit: string }[];
};
export type ChatContextReport = Record<'messages' | 'files' | 'tools' | 'skills' | 'system', number | null>;

export function matchContextQuota(quota: ChatContextQuota | undefined, target: {
  principal: string; sessionId: string; agentId?: string; provider?: string; modelRevision?: string;
}) {
  if (!quota || !target.modelRevision || quota.principal !== target.principal || quota.sessionId !== target.sessionId ||
      quota.agentId !== target.agentId || quota.provider !== target.provider || quota.modelRevision !== target.modelRevision) return undefined;
  const windows = quota.windows.filter(row => row.label.trim() && nonNegative(row.usedPercent) !== undefined);
  const budgets = quota.budgets.filter(row => row.unit.trim() && nonNegative(row.used) !== undefined && (nonNegative(row.limit) ?? 0) > 0);
  return windows.length || budgets.length ? { ...quota, windows, budgets } : undefined;
}
