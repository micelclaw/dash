import test from 'node:test';
import assert from 'node:assert/strict';
import { commandStatus, freshTime, safeSecurityText } from './security-state.ts';
import type { AgentSecurity, AgentSecurityRuntime } from '@/services/security-policy.service';
const now = Date.parse('2026-10-28T10:00:00Z');
const runtime: AgentSecurityRuntime = { openclaw_exec: null, approvals: null, layers: [], snapshot: null, adapters: [], guard: { loaded: true, health: 'healthy', policy_version: 42, active_lease_ids: [] }, managed: true, drift: { state: 'in_sync', recovery: 'none' }, desired_revision: 12, requested_mode: 'ask', effective_mode: 'ask' };
const security = { desired: { mode: 'ask', revision: 12, applied_revision: 12 }, effective: { status: 'in_sync' }, break_glass: [] } as unknown as AgentSecurity;
test('freshness rejects invalid, future and historical observations; receiving a fallback cannot repair it', () => {
  assert.equal(freshTime(new Date(now).toISOString(), now), true);
  for (const value of [null, 'not-a-time', new Date(now + 1).toISOString(), new Date(now - 15_001).toISOString()]) assert.equal(freshTime(value, now), false);
});
test('legitimate compilation limit remains distinct from mismatched application', () => {
  assert.equal(commandStatus(security, runtime, true).color, 'green');
  assert.equal(commandStatus({ ...security, desired: { ...security.desired, mode: 'auto' } }, runtime, true).text, 'Aplicado con límites');
  assert.equal(commandStatus(security, runtime, false).color, 'orange');
  assert.equal(commandStatus(security, { ...runtime, desired_revision: 11 }, true).color, 'orange');
});
test('diagnostics redact credential-shaped text', () => {
  assert.equal(safeSecurityText('Authorization: Bearer s06-synthetic'), 'Authorization: [oculto]');
});
