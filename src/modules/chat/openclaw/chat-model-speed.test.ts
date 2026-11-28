import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatModelChoice } from '@/services/openclaw-react-chat.service';
import { formatChatFastModeStatus, resolveChatModelSpeed } from './chat-model-speed.ts';

const model: ChatModelChoice = { id: 'model', name: 'Model', provider: 'openai', available: true,
  agentRuntime: { id: 'native' }, supportsFastMode: true, serviceTiers: ['priority', 'ultrafast'], supportsServiceTierRecovery: true };

test('the advertised runtime offers its tiers and reports fulfillment without removing a tier', () => {
  const chosen = resolveChatModelSpeed({ model: 'model', modelProvider: 'openai', fastMode: 'ultrafast' }, [{ ...model,
    serviceTierObservations: [{ requestedTier: 'priority', responseTier: 'default' }, { requestedTier: 'ultrafast', responseTier: 'priority' }],
  }]);
  assert.equal(chosen.current, 'ultrafast');
  assert.deepEqual(chosen.options.map(option => [option.value, Boolean(option.disabled)]), [[false, false], [true, false], ['ultrafast', false]]);
  assert.match(chosen.hint ?? '', /priority/);
});

test('standard-only runtime does not borrow the primary tier or overwrite a saved preference', () => {
  const chosen = resolveChatModelSpeed({ model: 'openai/model', modelProvider: 'openai', fastMode: 'ultrafast', agentRuntime: { id: 'standard' } },
    [{ ...model, runtimeChoices: [{ agentRuntime: { id: 'standard' }, available: true,
      serviceTiers: ['default'], supportsFastMode: false, supportsServiceTierRecovery: true }] }]);
  assert.equal(chosen.locked, true);
  assert.equal(chosen.current, false);
  assert.equal(chosen.options.find(option => option.value === 'ultrafast')?.disabled, true);
});

test('local model hides the row unless it has a legacy override, which can only be cleared', () => {
  const config = { modelProvider: 'ollama', model: 'local' };
  assert.equal(resolveChatModelSpeed(config, []).visible, false);
  const old = resolveChatModelSpeed({ ...config, fastMode: true }, []);
  assert.equal(old.visible, true);
  assert.deepEqual(old.options.map(option => option.value), [null]);
});

test('the fast command reports the effective speed and its actual source', () => {
  assert.equal(formatChatFastModeStatus({ fastMode: false, effectiveFastMode: 'auto',
    effectiveFastModeSource: 'agent', fastAutoOnSeconds: 25 }), 'Velocidad actual · Automática (25 s) · Agente');
});
