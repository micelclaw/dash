import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatHistoryOwner } from './chat-history-state.ts';
import { coalesceChatActivity, groupChatHistory } from './chat-thread-grouping.ts';
import { coalesceAgentRunFrames, splitActiveRunActivity } from './chat-agent-run-grouping.ts';
import { projectNativeHistoryActivity } from './chat-history-activity.ts';
import { shouldRenderPresentedTool } from '../../../config/tool-rendering.ts';
import { groupChatToolCalls } from './chat-nested-tool-groups.ts';
import { chatEntityReferenceKey, markdownEntityReferences, renderedMarkdownEntityKeys } from './chat-entity-reference-keys.ts';
import { mergeLedgerToolRecord, normalizeToolCallRecord } from '../../../lib/tool-call-record.ts';
import { stripInternalRuntimeContext } from './chat-display-text.ts';
import { splitAssistantReply } from '../../../lib/openclaw-chat/assistant-reply-text.ts';
import type { NativeChatPendingInput, NativeChatStartup } from '../../../services/openclaw-react-chat.service';

const route = { principal: 'qa-ordinary', conversationId: 'conversation' };
const session_key = 'agent:qa:webchat:conversation';
const row = (id: string, text: string) => ({ role: 'user', content: text, __openclaw: { id } });
const snapshot = (session_id: string, messages: unknown[], olderCursor?: string) =>
  ({ session_key, session_id, history: { messages, olderCursor } });

test('shared pending input custody pages once and checks an uncertain dismissal by reading only', async () => {
  const cancelled: NativeChatPendingInput = { id: 'cancelled', state: 'cancelled', queued: false, accepted_at: 100, text: 'Primer mensaje' };
  const active: NativeChatPendingInput = { id: 'live', state: 'queued', queued: true, accepted_at: 110, text: 'En cola' };
  const current: NativeChatStartup = { ...snapshot('durable', [row('past', 'Historial')]), access: 'owner',
    pending_inputs: { items: [active, cancelled], total: 3, next_before: 90, queued_count: 1 } };
  let writes = 0;
  let reads = 0;
  let pageReads = 0;
  const owner = createChatHistoryOwner(route, async () => {
    reads++;
    return current;
  }, undefined, {
    read: async (scope, before) => {
      assert.deepEqual(scope, { conversationId: route.conversationId, sessionId: 'durable', sessionKey: session_key });
      assert.equal(before, 90);
      pageReads++;
      return { items: [cancelled, { ...cancelled, id: 'past-cancelled' }], total: 3, queued_count: 1 };
    },
    dismiss: async (scope, id) => {
      assert.equal(scope.sessionId, 'durable');
      assert.equal(id, cancelled.id);
      writes++;
      throw new Error('RPC reply lost');
    },
  });
  owner.present({ connected: true, presented: true, epoch: 1 });
  await Promise.resolve();
  const page = owner.loadPending();
  assert.equal(await owner.loadPending(), false);
  assert.equal(await page, true);
  assert.equal(pageReads, 1);
  assert.deepEqual(owner.snapshot().snapshot?.pending_inputs?.items.map(item => item.id), ['live', 'cancelled', 'past-cancelled']);
  assert.equal(await owner.dismissPending('live'), false);
  assert.equal(await owner.dismissPending('cancelled'), false);
  assert.equal(owner.snapshot().pending, 'unconfirmed');
  assert.equal(await owner.dismissPending('cancelled'), false);
  owner.refresh();
  await Promise.resolve();
  assert.equal(reads, 2);
  assert.equal(writes, 1);
  assert.deepEqual(owner.snapshot().snapshot?.history.messages, current.history.messages);
});

test('an older history page cannot clear an unresolved dismissal or allow a duplicate write', async () => {
  for (const pageFails of [false, true]) {
    const cancelled: NativeChatPendingInput = { id: 'cancelled', state: 'cancelled', queued: false, accepted_at: 100, text: 'Entrada retenida' };
    const first: NativeChatStartup = { ...snapshot('physical', [row('tail', 'Historial')], 'before'), access: 'owner',
      pending_inputs: { items: [cancelled], total: 1, queued_count: 0 } };
    const page = Promise.withResolvers<NativeChatStartup>();
    let writes = 0;
    let reads = 0;
    const owner = createChatHistoryOwner(route, async () => {
      reads++;
      return reads === 1 ? first : { ...first, pending_inputs: { items: [], total: 0, queued_count: 0 } };
    }, () => page.promise, {
      read: async () => { throw Error('Unexpected pending page'); },
      dismiss: async () => {
        writes++;
        throw Error('Receipt unavailable');
      },
    });
    owner.present({ epoch: 1, connected: true, presented: true });
    await Promise.resolve();
    assert.equal(await owner.dismissPending(cancelled.id), false);
    assert.equal(owner.snapshot().pending, 'unconfirmed');
    const older = owner.loadOlder();
    assert.equal(owner.snapshot().pending, 'unconfirmed');
    if (pageFails) page.reject(Object.assign(new Error('Page unavailable'), { status: 503 }));
    else page.resolve(snapshot('physical', [row('prior', 'Página anterior')]));
    assert.equal(await older, !pageFails);
    assert.equal(owner.snapshot().pending, 'unconfirmed');
    assert.equal(await owner.dismissPending(cancelled.id), false);
    assert.equal(writes, 1);
    owner.refresh();
    await Promise.resolve();
    assert.equal(reads, 2);
    assert.equal(owner.snapshot().pending, undefined);
    assert.deepEqual(owner.snapshot().snapshot?.pending_inputs?.items, []);
    owner.dispose();
  }
});

