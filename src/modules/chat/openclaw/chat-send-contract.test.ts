import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatPaneCommitFence } from './chat-pane-runtime-view.ts';
import { captureOrdinaryChatSend, matchChatAdmission } from './chat-send-contract.ts';
import { createChatHistoryOwner } from './chat-history-state.ts';
import { createChatOutboxAdmissions, projectChatReceipt, runtimeChangedNotice } from './chat-outbox-admissions.ts';
import type { NativeChatStartup } from '../../../services/openclaw-react-chat.service';
import { readChatAdmissionEvidence } from '../../../lib/chat-composer-draft.ts';
import { createChatTurnQueue } from './chat-outbox-queue.ts';

const conversationId = '35122222-ba21-4a56-930e-01561d6ec72e';
const scope = { principal: 'qa-1', conversationId, sessionKey: `agent:francis:webchat:${conversationId}`, sessionId: 'physical-first' };
const input = { id: 'submission-one', text: 'Cambiar esto', action: 'queue' as const, createdAt: 1, ordinary: true };

test('snapshots escaped Office reference data at submit; an edit keeps that reference', () => {
  const surface = { page: 'office', selection: 'A'.repeat(500) + '\\'.repeat(300), detail: { revision: 'v1', range: 'A1:A4' } };
  let reads = 0;
  const host = { getWorkContext: () => { reads++; return surface; } };
  const item = captureOrdinaryChatSend(host, scope, input)!;
  surface.page = 'calendar';
  surface.detail.range = 'B2';
  assert.equal(item.workContext?.page, 'office');
  assert.equal(item.workContext?.detail?.range, 'A1:A4');
  assert.ok(item.workContext?.selection?.startsWith('A'));
  assert.ok(JSON.stringify(item.workContext.selection).length <= 640);
  assert.equal(Object.isFrozen(item.workContext), true);
  const edited = captureOrdinaryChatSend(host, scope, { ...input, editedItem: item, text: 'Cambio editado' });
  assert.deepEqual(edited?.workContext, item.workContext);
  assert.equal(captureOrdinaryChatSend(host, { ...scope, principal: 'qa-2' }, { ...input, editedItem: item }), null);
  assert.equal(captureOrdinaryChatSend(host, scope, { ...input, ordinary: false })?.workContext, undefined);
  assert.equal(reads, 1);
});

test('keeps the normalized Office selection byte-for-byte after restoring the queue', () => {
  const selection = 'a'.repeat(637) + ' ' + 'b'.repeat(20);
  const item = captureOrdinaryChatSend({ getWorkContext: () => ({
    page: 'office', selection, detail: { revision: 'v1', range: '0:658' },
  }) }, scope, { ...input, id: '35133333-ba21-4a56-930e-01561d6ec72e' })!;
  const stored = new Map<string, string>();
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  };
  assert.equal(createChatTurnQueue(storage).enqueue(scope, item), true);
  const row = createChatTurnQueue(storage).read(scope)[0];
  assert.ok(row);
  const restored = row.item.workContext;
  assert.deepEqual(restored, item.workContext);
  assert.equal(restored?.selection, 'a'.repeat(637));
  assert.equal(restored?.detail?.range, '0:658');
});

test('only the matching receipt admits input in the same incarnation and actor', () => {
  const item = captureOrdinaryChatSend({}, scope, input)!;
  const accepted = { conversation_id: conversationId, client_temp_id: item.id, gateway_run_id: item.id,
    method: 'chat.send', status: 'started', native_session_id: scope.sessionId };
  assert.equal(matchChatAdmission(item, scope, { accepted: true }), null);
  assert.equal(matchChatAdmission(item, scope, { ...accepted, gateway_run_id: 'another-run' }), null);
  assert.equal(matchChatAdmission(item, scope, { ...accepted, status: 'timeout' }), null);
  assert.equal(matchChatAdmission(item, scope, { ...accepted, native_session_id: 'other' }), null);
  assert.equal(matchChatAdmission(item, { ...scope, sessionId: 'physical-second' }, accepted), null);
  assert.equal(matchChatAdmission(item, { ...scope, principal: 'qa-2' }, accepted), null);
  assert.deepEqual(matchChatAdmission(item, scope, accepted), { method: 'chat.send', runId: item.id, status: 'started' });
  const bridged = { ...accepted, method: 'agent', status: 'accepted', gateway_run_id: 'registered-agent-run' };
  assert.equal(matchChatAdmission(item, scope, { ...bridged, native_session_id: undefined }), null);
  assert.equal(matchChatAdmission(item, scope, bridged)?.runId, 'registered-agent-run');
});

