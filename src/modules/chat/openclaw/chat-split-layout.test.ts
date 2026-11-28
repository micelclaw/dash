import assert from 'node:assert/strict';
import test from 'node:test';
import { ChatPageRetainedSessions } from './chat-page-retained-sessions.ts';
import { findPane, resizeColumns, resizePanes, singlePaneLayout, splitRatio, type ChatSplitLayout } from './chat-split-layout.ts';

test('resizing changes only the boundary pair and clamps each side to 15%', () => {
  const layout: ChatSplitLayout = {
    ...singlePaneLayout('c1', 'p1', 'first'),
    columnWeights: [0.25, 0.25, 0.5],
    columns: [
      { id: 'c1', panes: [{ id: 'p1', sessionKey: 'first' }], paneWeights: [1] },
      { id: 'c2', panes: [{ id: 'p2', sessionKey: 'second' }, { id: 'p3', sessionKey: 'third' }], paneWeights: [0.5, 0.5] },
      { id: 'c3', panes: [{ id: 'p4', sessionKey: 'fourth' }], paneWeights: [1] },
    ],
  };
  const horizontal = resizeColumns(layout, 0, 0.99);
  assert.equal(splitRatio(horizontal.columnWeights, 0, 'columns'), 0.85);
  assert.equal(horizontal.columnWeights[2], 0.5);
  assert.equal(horizontal.columns, layout.columns);
  const vertical = resizePanes(horizontal, 'c2', 0, -1);
  assert.deepEqual(findPane(vertical, 'p3')?.column.paneWeights, [0.15, 0.85]);
  assert.equal(vertical.columns[0], layout.columns[0]);
  assert.equal(vertical.columnWeights, horizontal.columnWeights);
});

test('retains an edit over navigation, using a temporary overflow slot when all editors are dirty', () => {
  const dirty = new Set(['first', 'second', 'third']);
  const evictions: string[] = [];
  const owner = new ChatPageRetainedSessions((pane, session) => ({
    hasQueuedMessageEdit: pane === 'left' && dirty.has(session),
    prepareForEviction: () => evictions.push(session),
  }));
  const show = (sessionKey: string) => owner.retain([{ id: 'left', sessionKey }, { id: 'right', sessionKey: 'other' }]);
  show('first');
  show('second');
  show('third');
  assert.deepEqual(show('fourth').get('left'), ['first', 'second', 'third', 'fourth']);
  assert.deepEqual(evictions, []);
  dirty.delete('second');
  const compacted = show('first');
  assert.equal(compacted.get('left')?.[0], 'first');
  assert.equal(compacted.get('left')?.[2], 'third');
  assert.deepEqual(evictions, ['second']);
  assert.equal(compacted.get('right')?.[0], 'other');
  owner.discardPane('left');
  assert.equal(show('fourth').get('left')?.[0], 'fourth');
});