test('disconnecting during dismissal keeps its uncertainty until a successful read', async () => {
  const connected = { epoch: 1, connected: true, presented: true };
  const cancelled: NativeChatPendingInput = { id: 'cancelled', state: 'cancelled', queued: false, accepted_at: 100, text: 'Entrada retenida' };
  const first: NativeChatStartup = { ...snapshot('physical', [row('tail', 'Historial')]), access: 'owner',
    pending_inputs: { items: [cancelled], total: 1, queued_count: 0 } };
  const receipt = Promise.withResolvers<void>();
  let reads = 0;
  let writes = 0;
  let writeSignal: AbortSignal | undefined;
  const owner = createChatHistoryOwner(route, async () => {
    if (++reads === 2) throw Object.assign(Error('Startup unavailable'), { status: 500 });
    return reads === 1 ? first : { ...first, pending_inputs: { items: [], total: 0, queued_count: 0 } };
  }, undefined, {
    read: async () => { throw Error('Unexpected pending page'); },
    dismiss: async (_scope, _id, signal) => {
      writes++;
      writeSignal = signal;
      return receipt.promise;
    },
  });
  owner.present(connected);
  await Promise.resolve();
  const write = owner.dismissPending(cancelled.id);
  owner.present({ ...connected, connected: false });
  assert.equal(writeSignal?.aborted, true);
  assert.equal(owner.snapshot().pending, 'unconfirmed');
  receipt.resolve();
  assert.equal(await write, false);
  owner.present(connected);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(owner.snapshot().phase, 'failed');
  assert.equal(owner.snapshot().pending, 'unconfirmed');
  assert.equal(await owner.dismissPending(cancelled.id), false);
  owner.refresh();
  await Promise.resolve();
  assert.equal(owner.snapshot().pending, undefined);
  assert.deepEqual(owner.snapshot().snapshot?.pending_inputs?.items, []);
  assert.equal(reads, 3);
  assert.equal(writes, 1);
  owner.dispose();
});

test('transcript independently folds adjacent operations and hides only explicitly phased commentary', () => {
  const signature = (phase: string) => JSON.stringify({ v: 1, phase });
  const groups = groupChatHistory([row('question', 'Pregunta'),
    { role: 'assistant', phase: 'commentary', content: 'Buscando…', __openclaw: { id: 'activity-a', runId: 'r1' } },
    { role: 'toolResult', content: 'Operación' },
    { role: 'assistant', content: '', __openclaw: { id: 'activity-b', runId: 'r1' } },
    { role: 'assistant', content: [
      { type: 'text', text: 'Encontrado', textSignature: signature('commentary') },
      { type: 'text', text: 'Respuesta', textSignature: signature('final_answer') },
    ], __openclaw: { id: 'answer', runId: 'r1' } },
  ], new Set(['activity-a', 'activity-b']), undefined, undefined, false, false);
  const projected = coalesceChatActivity(groups);
  assert.deepEqual(projected.flatMap(group => group.messages.map(message => message.text)), ['Pregunta', '', '', 'Respuesta']);
  assert.deepEqual(projected[1]?.messages.map(message => message.activitySourceId), ['activity-a', 'activity-b']);
  assert.equal(projected[2]?.messages[0]?.sourceMessageId, 'answer');
});