test('two consumers cannot send the same unresolved input; a late receipt settles without a retry', async () => {
  const item = captureOrdinaryChatSend({}, scope, input)!;
  const receipt = { conversation_id: conversationId, client_temp_id: item.id, gateway_run_id: item.id,
    run_id: 'core-run', native_session_id: scope.sessionId, method: 'chat.send', status: 'started' };
  let writes = 0;
  let reads = 0;
  let receiptAvailable = false;
  const owner = createChatOutboxAdmissions({ deadlineMs: 1, send: () => { writes++; return true; },
    readReceipt: async () => { reads++; return receiptAvailable ? { ...receipt, run_id: undefined } : undefined; } });
  assert.equal(owner.begin(item, scope), true);
  assert.equal(owner.begin(item, scope), false);
  assert.equal(owner.observeTerminal(scope, item.id, 'core-run'), false);
  await new Promise<void>(resolve => setTimeout(resolve, 10));
  assert.equal(owner.snapshot(scope)?.state, 'unconfirmed');
  assert.equal(owner.snapshot(scope)?.terminal, undefined);
  assert.equal(reads, 1);
  receiptAvailable = true;
  assert.equal(await owner.reconcile(scope), true);
  assert.equal(owner.snapshot(scope)?.state, 'admitted');
  assert.equal(owner.snapshot(scope)?.terminal, false);
  assert.equal(owner.observeReceipt(scope, receipt), true);
  assert.equal(owner.snapshot(scope)?.terminal, true);
  assert.equal(owner.snapshot(scope)?.terminalAllowsQueue, true);
  assert.equal(writes, 1);
  owner.clear();
});

test('out-of-order failure settles an admitted send without advancing its queue', async () => {
  const item = captureOrdinaryChatSend({}, scope, input)!;
  const receipt = { conversation_id: conversationId, client_temp_id: item.id, gateway_run_id: 'gateway-run',
    run_id: 'core-run', native_session_id: scope.sessionId, method: 'agent', status: 'accepted' };
  let resumed = 0;
  const owner = createChatOutboxAdmissions({ deadlineMs: 200,
    send: () => assert.fail('recovery must not send a turn'),
    readReceipt: async () => receipt,
    onRecoveredTerminal: () => { resumed++; },
  });
  assert(owner.restore(item, scope));
  assert.equal(owner.observeTerminal(scope, item.id, 'core-run', { advanceQueue: false }), false);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(owner.snapshot(scope)?.state, 'admitted');
  assert.equal(owner.snapshot(scope)?.terminal, true);
  assert.equal(owner.snapshot(scope)?.terminalAllowsQueue, false);
  assert.equal(resumed, 0);
  owner.clear();
});

