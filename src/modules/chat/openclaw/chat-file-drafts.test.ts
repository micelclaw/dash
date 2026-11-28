import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatFileDraftKey, clearChatFileDrafts, readChatFileDraft, retainChatFileDraft } from './chat-file-drafts.ts';

test('retains an unconfirmed write only for the original actor, pane, session and path', () => {
  const scope = { conversationId: 'conversation', sessionId: 'physical-session' };
  const key = chatFileDraftKey(scope, 'actor:1', 'pane', 'draft.txt');
  const draft = { original: 'original', content: 'new text', revision: 'initial', identity: 'workspace-file' };
  retainChatFileDraft(key, draft, 'saving');
  assert.deepEqual(readChatFileDraft(key), { draft, write: 'uncertain' });
  for (const other of [
    chatFileDraftKey(scope, 'actor:2', 'pane', 'draft.txt'),
    chatFileDraftKey(scope, 'actor:1', 'other-pane', 'draft.txt'),
    chatFileDraftKey(scope, 'actor:1', 'pane', 'other.txt'),
    chatFileDraftKey({ ...scope, sessionId: 'recreated-session' }, 'actor:1', 'pane', 'draft.txt'),
  ]) assert.equal(readChatFileDraft(other), undefined);
  clearChatFileDrafts();
  assert.equal(readChatFileDraft(key), undefined);
});