test('completed work shares a run frame and leaves actions and attribution with the real reply', () => {
  const assistant = (id: string, text: string, runId = 'native-run') => ({ role: 'assistant', content: text,
    __openclaw: { id, runId } });
  const tools = new Set(['tool-a', 'tool-b', 'tool-c']);
  const prompt = row('owner', 'Consulta');
  const before = assistant('tool-a', '');
  const more = assistant('tool-b', '');
  const narration = { ...assistant('comment', 'Buscando'), phase: 'commentary' };
  const later = assistant('tool-c', '');
  const reply = { ...assistant('final', 'Respuesta completa'), stopReason: 'stop' };
  const input = [prompt, before, more, narration, later, reply];
  const result = coalesceAgentRunFrames(groupChatHistory(input, tools));
  assert.equal(result.length, 2);
  const frame = result[1];
  assert.deepEqual(frame?.messages.map(message => message.sourceMessageId), ['tool-a', 'tool-b', 'comment', 'tool-c', 'final']);
  assert.deepEqual(Array.from(frame?.workChunks?.values() ?? [], chunk => chunk.map(message => message.sourceMessageId)),
    [['tool-a', 'tool-b'], ['tool-c']]);
  assert.equal(frame?.messages.at(-1)?.text, 'Respuesta completa');
  assert.equal(coalesceAgentRunFrames(groupChatHistory(input.slice(3), tools)).at(-1)?.key, frame?.key);
  for (const [rows, active] of [
    [input, 'native-run'],
    [[prompt, before, row('next', 'Otra consulta'), reply]],
    [[prompt, before, { ...reply, senderSession: { sessionKey: 'other' } }]],
    [[prompt, before, { ...reply, __openclaw: { ...reply.__openclaw, turnBoundary: true } }]],
    [[prompt, before, { ...reply, stopReason: 'aborted' }]],
    [[prompt, before, assistant('final', reply.content, 'different-run')]],
    [[prompt, before, narration]],
  ] as const) {
    const projected = coalesceAgentRunFrames(groupChatHistory(rows, tools), active);
    assert.ok(projected.every(group => !group.workChunks));
    assert.equal(projected.flatMap(group => group.messages).find(message => message.sourceMessageId === 'tool-a')?.activitySourceId, 'tool-a');
  }
  const executing = groupChatHistory([prompt, before, narration, later], tools);
  const active = splitActiveRunActivity(executing, 'native-run');
  assert.deepEqual(active.active.map(message => message.sourceMessageId), ['tool-c']);
  assert.deepEqual(active.settled.flatMap(group => group.messages.map(message => message.sourceMessageId)), ['owner', 'tool-a', 'comment']);
  assert.deepEqual(splitActiveRunActivity(executing, 'other-run').active, []);
});

test('a history response that started before acknowledging the exact marker cannot restore it', async () => {
  const unread = { unread: true, markedAt: 42, revision: 'r1' };
  const read = { unread: false, markedAt: null, revision: 'r1' };
  const initial = { ...snapshot('resident', [row('initial', 'hola')]), session_read_marker: unread };
  let settle: (page: typeof initial) => void = () => {};
  let calls = 0;
  const owner = createChatHistoryOwner(route, async () => ++calls === 1 ? initial : new Promise(resolve => { settle = resolve; }));
  owner.present({ connected: true, presented: true, epoch: 1 });
  await new Promise<void>(resolve => setImmediate(resolve));
  owner.refresh();
  owner.observeReadMarker(session_key, 'other-incarnation', read);
  assert.deepEqual(owner.snapshot().snapshot?.session_read_marker, unread);
  owner.observeReadMarker(session_key, 'resident', read);
  settle(initial);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(owner.snapshot().snapshot?.session_read_marker, read);
  assert.equal(owner.snapshot().snapshot?.history.messages.length, 1);
  owner.dispose();
});

test('older history keeps distinct siblings, consumes a boundary once and survives same-branch refresh', async () => {
  const first = row('earlier', 'primero');
  const overlap = row('tail', 'segundo');
  const sibling = row('tail', 'proyección distinta');
  let newest = snapshot('resident', [overlap], 'before');
  let pages = 0;
  const owner = createChatHistoryOwner(route, async () => newest, async (conversation, boundary) => {
    assert.equal(conversation, route.conversationId);
    assert.deepEqual(boundary, { sessionId: 'resident', cursor: 'before' });
    pages++;
    return snapshot('resident', [first, sibling, overlap]);
  });
  owner.present({ epoch: 1, connected: true, presented: true });
  await Promise.resolve();
  const earlier = owner.loadOlder();
  assert.equal(await owner.loadOlder(), false);
  assert.equal(await earlier, true);
  assert.equal(pages, 1);
  assert.deepEqual(owner.snapshot().snapshot?.history.messages, [first, sibling, overlap]);
  assert.equal(await owner.loadOlder(), false);

  const final = row('final', 'tercero');
  newest = snapshot('resident', [overlap, final], 'before');
  owner.refresh();
  await Promise.resolve();
  assert.deepEqual(owner.snapshot().snapshot?.history.messages, [first, sibling, overlap, final]);
  newest = snapshot('recreated', [final]);
  owner.refresh();
  await Promise.resolve();
  assert.deepEqual(owner.snapshot().snapshot?.history.messages, [final]);
});