test('a lost terminal frame is settled only by a matching durable Gateway result', async () => {
  const item = captureOrdinaryChatSend({}, scope, input)!;
  assert.deepEqual(readChatAdmissionEvidence({ method: 'agent', status: 'accepted', runId: 'registered', sessionId: scope.sessionId }),
    { method: 'agent', status: 'accepted', run: 'registered', session: scope.sessionId });
  const admitted = { conversation_id: conversationId, client_temp_id: item.id, gateway_run_id: 'registered',
    native_session_id: scope.sessionId, method: 'agent', status: 'accepted' };
  const admission = { method: 'agent', status: 'accepted', run_id: 'registered', session_id: scope.sessionId };
  const terminal = { run_id: 'registered', session_id: scope.sessionId };
  let receipt = projectChatReceipt(item, { id: item.id, admission, terminal: { ...terminal, run_id: 'other' } }, false);
  let sends = 0;
  const recovered: string[] = [];
  const owner = createChatOutboxAdmissions({ deadlineMs: 5000, send: () => { sends++; return true; }, readReceipt: async () => receipt,
    onRecoveredTerminal: (turn, result) => {
      assert.equal(turn.id, item.id);
      recovered.push(result.runId);
    } });
  assert.equal(owner.begin(item, scope), true);
  assert.equal(owner.observeTerminal(scope, item.id, 'other-core-run'), false);
  assert.equal(owner.observeReceipt(scope, { ...admitted, run_id: 'core-run' }), true);
  assert.equal(owner.observeTerminal(scope, item.id, 'other-core-run'), false);
  assert.equal(await owner.reconcile(scope), false);
  assert.equal(owner.snapshot(scope)?.terminal, false);
  assert.deepEqual(recovered, []);
  assert.equal(projectChatReceipt(item, { id: item.id, admission: { ...admission, session_id: 'other' }, terminal }, false), undefined);
  receipt = projectChatReceipt(item, { id: item.id, admission, terminal }, false);
  assert.equal(await owner.reconcile(scope), true);
  assert.equal(owner.snapshot(scope)?.terminal, true);
  assert.equal(await owner.reconcile(scope), false);
  assert.deepEqual(recovered, ['registered']);
  assert.equal(sends, 1);
  owner.clear();
});

test('transport requires a reserved identity and, for a composer, a persisted draft marker', () => {
  const item = captureOrdinaryChatSend({}, scope, input)!;
  const events: string[] = [];
  let writable = false;
  let reserved: string | undefined;
  const owner = createChatOutboxAdmissions({ deadlineMs: 200,
    reserve: candidate => {
      events.push('reserve');
      if (writable) reserved = candidate.id;
      return writable;
    },
    send: candidate => {
      assert.equal(reserved, candidate.id);
      events.push('transport');
      return false;
    },
    onSettled: candidate => {
      assert.equal(reserved, candidate.id);
      reserved = undefined;
      events.push('release');
    },
    readReceipt: async () => undefined,
  });
  assert.equal(owner.begin(item, scope), false);
  assert.deepEqual(events, ['reserve']);
  assert.equal(owner.snapshot(scope), undefined);
  writable = true;
  events.length = 0;
  assert.equal(owner.begin(item, scope, () => {
    events.push('draft');
    return false;
  }), false);
  assert.deepEqual(events, ['reserve', 'draft', 'release']);
  assert.equal(owner.snapshot(scope), undefined);
  assert.equal(reserved, undefined);
  events.length = 0;
  assert.equal(owner.begin(item, scope, candidate => {
    assert.equal(candidate.id, reserved);
    events.push('draft');
    return true;
  }), false);
  assert.deepEqual(events, ['reserve', 'draft', 'transport', 'release']);
  assert.equal(owner.snapshot(scope)?.state, 'rejected');
  assert.equal(reserved, undefined);
});

test('a lost connection retires the ACK wait immediately, preserving the attempt for receipt recovery', async () => {
  const item = captureOrdinaryChatSend({}, scope, input)!;
  const sends: string[] = [];
  const reads: string[] = [];
  const owner = createChatOutboxAdmissions({ deadlineMs: 5000,
    send: candidate => { sends.push(candidate.id); return true; },
    readReceipt: async candidate => { reads.push(candidate.id); return undefined; },
  });
  assert(owner.begin(item, scope));
  assert.equal(owner.snapshot(scope)?.state, 'waiting-ack');
  owner.connectionLost();
  assert.equal(owner.snapshot(scope)?.state, 'unconfirmed');
  assert.equal(owner.snapshot(scope)?.item, item);
  assert.deepEqual(reads, []);
  assert.equal(owner.begin({ ...item, id: 'another-pane' }, scope), false);
  await owner.reconcile(scope);
  assert.deepEqual(reads, [item.id]);
  assert.deepEqual(sends, [item.id]);
  owner.clear();
});

