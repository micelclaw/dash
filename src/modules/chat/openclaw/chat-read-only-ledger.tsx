import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useChatStore } from '@/stores/chat.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useToolVisibility } from '@/hooks/use-tool-visibility';
import { NativeChatApprovals } from '@/components/openclaw/NativeChatApprovals';
import type { Conversation, ToolCallRecord, ChatAttachment } from '@/types/chat';
import { ChatThread } from './chat-thread-view';
import { FramedMessageGroup } from './chat-message-group-view';
import { groupChatHistory } from './chat-thread-grouping';
import type { ChatHumanIdentity } from './chat-speaker-avatar';

/** Workboard and delegated readers keep their authorized Core history. */
export function ChatReadOnlyLedger({ record, presented, sidebar }: { record: Conversation; presented: boolean; sidebar?: ReactNode }) {
  const revoked = useChatWorkspaceStore(state => state.byConversation[record.id]?.revoked === true);
  const rows = useChatStore(state => state.messages.get(record.id));
  const older = useChatStore(state => state.olderHistoryBefore.get(record.id));
  const { visibility } = useToolVisibility();
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ attempt: number; phase: 'ready' | 'failed' }>();
  const phase = read?.attempt === attempt ? read.phase : 'loading';
  const scroll = useRef<HTMLDivElement>(null);
  const olderRead = useRef<AbortController | null>(null);
  const [paging, setPaging] = useState<'loading' | 'failed'>();
  const anchor = useRef<{ key: string; y: number } | undefined>(undefined);
  useEffect(() => {
    if (!presented || revoked) return;
    const request = new AbortController();
    void useChatStore.getState().loadMessages(record.id, { resetWindow: true, signal: request.signal, approvalsOwnedByView: true })
      .then(status => { if (!request.signal.aborted) setRead({ attempt, phase: status === 'ready' ? 'ready' : 'failed' }); });
    return () => { request.abort(); olderRead.current?.abort(); olderRead.current = null; };
  }, [attempt, presented, record.id, revoked]);

  useLayoutEffect(() => {
    const container = scroll.current;
    const keep = anchor.current;
    if (!container || !keep || paging === 'loading') return;
    anchor.current = undefined;
    const position = [...container.querySelectorAll<HTMLElement>('[data-chat-message-key]')]
      .find(row => row.dataset.chatMessageKey === keep.key);
    if (position) container.scrollTop += position.getBoundingClientRect().top - keep.y;
  }, [paging, rows]);

  function loadEarlier() {
    if (!older || olderRead.current || revoked || !presented) return;
    const request = new AbortController();
    olderRead.current = request;
    const container = scroll.current;
    if (container) {
      const first = [...container.querySelectorAll<HTMLElement>('[data-chat-message-key]')]
        .find(row => row.getBoundingClientRect().bottom > container.getBoundingClientRect().top);
      if (first?.dataset.chatMessageKey) anchor.current = { key: first.dataset.chatMessageKey, y: first.getBoundingClientRect().top };
    }
    setPaging('loading');
    void useChatStore.getState().loadMessages(record.id, { before: older, signal: request.signal }).then(result => {
      if (olderRead.current && olderRead.current !== request) return;
      if (olderRead.current === request) olderRead.current = null;
      setPaging(request.signal.aborted || result === 'ready' ? undefined : 'failed');
    });
  }
  const tools = new Map<string, ToolCallRecord[]>();
  const files = new Map<string, ChatAttachment[]>();
  const people = new Map<string, ChatHumanIdentity>();
  const entries = phase === 'ready' && !revoked ? (rows ?? []).map(row => {
    if (row.tool_calls?.length) tools.set(row.id, row.tool_calls);
    if (row.attachments?.length) files.set(row.id, row.attachments);
    if (row.role === 'user' && row.author) people.set(row.id, { id: row.author.id, label: row.author.display_name, avatar: row.author.avatar_url });
    return { role: row.role, timestamp: Date.parse(row.timestamp), senderLabel: row.author?.display_name ?? row.agent,
      __openclaw: { id: row.id }, content: [{ type: 'text', text: row.content }, { type: 'thinking', thinking: row.thinking }] };
  }) : [];
  return <section className="agent-chat flex min-h-0 flex-1 flex-col" aria-label="Conversación de solo lectura">
    <header className="flex items-center justify-between gap-2 border-b px-3 py-2">{sidebar}<h2>{record.workboard_card_title ?? record.first_message}</h2>
      <span>Solo lectura</span></header>
    {revoked ? <p role="alert">Ya no puedes consultar esta conversación.</p> : phase === 'failed'
      ? <p role="alert">No se pudo consultar esta conversación. <button type="button" className="btn" onClick={() => setAttempt(value => value + 1)}>Reintentar</button></p>
      : phase === 'loading' ? <p role="status">Cargando historial…</p> : <>
        <ChatThread scrollRef={scroll} empty={entries.length === 0} welcome={<p>Este hilo aún no tiene mensajes.</p>}
          historyBoundary={older && <div className="chat-history-boundary">
            {paging === 'failed' && <p role="alert">No se pudieron leer los mensajes anteriores.</p>}
            <button type="button" className="btn" disabled={paging === 'loading'} onClick={loadEarlier}>
              {paging === 'loading' ? 'Cargando…' : 'Cargar mensajes anteriores'}
            </button>
          </div>}
          entries={groupChatHistory(entries, new Set(tools.keys()), new Set(files.keys()), undefined, true, true, { people }).map(group =>
          <FramedMessageGroup key={group.key} group={group} toolsBySource={tools} attachmentsBySource={files} visibility={visibility} />)} />
        {presented && <NativeChatApprovals conversationId={record.id} showHistory />}
      </>}
  </section>;
}