test('reconnection retains previously loaded pages only for the same session key and access', async () => {
  for (const updated of [{ session_key: 'agent:other:webchat:conversation', access: 'owner' }, { session_key, access: 'viewer' }] as const) {
    const earlier = row('earlier', 'Páginas del ámbito anterior');
    const overlap = row('tail', 'Mensajes confirmados en ambos ámbitos');
    let newest: NativeChatStartup = { ...snapshot('physical', [overlap], 'before'), access: 'owner' };
    const owner = createChatHistoryOwner(route, async () => newest,
      async () => ({ ...snapshot('physical', [earlier]), access: 'owner' }));
    owner.present({ epoch: 1, connected: true, presented: true });
    await Promise.resolve();
    assert.equal(await owner.loadOlder(), true);
    assert.deepEqual(owner.snapshot().snapshot?.history.messages, [earlier, overlap]);
    owner.present({ epoch: 1, connected: false, presented: true });
    newest = { ...snapshot('physical', [overlap], 'fresh-cursor'), ...updated };
    owner.present({ epoch: 1, connected: true, presented: true });
    await Promise.resolve();
    assert.deepEqual(owner.snapshot().snapshot, newest);
    owner.dispose();
  }
});

test('a delayed older page preserves the latest read marker on success and on failure', async () => {
  for (const fails of [false, true]) {
    const unread = { unread: true, markedAt: 42, revision: 'r1' };
    const read = { unread: false, markedAt: null, revision: 'r2' };
    const latest = row('tail', 'Último mensaje');
    const earlier = row('earlier', 'Mensaje anterior');
    const initial = { ...snapshot('physical', [latest], 'before'), session_read_marker: unread };
    const page = Promise.withResolvers<NativeChatStartup>();
    const owner = createChatHistoryOwner(route, async () => initial, () => page.promise);
    owner.present({ epoch: 1, connected: true, presented: true });
    await Promise.resolve();
    const pending = owner.loadOlder();
    owner.observeReadMarker(session_key, 'physical', read);
    if (fails) page.reject(Object.assign(new Error('Consulta interrumpida'), { status: 503 }));
    else page.resolve(snapshot('physical', [earlier]));
    assert.equal(await pending, !fails);
    assert.deepEqual(owner.snapshot().snapshot?.session_read_marker, read);
    assert.deepEqual(owner.snapshot().snapshot?.history.messages, fails ? [latest] : [earlier, latest]);
    owner.dispose();
  }
});

test('refresh waits for an older page and coalesces updates before rereading the tail', async () => {
  const earlier = row('earlier', 'Mensaje anterior');
  const tail = row('tail', 'Mensaje visible');
  const latest = row('latest', 'Mensaje nuevo en la relectura');
  const initial = snapshot('physical', [tail], 'before');
  const page = Promise.withResolvers<NativeChatStartup>();
  let initialReads = 0;
  let olderSignal: AbortSignal | undefined;
  const owner = createChatHistoryOwner(route, async () => ++initialReads === 1 ? initial : snapshot('physical', [tail, latest]),
    async (_conversation, _boundary, signal) => {
      olderSignal = signal;
      return page.promise;
    });
  owner.present({ epoch: 1, connected: true, presented: true });
  await Promise.resolve();
  const pending = owner.loadOlder();
  owner.refresh();
  owner.refresh();
  assert.equal(olderSignal?.aborted, false);
  assert.equal(initialReads, 1);
  page.resolve(snapshot('physical', [earlier]));
  assert.equal(await pending, true);
  await Promise.resolve();
  assert.equal(initialReads, 2);
  assert.deepEqual(owner.snapshot().snapshot?.history.messages, [earlier, tail, latest]);
  owner.dispose();
});

test('a changed cursor rereads the current window without replaying the old cursor', async () => {
  const scopes = { epoch: 1, connected: true, presented: true };
  const previous = row('old', 'Ventana anterior');
  const next = row('new', 'Ventana confirmada');
  const page = Promise.withResolvers<NativeChatStartup>();
  let currentReads = 0;
  let olderReads = 0;
  const owner = createChatHistoryOwner(route, async () => ++currentReads === 1
    ? snapshot('physical', [previous], 'stale') : snapshot('physical', [next], 'current'), () => {
    olderReads++;
    return page.promise;
  });
  owner.present(scopes);
  await Promise.resolve();
  const pending = owner.loadOlder();
  owner.refresh();
  page.reject(Object.assign(new Error('Cursor previo'), { code: 'NATIVE_CHAT_HISTORY_BOUNDARY_CHANGED' }));
  assert.equal(await pending, false);
  await Promise.resolve();
  assert.equal(currentReads, 2);
  assert.equal(olderReads, 1);
  assert.deepEqual(owner.snapshot().snapshot?.history, { messages: [next], olderCursor: 'current' });
  owner.dispose();
});

test('message groups preserve sender, native boundaries and visible errors while filtering service acknowledgements', () => {
  const raw = [
    { ...row('1', 'uno'), senderLabel: 'Paco' },
    { ...row('2', 'dos'), senderLabel: 'Pruebas' },
    { ...row('3', 'tres'), senderLabel: 'Pruebas', __openclaw: { id: '3', turnBoundary: true } },
    { role: 'assistant', content: [{ type: 'thinking', text: 'hidden' }, { type: 'output_text', text: 'visible' }] },
    { role: 'assistant', content: 'HEARTBEAT_OK' },
    { role: 'assistant', content: '', stopReason: 'aborted' },
  ];
  const groups = groupChatHistory(raw);
  assert.equal(groups.length, 5);
  assert.deepEqual(groups.map(group => group.senderLabel), ['Paco', 'Pruebas', 'Pruebas', undefined, undefined]);
  assert.deepEqual(groups.flatMap(group => group.messages.map(message => message.text)), ['uno', 'dos', 'tres', 'visible', '']);
  assert.equal(groups[4]?.messages[0]?.error, 'Turno interrumpido');
});

