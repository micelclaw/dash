import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { buildSessionsRead, completeArchivedSelection, initialSessionsView, orderSessions, sameSession, sessionsReturnFor } from './personal-sessions.ts';
import { groupSessionRows } from './session-grouping.ts';

test('the compact Sessions roster keeps the native archive scope and page offset', () => {
  assert.deepEqual(buildSessionsRead(initialSessionsView), { kind: 'list', body: { limit: 50 } });
  assert.deepEqual(buildSessionsRead({ status: 'archived', filter: '  a title ', offset: 50, transcript: '' }), {
    kind: 'list', body: { search: 'a title', archived: true, limit: 50, offset: 50 },
  });
});

test('native group order keeps empty named categories and uses calendar dates before pagination', () => {
  const now = new Date(2026, 10, 25, 20).getTime();
  const time = (day: number) => new Date(2026, 10, day, 8).getTime();
  const rows = [
    { key: 'agent:main:main', updatedAt: time(17) },
    { key: 'agent:main:dashboard:3', category: 'D', updatedAt: time(24) },
    { key: 'agent:main:dashboard:2', category: 'Z', updatedAt: time(25) },
    { key: 'agent:main:cron:1', updatedAt: time(25), kind: 'direct' },
    { key: 'agent:main:dashboard:1', category: 'Z', updatedAt: time(21) },
    { key: 'agent:main:dashboard:0' },
  ];
  assert.deepEqual(groupSessionRows(rows, 'date', [], now).map(group => [group.id, group.rows.length]),
    [['today', 2], ['yesterday', 1], ['week', 1], ['older', 1], ['', 1]]);
  assert.deepEqual(groupSessionRows(rows, 'category', ['Z', 'Empty']).map(group => [group.id, group.rows.length]),
    [['Z', 2], ['Empty', 0], ['D', 1], ['', 3]]);
  assert.equal(groupSessionRows(rows, 'kind', [])[0]?.id, 'cron');
});

test('transcript search traverses the visible roster regardless of the current page', () => {
  assert.deepEqual(buildSessionsRead({ status: 'all', filter: ' title ', offset: 100, transcript: ' exact phrase ' }), {
    kind: 'search', body: { query: 'exact phrase', scope: { search: 'title', archived: 'all' } },
  });
});

test('the filter popover sends explicit sources and only applies recency to the active roster', () => {
  const fields = { ...initialSessionsView, activeMinutes: 15, includeGlobal: false, includeUnknown: true };
  assert.deepEqual(buildSessionsRead(fields), {
    kind: 'list', body: { activeMinutes: 15, includeGlobal: false, includeUnknown: true, limit: 50 },
  });
  assert.deepEqual(buildSessionsRead({ ...fields, status: 'archived' }), {
    kind: 'list', body: { includeGlobal: false, includeUnknown: true, archived: true, limit: 50 },
  });
});

test('native pin order takes priority over both table sort columns', () => {
  const initial = [{ key: 'a', updatedAt: 20 }, { key: 'b', pinnedAt: 10, updatedAt: 10 }, { key: 'c', updatedAt: 30 }];
  assert.deepEqual(orderSessions(initial, 'key', false).map(row => row.key), ['b', 'a', 'c']);
  assert.deepEqual(orderSessions(initial, 'updated', true).map(row => row.key), ['b', 'c', 'a']);
});

test('archive cleanup captures exactly a complete and deletable scope', () => {
  const first = { key: 'agent:qa--francis:one', sessionId: 'one', lifecycleRevision: 'rev',
    updatedAt: 100, archived: true, kind: 'direct' };
  const second = { ...first, key: 'agent:qa--francis:two', sessionId: 'two' };
  const full = { sessions: [first, second], count: 2, totalCount: 2, hasMore: false };
  assert.deepEqual(completeArchivedSelection(full).map(item => item.target.sessionId), ['one', 'two']);
  for (const refused of [
    { ...full, hasMore: true }, { ...full, totalCount: 3 }, { ...full, offset: 1 },
    { ...full, sessions: [first, first] }, { ...full, sessions: [first, { ...second, archived: false }] },
    { ...full, sessions: [first, { ...first, sessionId: 'replacement' }] },
    { ...full, sessions: [first, { ...second, updatedAt: undefined }] },
    { ...full, sessions: [first, { ...second, isMain: true }] },
  ]) assert.deepEqual(completeArchivedSelection(refused), []);
});

test('the history return restores only the same login and exact session incarnation', () => {
  const selected = { key: 'agent:qa--francis:webchat:id', sessionId: 'observed' };
  const state = { sessionsReturn: { identity: 'actor:7', view: { ...initialSessionsView, transcript: 'phrase', selected } } };
  assert.equal(sessionsReturnFor(state, 'actor:7')?.view.transcript, 'phrase');
  assert.equal(sessionsReturnFor(state, 'actor:8'), undefined);
  assert.equal(sessionsReturnFor(state, 'other:7'), undefined);
  assert(sameSession(selected, { ...selected, archived: true }));
  assert(!sameSession(selected, { ...selected, sessionId: 'new-incarnation' }));
  assert(!sameSession(selected, { ...selected, key: 'agent:qa--francis:webchat:other' }));
});
