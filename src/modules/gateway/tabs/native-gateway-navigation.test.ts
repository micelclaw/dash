import assert from 'node:assert/strict';
import test from 'node:test';
import { gatewaySessionDestinationHref, nativeAutomationSelection, nativeGatewayHref, personalGatewayManagement } from './native-gateway-navigation.ts';

test('preserves Gateway routes and opens only the personal native presentations', () => {
  assert.equal(nativeGatewayHref({ kind: 'models', section: 'catalog', provider: 'ollama' }),
    '/gateway?tab=models&view=catalog&provider=ollama');
  assert.equal(nativeGatewayHref({ kind: 'gateway', tab: 'sessions' }), '/gateway?tab=sessions');
  assert.equal(nativeGatewayHref({ kind: 'gateway', tab: 'cron' }), '/gateway?tab=cron');
  assert.equal(personalGatewayManagement('/gateway', '?tab=sessions&native=1'), true);
  assert.equal(personalGatewayManagement('/gateway', '?tab=sessions&tab=cron'), false);
  assert.equal(personalGatewayManagement('/gateway', '?tab=cron&native=1'), true);
  assert.equal(personalGatewayManagement('/gateway', '?tab=cron'), true);
  assert.equal(personalGatewayManagement('/gateway', '?tab=heartbeat'), true);
  assert.equal(personalGatewayManagement('/gateway', '?tab=devices&native=1'), false);
  assert.equal(personalGatewayManagement('/gateway/anything', '?tab=sessions'), false);
});

test('keeps explicit automation targets exact and rejects malformed or ambiguous selections', () => {
  const href = nativeGatewayHref({ kind: 'automations', jobId: 'job-1', runId: 'run?next&value' });
  const url = new URL(href, 'https://victor.claw');
  assert.equal(url.searchParams.get('tab'), 'cron');
  assert.deepEqual(nativeAutomationSelection(url.searchParams), { jobId: 'job-1', runId: 'run?next&value' });
  assert.equal(nativeAutomationSelection(new URLSearchParams('tab=cron')), undefined);
  assert.deepEqual(nativeAutomationSelection(new URLSearchParams('job=job-1')), { jobId: 'job-1' });
  for (const invalid of ['run=run-2', 'job=job-1&job=job-2', 'job=job-1&run=', 'job=job%0A']) {
    assert.equal(nativeAutomationSelection(new URLSearchParams(invalid)), null);
  }
});

test('links only an accredited Core conversation and preserves the opaque native identity otherwise', () => {
  const conversationId = '76079118-e9cf-412a-a371-8814caff0bea';
  const target = {
    agent_id: 'qa-standard--francis',
    session_id: 'native-sid',
    session_key: 'agent:qa-standard--francis:main',
    conversation_id: null,
  };
  const native = new URL(gatewaySessionDestinationHref(target), 'https://victor.claw');
  assert.equal(native.pathname, '/gateway');
  assert.equal(native.searchParams.get('session_id'), target.session_id);
  assert.equal(native.searchParams.get('session_key'), target.session_key);
  assert.equal(gatewaySessionDestinationHref({ ...target, conversation_id: conversationId }),
    '/chat?conversation=' + conversationId);
});