test('historical and streaming projection hide runtime envelopes without losing authored text or reasoning groups', () => {
  const open = '<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>';
  const close = '<<<END_OPENCLAW_INTERNAL_CONTEXT>>>';
  const transport = { ...row('human', `antes\n${open}\nmarco\n${open}\nanidado\n${close}\n${close}\ndespués`),
    senderLabel: 'micelclaw:user:qa' };
  const reasoning = { role: 'assistant', content: '<think>Razón</think><final>Resultado</final>' };
  const visible = groupChatHistory([transport, reasoning]);
  assert.equal(visible[0]?.messages[0]?.text, 'antes\n\ndespués');
  assert.equal(visible[0]?.senderLabel, undefined);
  assert.equal(visible[1]?.messages[0]?.thinking, 'Razón');
  assert.equal(visible[1]?.messages[0]?.text, 'Resultado');
  assert.equal(stripInternalRuntimeContext('Visible\n<<<BEGIN_OPENCLAW_', { streaming: true }), 'Visible');
  assert.equal(groupChatHistory([transport], undefined, undefined, new Map([['human', 'Texto literal <think>']]))[0]
    ?.messages[0]?.text, 'Texto literal <think>');
});

test('retains a readable assistant disclosure without a visible preview', () => {
  const bare = { role: 'assistant', content: '', __openclaw: { id: 'limited', truncated: true } };
  const messages = groupChatHistory([
    { ...bare, __openclaw: { truncated: true } },
    { ...bare, __openclaw: { ...bare.__openclaw, id: 'mirror' }, openclawMessageToolMirror: true },
    bare,
    { role: 'assistant', content: '[chat.history omitted: message too large]',
      __openclaw: { id: 'oversized', truncated: true, reason: 'oversized' } },
  ]).flatMap(group => group.messages);
  assert.deepEqual(messages.map(({ sourceMessageId, text, truncated }) => ({ sourceMessageId, text, truncated })), [
    { sourceMessageId: 'limited', text: '', truncated: true },
    { sourceMessageId: 'oversized', text: '', truncated: true },
  ]);
});

test('historical and expanded replies partition provider markers outside Markdown code', () => {
  const code = '`<think>Ejemplo</think><final>Código</final>`';
  const input = `Antes ${code}<thinking provider="demo">Razonamiento visible</thinking><internal>Traza privada</internal><final> Después</final>`;
  const reply = splitAssistantReply(input);
  assert.equal(reply.text, `Antes ${code} Después`);
  assert.equal(reply.thinking, 'Razonamiento visible');
  assert.deepEqual(splitAssistantReply('Respuesta<internal>Traza incompleta'), { text: 'Respuesta' });
  assert.deepEqual(splitAssistantReply('<think>Plan<final>Respuesta</final>'), { text: 'Respuesta', thinking: 'Plan' });
  assert.deepEqual(splitAssistantReply('<think><internal>Privado<final>Contenido interno</final>'), { text: '' });
  assert.deepEqual(splitAssistantReply('~~~txt\n<think>Ejemplo</think>\n~~~'), { text: '~~~txt\n<think>Ejemplo</think>\n~~~' });
  for (const fragment of ['<in', '<internal>Oculto en curso', '<internal>Oculto</internal><fin']) {
    assert.deepEqual(splitAssistantReply('Respuesta' + fragment, { streaming: true }), { text: 'Respuesta' });
  }
  assert.deepEqual(splitAssistantReply('Ejemplo `<in`', { streaming: true }), { text: 'Ejemplo `<in`' });
  const [group] = groupChatHistory([{ role: 'assistant', content: input }], undefined, undefined, undefined, false);
  assert.equal(group?.messages[0]?.text, reply.text);
  assert.equal(group?.messages[0]?.thinking, undefined);
});

