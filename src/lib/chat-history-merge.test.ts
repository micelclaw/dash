import assert from 'node:assert/strict';
import test from 'node:test';
import type { Message } from '../types/chat';
import { mergeChatHistory } from './chat-history-merge.ts';

const row = (id: string, overrides: Partial<Message> = {}): Message => ({
  id, role: 'user', conversation_id: 'conversation', content: 'El mismo texto',
  timestamp: '2026-11-25T17:00:00Z', ...overrides,
});

test('history confirms the same submission, leaving distinct identical prompts intact', () => {
  const persisted = row('durable', { client_temp_id: 'temp-one' });
  const existing = [row('temp-one'), row('temp-two')];
  const merged = mergeChatHistory([persisted], existing);
  assert.deepEqual(merged.map(message => message.id), ['durable', 'temp-two']);
  assert.deepEqual(mergeChatHistory([persisted], merged), merged);
});

test('an authoritative replacement drops old rows but keeps a proven new push and approvals', () => {
  const approval = row('approval', { role: 'assistant', approval: {
    id: 'approval', operation: 'fixture', summary: 'Pendiente', level: 2, status: 'pending', expires_at: '',
  } });
  assert.deepEqual(mergeChatHistory([row('durable')], [row('old'), approval, row('new')],
    new Set(['old', 'approval'])).map(message => message.id), ['durable', 'approval', 'new']);
});
