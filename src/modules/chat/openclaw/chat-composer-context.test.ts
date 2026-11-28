import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getContextNoticeViewModel, matchContextQuota, type ChatContextQuota } from './chat-composer-context-model.ts';

test('preserves native budget precedence, unknown context and stale-token semantics', () => {
  assert.equal(getContextNoticeViewModel({ contextTokens: 128_000 }), null);
  assert.equal(getContextNoticeViewModel({ totalTokens: 0, contextTokens: 128_000 })?.pct, 0);
  const rows = { totalTokens: 950, contextTokens: 4_000, contextBudgetStatus: { promptBudgetBeforeReserve: 1_000 }};
  const recent = getContextNoticeViewModel(rows);
  assert.equal(recent?.pct, 95);
  assert.equal(recent?.warning, true);
  assert.equal(recent?.fromLastPrompt, true);
  const stale = getContextNoticeViewModel({ ...rows, totalTokensFresh: false });
  assert.equal(stale?.warning, false);
  assert.equal(stale?.approximate, true);
});

test('blanks a late quota after a principal, session, agent, provider or selection change', () => {
  const quota: ChatContextQuota = {
    principal: 'person:1', sessionId: 'session', agentId: 'person--agent', provider: 'openai', modelRevision: 'revision',
    displayName: 'OpenAI', plan: 'plan', accountEmail: 'fixture@example.test',
    windows: [{ label: '5h', usedPercent: 32, resetAt: 15335234 }, { label: 'Day', usedPercent: Number.NaN }],
    budgets: [{ unit: 'USD', used: 0, limit: 0 }],
  };
  assert.deepEqual(matchContextQuota(quota, quota)?.windows, [quota.windows[0]]);
  assert.deepEqual(matchContextQuota(quota, quota)?.budgets, []);
  for (const key of ['principal', 'sessionId', 'agentId', 'provider', 'modelRevision'] as const) {
    assert.equal(matchContextQuota(quota, { ...quota, [key]: 'different' }), undefined, key);
  }
});