test('media-only turns and delivery failures survive grouping without retaining attachment URLs or bytes', () => {
  const managed = { type: 'attachment', attachment: {
    kind: 'document', label: 'informe.txt', artifactId: 'artifact:report', sizeBytes: 14,
    url: 'https://unsafe.invalid/signed-document',
  } };
  const memoryImage = { type: 'image', source: { type: 'base64', data: 'raw-image' } };
  const messages = groupChatHistory([
    { role: 'user', content: [memoryImage, { type: 'image', artifactId: 'artifact:image', fileName: 'captura.png' }],
      __openclaw: { id: 'question' } },
    { role: 'assistant', content: [{ type: 'text', text: 'NO_REPLY' }, managed, managed],
      __openclaw: { id: 'answer', runId: 'run' } },
    { role: 'assistant', content: [{ type: 'attachment_error', attachment: {
      kind: 'image', label: 'perdida.png', code: 'file-not-found', artifactId: 'never-open',
    } }, { type: 'attachment', attachment: { kind: 'document', label: 'retirado.txt', artifactId: '../etc/passwd' } }],
    __openclaw: { id: 'failure' } },
  ], new Set(['answer']));
  const [question, answer, failure] = messages.flatMap(group => group.messages);
  assert.deepEqual(question?.attachments?.map(item => item.artifactId), ['artifact:image']);
  assert.deepEqual(answer?.attachments?.map(item => [item.name, item.artifactId, item.size]), [['informe.txt', 'artifact:report', 14]]);
  assert.equal(answer?.text, '');
  assert.equal(answer?.completesTurn, true);
  assert.equal(answer?.activitySourceId, 'answer');
  assert.equal(failure?.attachments?.[0]?.failure, 'Archivo no encontrado');
  assert.ok(failure?.attachments?.every(item => !item.artifactId));
  assert.doesNotMatch(JSON.stringify(messages), /unsafe\.invalid|raw-image|\/etc\/passwd|never-open/u);
});

test('terminal ledger frames coalesce during a read and a reset cannot restore the retired branch', async () => {
  const requests: Array<{ signal: AbortSignal; resolve: (value: ReturnType<typeof snapshot>) => void }> = [];
  const owner = createChatHistoryOwner(route, (_id, signal) => new Promise(resolve => { requests.push({ signal, resolve }); }));
  owner.present({ epoch: 1, connected: true, presented: true });
  owner.observeCommittedTurn();
  owner.observeCommittedTurn();
  assert.equal(requests.length, 1);
  requests[0]!.resolve(snapshot('old', [row('last', 'anterior')]));
  await Promise.resolve();
  assert.equal(requests.length, 2);
  owner.resetHistory();
  assert.equal(requests[1]!.signal.aborted, true);
  assert.equal(owner.snapshot().snapshot, undefined);
  requests[1]!.resolve(snapshot('old', [row('stale', 'descartado')]));
  requests[2]!.resolve(snapshot('fresh', []));
  await Promise.resolve();
  assert.equal(owner.snapshot().snapshot?.session_id, 'fresh');
  assert.deepEqual(owner.snapshot().snapshot?.history.messages, []);
});

test('clearing the view preserves the ledger and never applies to a replacement session', async () => {
  const input = row('kept', 'retained source');
  let view = snapshot('first', [input]);
  const owner = createChatHistoryOwner(route, async () => view);
  owner.present({ epoch: 1, connected: true, presented: true });
  await Promise.resolve();
  assert.equal(owner.hidePreviousMessages('foreign'), false);
  assert.equal(owner.hidePreviousMessages('first'), true);
  assert.ok(owner.snapshot().hiddenThrough?.has('id:kept'));
  assert.deepEqual(owner.snapshot().snapshot?.history.messages, [input]);
  owner.showPreviousMessages();
  assert.equal(owner.snapshot().hiddenThrough, undefined);
  assert.equal(owner.hidePreviousMessages('first'), true);
  view = snapshot('replacement', [row('new-history', 'current')]);
  owner.refresh();
  await Promise.resolve();
  assert.equal(owner.snapshot().hiddenThrough, undefined);
});

test('only an attributed native /status result receives the complete command card', () => {
  const notices = groupChatHistory([
    { ...row('input', '/status'), __openclaw: { id: 'input', idempotencyKey: 'issued:user', contextFreeCommand: true } },
    { role: 'assistant', content: 'unbound', __openclaw: { id: 'different', idempotencyKey: 'unrelated', contextFreeCommand: true } },
    { role: 'assistant', content: 'primera línea\núltima línea', __openclaw: { id: 'result', idempotencyKey: 'issued', contextFreeCommand: true } },
  ]).flatMap(group => group.messages);
  assert.deepEqual(notices.filter(message => message.command === 'status').map(message => message.text), ['primera línea\núltima línea']);
});

test('an attributed status answer keeps its card when the input is on another page', () => {
  const result = { role: 'assistant', content: 'estado completo',
    __openclaw: { id: 'result', idempotencyKey: 'issued', contextFreeCommand: true } };
  const messages = groupChatHistory([
    { ...result, native_command: 'status' },
    { ...result, __openclaw: { ...result.__openclaw, id: 'different', idempotencyKey: 'unverified' } },
  ]).flatMap(group => group.messages);
  assert.deepEqual(messages.map(message => message.command), ['status', undefined]);
});