test('reconnection during a receipt read schedules one follow-up for the same attempt', async () => {
  const item = captureOrdinaryChatSend({}, scope, input)!;
  const reads: { signal: AbortSignal; finish: (value: unknown) => void }[] = [];
  const owner = createChatOutboxAdmissions({ deadlineMs: 200,
    send: () => assert.fail('receipt recovery is read-only'),
    readReceipt: (requested, signal) => {
      assert.equal(requested, item);
      return new Promise(finish => { reads.push({ signal, finish }); });
    },
  });
  assert(owner.restore(item, scope));
  const first = owner.reconcile(scope);
  assert.equal(await owner.reconcile(scope, true), false);
  assert.equal(await owner.reconcile(scope, true), false);
  assert.equal(reads.length, 1);
  reads[0]!.finish(undefined);
  assert.equal(await first, false);
  assert.equal(reads.length, 2);

  await owner.reconcile(scope, true);
  owner.retire(scope);
  assert.equal(reads[1]?.signal.aborted, true);
  reads[1]!.finish(undefined);
  await Promise.resolve();
  assert.equal(reads.length, 2, 'retiring the scope cancels its queued read');
  assert.equal(owner.snapshot(scope), undefined);
});

test('a durable pre-dispatch rejection releases only the original scope without replaying a queued message', async () => {
  const item = captureOrdinaryChatSend({ getWorkContext: () => ({ page: 'notes', file: 'original' }) }, scope, input)!;
  const queued = createChatTurnQueue();
  queued.enqueue(scope, item);
  assert(queued.drain(scope, () => true));
  const rejection = { code: 'CORE_CHAT_RUNTIME_CHANGED', session_id: 'other' };
  let durable = { id: item.id, rejection };
  let released = 0;
  const owner = createChatOutboxAdmissions({ deadlineMs: 200,
    send: () => assert.fail('checking a failed submission must not send'),
    readReceipt: async candidate => projectChatReceipt(candidate, durable, false),
    onRejected: rejected => { released++; queued.hold(rejected.scope, rejected.id, 'corrected-submission'); },
  });
  assert(owner.restore(item, scope));
  assert.equal(await owner.reconcile(scope), false);
  assert.equal(queued.read(scope)[0]?.state, 'pending');
  durable = { ...durable, rejection: { ...rejection, session_id: scope.sessionId } };
  assert.equal(await owner.reconcile(scope), true);
  assert.deepEqual(owner.snapshot(scope), { item, state: 'rejected', detail: runtimeChangedNotice });
  assert.equal(await owner.reconcile(scope), false);
  assert.equal(released, 1);
  assert.equal(queued.drain(scope, () => assert.fail('automatic retry is forbidden')), false);
  assert(queued.drain(scope, retry => retry.id === 'corrected-submission' && retry.workContext?.file === 'original', true));
});

