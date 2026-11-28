import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatWorkspace } from '@/stores/chat-workspace.store';
import { projectLegacyResultTabs } from './chat-side-panel-legacy-migration.ts';

const conversationId = 'qa-conversation';
const browser = `browser:${conversationId}`;
const board = `board:${conversationId}`;
const app = 'app:one';
const unrelated = 'app:foreign';
const workspace: ChatWorkspace = {
  resources: {
    [app]: { id: app, kind: 'app', sourceConversationId: conversationId, title: 'App', view: null },
    [unrelated]: { id: unrelated, kind: 'app', sourceConversationId: 'other', title: 'Other App', view: null },
  },
  openIds: [unrelated, browser, 'missing-document', app, board], activeId: app, panelOpen: true,
  seen: true, closedIds: [], epoch: 0, revoked: false,
};

test('converts ordered saved results after conversation admission without copying any descriptors', () => {
  const before = structuredClone(workspace);
  assert.deepEqual(projectLegacyResultTabs(workspace, conversationId), {
    slots: ['browser', 'dashboard'], active: 'dashboard', visible: true,
  });
  assert.deepEqual(workspace, before);
});

test('never opens a revoked, missing or foreign result', () => {
  assert.equal(projectLegacyResultTabs({ ...workspace, revoked: true }, conversationId), undefined);
  assert.deepEqual(projectLegacyResultTabs({ ...workspace, activeId: unrelated }, conversationId), {
    slots: ['browser', 'dashboard'], active: null, visible: false,
  });
  assert.equal(projectLegacyResultTabs({ ...workspace, openIds: ['missing-document'] }, conversationId), undefined);
});