test('native history groups tool activity without exposing raw arguments or borrowing a later result', () => {
  const invocation = (id: string, name: string) => ({ type: 'toolCall', id, name, arguments: { private: 'argument' } });
  const result = (id: string, toolName: string, isError: boolean) => ({
    role: 'toolResult', toolCallId: id, toolName, isError, content: 'private result',
  });
  const history = [
    row('human', 'uno'),
    { role: 'assistant', __openclaw: { id: 'original' },
      content: [{ type: 'text', text: 'primero' }, invocation('read', 'read'), invocation('write', 'write')] },
    result('read', 'read', true),
    row('later', 'dos'),
    result('write', 'write', false),
    { role: 'assistant', __openclaw: { id: 'second' }, content: [invocation('write', 'write')] },
    result('write', 'read', false),
  ];
  const projected = projectNativeHistoryActivity(history);
  assert.deepEqual(projected.get('original'), [
    { id: 'read', tool: 'read', text_offset: 7, sequence_index: 0, status: 'error' },
    { id: 'write', tool: 'write', text_offset: 7, sequence_index: 1, status: 'pending' },
  ]);
  assert.equal(projected.get('second')?.[0]?.status, 'pending');
  assert.deepEqual(groupChatHistory(history, new Set(projected.keys())).flatMap(group =>
    group.messages.flatMap(message => message.activitySourceId ?? [])), ['original', 'second']);
});

test('native tool output references require one result for the same tool and run', () => {
  const start = { role: 'assistant', __openclaw: { id: 'assistant', runId: 'run-a' },
    content: [{ type: 'toolCall', id: 'call-a', name: 'read' }] };
  const result = { role: 'toolResult', toolName: 'read', toolCallId: 'call-a', __openclaw: { id: 'result', runId: 'run-a' } };
  const reference = (...rows: unknown[]) => projectNativeHistoryActivity(rows).get('assistant')?.[0]?.native_output_message_id;
  assert.equal(reference(start, result), 'result');
  assert.equal(reference(start, { ...result, __openclaw: { ...result.__openclaw, runId: 'run-b' } }), undefined);
  assert.equal(reference(start, result, result), undefined);
});

test('a tool result for another run cannot replace or settle the current call', () => {
  const call = { role: 'assistant', __openclaw: { id: 'assistant', runId: 'run-a' },
    content: [{ type: 'toolCall', id: 'call-a', name: 'read' }] };
  const result = { role: 'toolResult', toolName: 'read', toolCallId: 'call-a', __openclaw: { id: 'result-a', runId: 'run-a' } };
  const foreign = { ...result, isError: true, __openclaw: { id: 'result-b', runId: 'run-b' } };
  const read = (...rows: unknown[]) => projectNativeHistoryActivity([call, ...rows]).get('assistant')?.[0];
  assert.equal(read(foreign)?.status, 'pending');
  for (const results of [[foreign, result], [result, foreign]]) {
    const projected = read(...results);
    assert.equal(projected?.status, 'success');
    assert.equal(projected?.native_output_message_id, 'result-a');
  }
});

test('hidden activity retains native errors with a verified output reference', () => {
  const call = { role: 'assistant', __openclaw: { id: 'assistant', runId: 'run-a' },
    content: [{ type: 'toolCall', id: 'call-a', name: 'read' }] };
  const output = { role: 'toolResult', toolName: 'read', toolCallId: 'call-a', __openclaw: { id: 'result', runId: 'run-a' } };
  const failure = { ...output, isError: true };
  const visibility = { preset: 'custom' as const, disabledOverrides: ['read'] };
  const visible = (result: typeof output | typeof failure, showTools = false) => {
    const tool = projectNativeHistoryActivity([call, result]).get('assistant')?.[0];
    assert.ok(tool);
    return shouldRenderPresentedTool(tool, visibility, showTools);
  };
  assert.equal(visible(failure), true);
  assert.equal(visible(failure, true), true);
  assert.equal(visible(output), false);
  assert.equal(visible(output, true), false);
  assert.equal(visible({ ...failure, __openclaw: { ...failure.__openclaw, runId: 'run-b' } }), false);
});

test('grouped activity uses the recorded same-run parent, excluding tool arguments and mismatched runs', () => {
  const call = { role: 'assistant', __openclaw: { id: 'group', runId: 'run-a' }, content: [
    { type: 'toolCall', id: 'child', name: 'read', parentToolCallId: 'outer' },
    { type: 'toolCall', id: 'outer', name: 'exec' },
    { type: 'toolCall', id: 'independent', name: 'read', input: { parentToolCallId: 'outer' } },
    { type: 'toolCall', id: 'wrong-run', name: 'read', runId: 'run-b', parentToolCallId: 'outer' },
  ] };
  const records = projectNativeHistoryActivity([call]).get('group') ?? [];
  const groups = groupChatToolCalls(records);
  assert.deepEqual(groups.map(group => [group.tool.id, group.children.map(child => child.tool.id)]),
    [['outer', ['child']], ['independent', []], ['wrong-run', []]]);
  assert.equal(groupChatToolCalls(records.filter(tool => tool.id === 'child'))[0]?.tool.id, 'child');
});