test('the queued owner holds edits and uncertain delivery across panes and reload', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } };
  const id = '5377aac0-62a4-4c6c-b4cb-809391492329';
  const item = captureOrdinaryChatSend({ getWorkContext: () => ({ page: 'notes', file: 'note-a' }) }, scope, { ...input, id })!;
  const owner = createChatTurnQueue(storage);
  assert(owner.enqueue(scope, item));
  assert.equal(owner.enqueue(scope, item), false);
  assert(owner.beginEdit(scope, id));
  assert.equal(owner.beginEdit(scope, id), false);
  assert.equal(owner.hasEdit(scope.principal, scope.conversationId), true);
  assert.equal(owner.hasEdit('other-actor', scope.conversationId), false);
  assert.equal(owner.remove(scope, id), false);
  assert.equal(owner.drain(scope, () => assert.fail('an edited item cannot dispatch')), false);
  assert(owner.replace(scope, { ...item, text: 'edited', workContext: { page: 'notes', file: 'note-b' } }));
  owner.endEdit(scope, id);
  assert.equal(owner.hasEdit(scope.principal, scope.conversationId), false);
  let dispatched = 0;
  assert(owner.drain(scope, sent => { dispatched++; assert.equal(sent.workContext?.file, 'note-a'); return true; }));
  assert.equal(owner.drain(scope, () => assert.fail('one pending dispatch per item')), false);
  const restored = createChatTurnQueue(storage);
  assert.equal(restored.read(scope)[0]?.state, 'pending');
  assert.equal(restored.drain(scope, () => assert.fail('reload must not resend'), true), false);
  assert.equal(restored.read({ ...scope, principal: 'other-actor' }).length, 0);
  assert.equal(restored.read({ ...scope, sessionId: 'replacement' }).length, 0);
  assert.equal(restored.remove(scope, id), false);
  assert.equal(restored.remove(scope, id, true), true);
  assert.equal(dispatched, 1);
});

test('queue ordering never passes an uncertain head and preserves the captured source after reload', () => {
  const entries = new Map<string, string>();
  const persistence = { getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); }, removeItem: (key: string) => { entries.delete(key); } };
  const queue = createChatTurnQueue(persistence);
  const first = '5377aac0-62a4-4c6c-b4cb-809391492329';
  const second = '5377aac0-62a4-4c6c-b4cb-809391492330';
  for (const id of [first, second]) queue.enqueue(scope, captureOrdinaryChatSend({
    getWorkContext: () => ({ page: 'notes', file: id }),
  }, scope, { ...input, id })!);
  assert(queue.move(scope, second, -1));
  assert(queue.drain(scope, sent => sent.id === second && sent.workContext?.file === second));
  assert.equal(queue.move(scope, first, -1), false);
  const restored = createChatTurnQueue(persistence).read(scope);
  assert.deepEqual(restored.map(row => [row.item.id, row.item.workContext?.file, row.state]),
    [[second,second,'pending'], [first,first,'held']]);
});

test('reload keeps drafts and exact receipt checks when required context cannot be restored', () => {
  const entries = new Map<string, string>();
  const persistence = { getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); }, removeItem: (key: string) => { entries.delete(key); } };
  const queue = createChatTurnQueue(persistence);
  const first = '5377aac0-62a4-4c6c-b4cb-809391492329';
  const second = '5377aac0-62a4-4c6c-b4cb-809391492330';
  const third = '5377aac0-62a4-4c6c-b4cb-809391492331';
  const contextual = { getWorkContext: () => ({ page: 'notes', file: 'original' }) };
  queue.enqueue(scope, captureOrdinaryChatSend(contextual, scope, { ...input, id: first })!);
  queue.enqueue(scope, captureOrdinaryChatSend(contextual, scope, { ...input, id: second })!);
  queue.enqueue(scope, captureOrdinaryChatSend({}, scope, { ...input, id: third })!);
  assert(queue.drain(scope, () => true));
  const [key, json] = Array.from(entries.entries())[0]!;
  const rows = JSON.parse(json);
  delete rows[0].item.workContext;
  rows[1].item.workContext.detail = { itemType: ['invalid'] };
  entries.set(key, JSON.stringify(rows));

  const restored = createChatTurnQueue(persistence);
  assert.deepEqual(restored.read(scope).map(row => [row.item.id, row.item.text, row.state, row.workContextUnavailable]), [
    [first, input.text, 'pending', true], [second, input.text, 'held', true], [third, input.text, 'held', undefined],
  ]);
  assert.equal(restored.remove(scope, first), false, 'an uncertain receipt still has to be reconciled');
  restored.hold(scope, first);
  assert.equal(restored.drain(scope, () => assert.fail('never resend without the original context'), true), false);
  assert(restored.remove(scope, first));
  assert.equal(restored.drain(scope, () => assert.fail('malformed context blocks just this draft'), true), false);
  assert(restored.remove(scope, second));
  assert(restored.drain(scope, item => item.id === third && item.workContext === undefined, true));
});