test('ambiguous, foreign and circular parents cannot absorb a tool card', () => {
  const rows = [
    { id: 'a', tool: 'read', run_id: 'run-a', parent_tool_call_id: 'b' },
    { id: 'b', tool: 'exec', run_id: 'run-a', parent_tool_call_id: 'a' },
    { id: 'a', tool: 'exec', run_id: 'run-b' },
    { id: 'reused', tool: 'exec', run_id: 'run-a' },
    { id: 'reused', tool: 'exec', run_id: 'run-a' },
    { id: 'child', tool: 'read', run_id: 'run-a', parent_tool_call_id: 'reused' },
    { id: 'foreign', tool: 'read', run_id: 'run-c', parent_tool_call_id: 'a' },
  ];
  const roots = groupChatToolCalls(rows);
  assert.equal(roots.length, rows.length);
  assert.ok(roots.every(group => group.children.length === 0));
});

test('a replay preserves a native parent until conflicting evidence makes the call independent', () => {
  const call = { id: 'child', tool: 'read', run_id: 'run-a' };
  const first = normalizeToolCallRecord({ ...call, parent_tool_call_id: 'outer' })!;
  const replay = normalizeToolCallRecord(call)!;
  const foreign = normalizeToolCallRecord({ ...call, run_id: 'run-b', parent_tool_call_id: 'wrong' })!;
  assert.equal(mergeLedgerToolRecord(first, replay).parent_tool_call_id, 'outer');
  assert.equal(mergeLedgerToolRecord(first, foreign).parent_tool_call_id, 'outer');
  const conflict = mergeLedgerToolRecord(first, { ...call, parent_tool_call_id: null });
  assert.equal(mergeLedgerToolRecord(conflict, first).parent_tool_call_id, null);
  assert.equal(normalizeToolCallRecord({ ...call, run_id: undefined, parent_tool_call_id: 'outer' })?.parent_tool_call_id, undefined);
});

test('only Markdown links that render as entity chips can remove a duplicate tool reference', () => {
  const text = [
    '[Nota](claw://note/visible) y [Factura histórica](claw://finance_invoice/factura)',
    'Referencia de calendario: [entra][calendar]',
    '',
    '[calendar]: claw://event/visible',
    '',
    '`[No es un link](claw://note/inline-code)`',
    '',
    '```md',
    '[No es un link](claw://note/fenced)',
    '```',
    '',
    '<pre>',
    '[No es un link](claw://note/raw-html)',
    '</pre>',
    '',
    '[Tipo ajeno](claw://unknown/not-mapped)',
  ].join('\n');
  assert.deepEqual(renderedMarkdownEntityKeys(markdownEntityReferences([text])), new Set([
    chatEntityReferenceKey('note', 'visible'),
    chatEntityReferenceKey('finance_document', 'factura'),
    chatEntityReferenceKey('event', 'visible'),
  ]));
  assert.notEqual(chatEntityReferenceKey('finance_document', 'first'), chatEntityReferenceKey('finance_document', 'second'));
});

test('the retained owner retries a transient startup read once without reopening a retired pane', async () => {
  const committed = snapshot('retained', [row('1', 'Historial')]);
  let attempts = 0;
  const owner = createChatHistoryOwner(route, async () => {
    if (++attempts === 1) throw { status: 503 };
    return committed;
  });
  const ready = new Promise<void>(resolve => {
    const cancel = owner.subscribe(() => {
      if (owner.snapshot().phase === 'committed') { cancel(); resolve(); }
    });
  });
  owner.present({ connected: true, presented: true, epoch: 1 });
  await ready;
  assert.equal(attempts, 2);
  assert.equal(owner.snapshot().snapshot, committed);
  owner.dispose();

  let staleReads = 0;
  const retiring = createChatHistoryOwner(route, async () => {
    staleReads++;
    throw { status: 503 };
  });
  retiring.present({ connected: true, presented: true, epoch: 1 });
  await Promise.resolve();
  retiring.dispose();
  await new Promise(resolve => setTimeout(resolve, 475));
  assert.equal(staleReads, 1);
});

test('Workshop review is an independent transcript notice and never completes the preceding turn', () => {
  const notice = { kind: 'skill-workshop-change', agentId: 'fixture', runId: 'skill-workshop-review:example',
    skills: [{ name: 'example', action: 'created' }] };
  const rows = groupChatHistory([
    { role: 'assistant', __openclaw: { id: 'review' }, openclawDeliveryMirror: notice },
    { role: 'user', content: 'Texto del usuario', __openclaw: { id: 'other' }, openclawDeliveryMirror: notice },
  ]);
  assert.equal(rows[0]?.independent, true);
  assert.equal(rows[0]?.messages[0]?.workshopReview?.runId, notice.runId);
  assert.equal(rows[0]?.messages[0]?.completesTurn, undefined);
  assert.equal(rows[1]?.messages[0]?.workshopReview, undefined);
});