test('reload keeps ordered drafts and blocks delivery after missing or malformed attachments', () => {
  const entries = new Map<string, string>();
  const storage = { getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); }, removeItem: (key: string) => { entries.delete(key); } };
  const queue = createChatTurnQueue(storage);
  const files = [
    { id: 'first-file', filepath: '/qa/first.txt', filename: 'first.txt', mime_type: 'text/plain', size_bytes: 12 },
    { id: 'second-file', filepath: '/qa/second.txt', filename: 'second.txt', mime_type: 'text/plain', size_bytes: 16 },
  ];
  const ids = ['5377aac0-62a4-4c6c-b4cb-809391492329', '5377aac0-62a4-4c6c-b4cb-809391492330',
    '5377aac0-62a4-4c6c-b4cb-809391492331'];
  for (const id of ids) assert(queue.enqueue(scope, captureOrdinaryChatSend({}, scope, { ...input, id, attachments: files })!));
  assert(queue.drain(scope, () => true));
  const [key, original] = Array.from(entries.entries())[0]!;
  const rows = JSON.parse(original);
  rows[0].item.attachments = { broken: true };
  rows[1].item.attachments = [files[0]];
  entries.set(key, JSON.stringify(rows));

  const restored = createChatTurnQueue(storage);
  assert.deepEqual(restored.read(scope).map(row => [row.item.id, row.item.text, row.state, row.attachmentsUnavailable]), [
    [ids[0], input.text, 'pending', true], [ids[1], input.text, 'held', true], [ids[2], input.text, 'held', undefined],
  ]);
  assert.equal(restored.remove(scope, ids[0]!), false);
  restored.hold(scope, ids[0]!);
  assert.equal(restored.drain(scope, () => assert.fail('missing files cannot be sent'), true), false);
  assert(restored.remove(scope, ids[0]!));
  assert.deepEqual(restored.read(scope)[0]?.item.attachments, [files[0]]);
  assert.equal(restored.drain(scope, () => assert.fail('incomplete attachments cannot be sent'), true), false);
  assert(restored.remove(scope, ids[1]!));
  assert(restored.drain(scope, item => {
    assert.deepEqual(item.attachments, files);
    return true;
  }, true));
});

test('queue writes must succeed before admitting a draft or dispatching the head', () => {
  const entries = new Map<string, string>();
  let writable = false;
  let failures = 0;
  const store = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (!writable) throw Error('storage unavailable');
      entries.set(key, value);
    },
    removeItem: (key: string) => { entries.delete(key); },
  };
  const queue = createChatTurnQueue(store, () => { failures++; });
  const item = captureOrdinaryChatSend({}, scope, { ...input, id: '5377aac0-62a4-4c6c-b4cb-809391492329' })!;
  assert.equal(queue.enqueue(scope, item), false);
  assert.deepEqual(queue.read(scope), []);
  writable = true;
  assert(queue.enqueue(scope, item));
  writable = false;
  assert.equal(queue.drain(scope, () => assert.fail('dispatch requires a durable pending row')), false);
  assert.equal(queue.read(scope)[0]?.state, 'queued');
  assert.equal(createChatTurnQueue(store).read(scope)[0]?.state, 'held');
  writable = true;
  assert(queue.drain(scope, dispatched => {
    assert.equal(dispatched.id, item.id);
    assert.equal(createChatTurnQueue(store).read(scope)[0]?.state, 'pending');
    return true;
  }));
  assert.equal(failures, 2);
});

test('a transient read failure never treats a saved queue as an empty writable lane', () => {
  const entries = new Map<string, string>();
  let readable = true;
  const storage = {
    getItem: (key: string) => {
      if (!readable) throw Error('storage unavailable');
      return entries.get(key) ?? null;
    },
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); },
  };
  const queue = createChatTurnQueue(storage);
  const old = captureOrdinaryChatSend({}, scope, { ...input, id: '5377aac0-62a4-4c6c-b4cb-809391492329' })!;
  const next = captureOrdinaryChatSend({}, scope, { ...input, id: '5377aac0-62a4-4c6c-b4cb-809391492330' })!;
  assert(queue.enqueue(scope, old));
  const before = Array.from(entries.entries());
  readable = false;
  const failures: string[] = [];
  const restored = createChatTurnQueue(storage, operation => { failures.push(operation); });
  assert.deepEqual(restored.read(scope), []);
  assert.equal(restored.isReadable(scope), false);
  assert.equal(restored.enqueue(scope, next), false);
  assert.equal(restored.drain(scope, () => assert.fail('the queue has not been read'), true), false);
  assert.deepEqual(failures, ['read', 'read']);
  assert.deepEqual(Array.from(entries.entries()), before);
  readable = true;
  assert(restored.isReadable(scope));
  assert(restored.enqueue(scope, next));
  assert.deepEqual(restored.read(scope).map(row => row.item.id), [old.id, next.id]);
});

test('an unreadable head or duplicate preserves the stored queue and prevents later dispatch', () => {
  const next = captureOrdinaryChatSend({}, scope, { ...input, id: '5377aac0-62a4-4c6c-b4cb-809391492330' })!;
  const valid = { state: 'queued', item: next };
  const other = { ...next, scope: { ...scope, principal: 'different-actor' } };
  for (const bad of [
    { state: 'pending', item: { ...next, id: 'malformed' } },
    { state: 'pending', item: other },
    { state: 'unknown', item: next },
    valid,
  ]) {
    const stored = JSON.stringify([bad, valid]);
    const queue = createChatTurnQueue({
      getItem: () => stored,
      setItem: () => assert.fail('partial queue must remain intact'),
      removeItem: () => assert.fail('partial queue must remain intact'),
    });
    assert.equal(queue.isReadable(scope), false);
    assert.equal(queue.drain(scope, () => assert.fail('a later message cannot pass the unreadable row'), true), false);
    assert.equal(queue.remove(scope, next.id), false);
  }
});

test('hidden DOM commit is parked, completed at reveal and cancelled when a pane is disposed', async () => {
  const fence = createChatPaneCommitFence();
  let result: boolean | undefined;
  const work = fence.awaitDomCommit().then(value => { result = value; });
  fence.commitRender(false, () => assert.fail('hidden pane is parked'));
  await Promise.resolve();
  assert.equal(result, undefined);
  fence.commitRender(true, () => assert.equal(result, undefined));
  await work;
  assert.equal(result, true);
  const later = fence.awaitDomCommit();
  fence.dispose();
  assert.equal(await later, false);
  assert.equal(await fence.awaitDomCommit(), false);
});

test('history waits for presentation and rejects a previous connection or revoked result', async () => {
  const requests: { signal: AbortSignal; complete: (snapshot: NativeChatStartup) => void }[] = [];
  const history = createChatHistoryOwner(scope, (_id, signal) =>
    new Promise(complete => { requests.push({ signal, complete }); }));
  const historyResult = (session_id: string) => ({ session_key: scope.sessionKey, session_id, history: { messages: [] } });
  history.present({ connected: true, presented: false, epoch: 1 });
  assert.equal(history.snapshot().phase, 'pending-presentation');
  assert.equal(requests.length, 0);
  history.present({ connected: true, presented: true, epoch: 1 });
  history.present({ connected: false, presented: true, epoch: 1 });
  assert.equal(requests[0]?.signal.aborted, true);
  history.present({ connected: true, presented: true, epoch: 2 });
  requests[0]?.complete(historyResult('old'));
  requests[1]?.complete(historyResult('current'));
  await Promise.resolve();
  assert.equal(history.snapshot().snapshot?.session_id, 'current');
  history.refresh();
  history.revoke();
  requests[2]?.complete(historyResult('revoked'));
  await Promise.resolve();
  assert.deepEqual(history.snapshot(), { phase: 'denied' });
  history.dispose();
});
