/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-pane-history.ts and chat-thread-view.tsx.
 */
import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type MouseEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { useChatStore } from '@/stores/chat.store';
import { useAuthStore } from '@/stores/auth.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import type { ToolCallRecord } from '@/types/chat';
import { useToolVisibility } from '@/hooks/use-tool-visibility';
import { shouldRenderPresentedTool } from '@/config/tool-rendering';
import { mergeLedgerToolRecord, mergeToolParent, normalizeToolCallRecords } from '@/lib/tool-call-record';
import { correlateChatUserContent } from './chat-ledger-user-content';
import type { OpenToolOutput } from './chat-tool-card-row';
import { ChatWorkshopReview } from './chat-workshop-review';
import { FramedMessageGroup } from './chat-message-group-view';
import type { MessageActionTarget } from './chat-message-actions';
import { coalesceChatActivity, groupChatHistory, type ThreadGroup } from './chat-thread-grouping';
import { coalesceAgentRunFrames, splitActiveRunActivity } from './chat-agent-run-grouping';
import { stripInternalRuntimeContext } from './chat-display-text';
import { splitAssistantReply } from '@/lib/openclaw-chat/assistant-reply-text';
import { projectNativeHistoryActivity } from './chat-history-activity';
import { ChatThread } from './chat-thread-view';
import { ChatPositionRail } from './chat-position-rail';
import { useChatTranscriptVirtualizer } from './use-chat-transcript-virtualizer';
import { olderHistoryBoundary } from './chat-history-state';
import { nativeSource } from './chat-history-message-identity';
import { ChatPendingInputNotice, projectPendingInputs } from './chat-pending-inputs';
import type { useChatPaneHistory } from './use-chat-pane-history';
import type { MessageAttachments } from './chat-message-attachments';
import type { OpenWorkspaceFileLink } from './chat-workspace-markdown-link';
import { findNativeChatAgent, useChatAgentRoster } from './use-chat-agent-roster';
import { matchesTranscriptQuery, normalizeTranscriptQuery, visibleTranscriptGroups } from './chat-transcript-query';

const emptyRecovered = new Map<string, string>();

export function ChatHistoryPlaceholder({ phase, retry }: Pick<ReturnType<typeof useChatPaneHistory>, 'phase' | 'retry'>) {
  if (phase === 'denied') return <p className="agent-chat__empty" role="alert">No tienes acceso a esta conversación.</p>;
  if (phase === 'failed') return <div className="agent-chat__empty" role="alert">No se pudo cargar el historial.{' '}
    <button type="button" className="btn" onClick={retry}>Volver a intentar</button></div>;
  return <p className="agent-chat__empty" role="status">{phase === 'pending-connection' ? 'Esperando conexión…' : 'Cargando conversación…'}</p>;
}

type Props = {
  history: ReturnType<typeof useChatPaneHistory>;
  presented: boolean;
  conversationId?: string;
  readOnly?: boolean;
  searchQuery?: string;
  onReply?: (target: MessageActionTarget) => void;
  onTailVisibility?: (atTail: boolean) => void;
  tailJumpRef?: RefObject<((smooth: boolean) => void) | null>;
  openAttachment?: ComponentProps<typeof MessageAttachments>['open'];
  openFileLink?: OpenWorkspaceFileLink;
  openToolOutput?: OpenToolOutput;
};

function turnDuration(ms: number) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  const values = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return (['hour', 'minute', 'second'] as const).flatMap((unit, index) => {
    const value = values[index];
    return value ? [new Intl.NumberFormat('es', { style: 'unit', unit, unitDisplay: 'long' }).format(value)] : [];
  }).join(' ');
}

function measureMountedRows(virtualizer: ReturnType<typeof useChatTranscriptVirtualizer>, rows: HTMLDivElement) {
  for (const row of rows.children) {
    if (!(row instanceof HTMLDivElement) || row.dataset.index === undefined) continue;
    const index = Number(row.dataset.index);
    if (virtualizer.options.getItemKey(index) !== row.dataset.virtualRowKey) continue;
    if (row.offsetHeight > 0) virtualizer.resizeItem(index, row.offsetHeight);
  }
}

export function ChatPaneTranscript({ history, presented, conversationId, readOnly, searchQuery, onReply, onTailVisibility, tailJumpRef,
  openAttachment, openFileLink, openToolOutput }: Props) {
  const scroll = useRef<HTMLDivElement>(null);
  const lastSession = useRef<string | undefined>(undefined);
  const followTail = useRef(true);
  const manualTailJump = useRef(false);
  const snapshot = history.snapshot;
  const reviewRole = useAuthStore(state => state.user?.role);
  const principal = useAuthStore(state => state.logoutState === 'idle' && state.user
    ? `${state.user.id}:${state.sessionGeneration}` : undefined);
  const revoked = useChatWorkspaceStore(state => conversationId ? state.byConversation[conversationId]?.revoked : undefined);
  const accessEpoch = useChatWorkspaceStore(state => conversationId ? state.byConversation[conversationId]?.epoch : undefined);
  const connected = useWebSocketStore(state => state.status === 'connected');
  const connectionGeneration = useWebSocketStore(state => state.connectionGeneration);
  const attachmentScope = presented && connected && history.phase === 'committed' && principal &&
    !revoked && conversationId && snapshot?.access === 'owner'
    ? { conversationId, sessionId: snapshot.session_id, principal }
    : undefined;
  const recoveryScope = presented && !revoked && snapshot && conversationId
    ? { conversationId, sessionKey: snapshot.session_key, sessionId: snapshot.session_id } : undefined;
  const recoveryAuthority = connected && principal && recoveryScope ? {
    key: JSON.stringify([principal, recoveryScope.conversationId, recoveryScope.sessionKey, recoveryScope.sessionId,
      accessEpoch ?? 0, connectionGeneration]),
    ready: history.phase === 'committed',
  } : undefined;
  const [recoveredText, setRecoveredText] = useState<{ authority: string; messages: ReadonlyMap<string, string> }>();
  const recoveredHere = recoveredText?.authority === recoveryAuthority?.key ? recoveredText?.messages : undefined;
  if (recoveredText && !recoveredHere) setRecoveredText(undefined);
  const rememberExpandedText = (message: string, text: string | undefined) => {
    if (!recoveryAuthority?.ready) return;
    const authority = recoveryAuthority.key;
    setRecoveredText(current => {
      const messages = new Map(current?.authority === authority ? current.messages : undefined);
      if (text === undefined) messages.delete(message);
      else messages.set(message, text);
      return { authority, messages };
    });
  };
  const reasoning = snapshot?.session_composer?.reasoning;
  const rows = useChatStore(state => conversationId && state.messages.get(conversationId));
  const stream = useChatStore(state => conversationId ? state.streams.get(conversationId) : undefined);
  const { visibility, transcript } = useToolVisibility();
  const toolsBySource = useMemo(() => {
    const tools = projectNativeHistoryActivity(snapshot?.history.messages ?? []);
    if (!snapshot || !Array.isArray(rows)) return tools;
    const ambiguous = new Set<string>();
    const ledger = new Map<string, ToolCallRecord[]>();
    for (const row of rows) {
      const reference = row.message_metadata?.source_openclaw_event_id;
      if (row.conversation_id !== conversationId || row.role !== 'assistant' || !row.tool_calls?.length ||
        typeof reference !== 'string' || !reference.startsWith('openclaw-message:')) continue;
      const id = reference.slice('openclaw-message:'.length);
      if (ledger.has(id)) ambiguous.add(id);
      ledger.set(id, row.tool_calls);
    }
    for (const [id, richer] of ledger) {
      if (ambiguous.has(id)) continue;
      const nativeCalls = new Map((tools.get(id) ?? []).map(record => [record.id, record]));
      const combined = new Map(nativeCalls);
      for (const record of richer) {
        const native = nativeCalls.get(record.id);
        if (native && (native.tool !== record.tool || native.run_id && record.run_id && native.run_id !== record.run_id)) continue;
        combined.set(record.id, { ...record,
          status: native?.status === 'error' ? 'error' : record.status,
          run_id: native?.run_id ?? record.run_id,
          parent_tool_call_id: mergeToolParent(native?.parent_tool_call_id, record.parent_tool_call_id),
          native_output_message_id: native?.native_output_message_id });
      }
      tools.set(id, [...combined.values()]);
    }
    return tools;
  }, [conversationId, rows, snapshot]);
  const { agents } = useChatAgentRoster(presented && Boolean(snapshot));
  const { attachmentsBySource, originalUserText, authorsBySource } = useMemo(() => correlateChatUserContent(
    conversationId, snapshot, Array.isArray(rows) ? rows : undefined), [conversationId, rows, snapshot]);
  const sessionAgentId = snapshot?.session_key.split(':')[1];
  const sessionAgent = findNativeChatAgent(agents, sessionAgentId);
  const live = snapshot && stream?.nativeSessionId === snapshot.session_id && stream.runId && !stream.statusSubmissionId
    ? stream : undefined;
  const activeRunId = live?.gatewayRunId;
  const { groups, activeActivity } = useMemo(() => {
    const rows = snapshot?.history.messages ?? [];
    const boundary = history.hiddenThrough;
    const first = boundary ? rows.findLastIndex(row => boundary.has(nativeSource(row) ?? '')) + 1 : 0;
    const grouped = groupChatHistory(first ? rows.slice(first) : rows, new Set([...toolsBySource]
      .filter(([, tools]) => tools.some(tool => tool.entity_refs?.length || shouldRenderPresentedTool(tool, visibility, transcript.tools)))
      .map(([id]) => id)), new Set(attachmentsBySource.keys()), originalUserText, transcript.reasoning && reasoning === 'on', transcript.commentary,
      { people: authorsBySource, agents, sessionAgentId });
    const { settled, active } = splitActiveRunActivity(grouped, activeRunId);
    return { groups: coalesceChatActivity(coalesceAgentRunFrames(settled, activeRunId)), activeActivity: active };
  }, [activeRunId, agents, attachmentsBySource, authorsBySource, history.hiddenThrough, originalUserText,
    reasoning, sessionAgentId, snapshot, toolsBySource, transcript, visibility]);
  const tail = groups.at(-1);
  const reply = tail?.messages.at(-1);
  const completed = snapshot?.session_completed_run;
  const duration = !live && tail?.role === 'assistant' && reply?.text && !reply.error && !reply.command &&
    completed && reply.runId === completed.runId ? turnDuration(completed.runtimeMs) : undefined;
  const streamKey = live?.runId ? `stream:${live.runId}` : undefined;
  const query = normalizeTranscriptQuery(searchQuery ?? '');
  const displayGroups = useMemo(() => visibleTranscriptGroups(groups, query, recoveredHere ?? emptyRecovered), [groups, query, recoveredHere]);
  const entries = useMemo(() => {
    const custody = projectPendingInputs(snapshot).filter(item => !item.queued && matchesTranscriptQuery(item.text, query, false));
    const cancelled = custody.filter(item => item.state === 'cancelled');
    const rows: Array<{ key: string; group: (typeof groups)[number] } |
      { key: string; pending: (typeof custody)[number] } | { key: string }> = [];
    let next = 0;
    for (const group of displayGroups) {
      while (group.timestamp !== undefined) {
        const pending = cancelled[next];
        if (!pending || pending.accepted_at > group.timestamp) break;
        next++;
        rows.push({ key: `custody:${pending.id}`, pending });
      }
      rows.push({ key: group.key, group });
    }
    for (const pending of [...cancelled.slice(next), ...custody.filter(item => item.state === 'queued')]) {
      rows.push({ key: `custody:${pending.id}`, pending });
    }
    if (streamKey && !query) rows.push({ key: streamKey });
    return rows;
  }, [displayGroups, query, snapshot, streamKey]);
  const keys = useMemo(() => entries.map(row => row.key), [entries]);
  const [scrollMargin, setScrollMargin] = useState(0);
  const [focusedRow, setFocusedRow] = useState<string>();
  const [prependAnchor, setPrependAnchor] = useState<{ key: string; offset: number; sessionId: string; rows: readonly unknown[] }>();
  const sizer = useRef<HTMLDivElement>(null);
  const anchorRow = prependAnchor ? groups.find(group => group.messages.some(row => row.key === prependAnchor.key))?.key : undefined;
  const virtualizer = useChatTranscriptVirtualizer(keys, scroll, presented, scrollMargin, focusedRow, anchorRow);
  const rowsInView = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();
  const mountedRows = rowsInView.map(row => row.key).join('\n');
  const hasRows = keys.length > 0;
  const lastQuery = useRef('');
  const browseOffset = useRef(0);
  const searchOriginOffset = useRef(0);

  useLayoutEffect(() => {
    if (presented && sizer.current) measureMountedRows(virtualizer, sizer.current);
  }, [mountedRows, presented, virtualizer]);

  useLayoutEffect(() => {
    if (!presented || lastQuery.current === query) return;
    if (query && !lastQuery.current) searchOriginOffset.current = browseOffset.current;
    lastQuery.current = query;
    const frame = requestAnimationFrame(() => {
      if (query) virtualizer.scrollToOffset(0);
      else if (followTail.current) virtualizer.scrollToEnd();
      else virtualizer.scrollToOffset(searchOriginOffset.current);
    });
    return () => cancelAnimationFrame(frame);
  }, [presented, query, virtualizer]);

  useImperativeHandle(tailJumpRef, () => (smooth: boolean) => {
    const viewport = scroll.current;
    if (!viewport || !presented) return;
    viewport.focus({ preventScroll: true });
    manualTailJump.current = true;
    followTail.current = true;
    virtualizer.scrollToEnd({ behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' });
  }, [presented, scroll, virtualizer]);

  useLayoutEffect(() => {
    const viewport = scroll.current;
    if (!presented || !viewport) return;
    const interrupt = (event: Event) => {
      if (event instanceof KeyboardEvent && (event.target !== viewport || !['Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', ' '].includes(event.key))) return;
      if (event.type === 'pointerdown' && event.target !== viewport && !manualTailJump.current) return;
      virtualizer.cancelScroll();
      manualTailJump.current = false;
      followTail.current = false;
      setPrependAnchor(undefined);
    };
    viewport.addEventListener('wheel', interrupt, { passive: true });
    viewport.addEventListener('touchstart', interrupt, { passive: true });
    viewport.addEventListener('pointerdown', interrupt, { passive: true });
    viewport.addEventListener('keydown', interrupt);
    return () => {
      viewport.removeEventListener('wheel', interrupt);
      viewport.removeEventListener('touchstart', interrupt);
      viewport.removeEventListener('pointerdown', interrupt);
      viewport.removeEventListener('keydown', interrupt);
      manualTailJump.current = false;
    };
  }, [presented, scroll, virtualizer]);

  useLayoutEffect(() => {
    const port = scroll.current;
    const rows = sizer.current;
    const column = rows?.parentElement;
    if (!presented || !port || !rows || !column) return;
    let previousWidth = rows.clientWidth;
    const syncGeometry = () => {
      const offset = Math.max(0, Math.round(rows.getBoundingClientRect().top - port.getBoundingClientRect().top + port.scrollTop));
      setScrollMargin(previous => previous === offset ? previous : offset);
      if (rows.clientWidth > 0 && rows.clientWidth !== previousWidth) {
        previousWidth = rows.clientWidth;
        // Clearing the cache also drops rows whose height did not change.
        // ResizeObserver does not deliver those rows again by itself.
        flushSync(() => {
          virtualizer.measure();
          measureMountedRows(virtualizer, rows);
        });
      }
    };
    const observer = new ResizeObserver(syncGeometry);
    observer.observe(port);
    observer.observe(column);
    return () => observer.disconnect();
  }, [presented, scroll, snapshot?.session_id, hasRows, virtualizer]);

  const olderAvailable = !history.hiddenThrough && Boolean(olderHistoryBoundary(snapshot));
  const olderLoading = history.older === 'loading';
  const olderBlocked = olderLoading || history.phase !== 'committed';
  const olderFocus = useRef<{ button: HTMLButtonElement; sessionId: string }>(undefined);
  const readEarlier = (event: MouseEvent<HTMLButtonElement>) => {
    if (olderBlocked || !snapshot) return;
    const button = event.currentTarget;
    olderFocus.current = document.activeElement === button ? { button, sessionId: snapshot.session_id } : undefined;
    const element = scroll.current;
    if (element) {
      const firstVisible = Array.from(element.querySelectorAll<HTMLElement>('[data-chat-message-key]')).find(row =>
        row.getBoundingClientRect().bottom > element.getBoundingClientRect().top);
      const key = firstVisible?.dataset.chatMessageKey;
      if (key && firstVisible) {
        setPrependAnchor({ key, offset: firstVisible.getBoundingClientRect().top, sessionId: snapshot.session_id, rows: snapshot.history.messages });
      }
    }
    void history.loadOlder();
  };

  useLayoutEffect(() => {
    const focus = olderFocus.current;
    if (olderLoading || (history.phase === 'in-flight' && focus?.sessionId === snapshot?.session_id)) return;
    olderFocus.current = undefined;
    if (focus && presented && history.phase === 'committed' && snapshot?.session_id === focus.sessionId &&
        !olderAvailable && !focus.button.isConnected && document.activeElement === document.body) {
      scroll.current?.focus({ preventScroll: true });
    }
  }, [history.phase, olderAvailable, olderLoading, presented, snapshot?.session_id]);

  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element || !presented || !snapshot) return;
    if (lastSession.current !== snapshot.session_id) {
      lastSession.current = snapshot.session_id;
      manualTailJump.current = false;
      followTail.current = true;
    }
    if (history.older === 'loading') return;
    const pinned = prependAnchor?.sessionId === snapshot.session_id ? prependAnchor : undefined;
    if (pinned) {
      if (snapshot.history.messages === pinned.rows && history.older !== 'failed') return;
      const restore = () => {
        // Older activity can merge two consecutive disclosures. The message then
        // remains in the group projection while only its first bubble is mounted.
        const row = element.querySelector<HTMLElement>(`[data-chat-message-key="${CSS.escape(pinned.key)}"]`) ??
          (anchorRow ? element.querySelector<HTMLElement>(`[data-virtual-row-key="${CSS.escape(anchorRow)}"]`) : null);
        if (!row) return;
        const delta = row.getBoundingClientRect().top - pinned.offset;
        if (Math.abs(delta) > 1) virtualizer.scrollToOffset(Math.max(0, element.scrollTop + delta));
      };
      restore();
      // Commit the newly measured block and the collapsed history header before releasing the message.
      const frame = requestAnimationFrame(() => {
        restore();
        setPrependAnchor(current => current === pinned ? undefined : current);
      });
      return () => cancelAnimationFrame(frame);
    } else if (!query && followTail.current && !manualTailJump.current) virtualizer.scrollToEnd();
  }, [anchorRow, keys, history.older, snapshot, prependAnchor, presented, query, totalSize, scroll, virtualizer]);
  useLayoutEffect(() => {
    const port = scroll.current;
    if (!presented || !port) return;
    const observer = new ResizeObserver(() => {
      if (!query && followTail.current && !manualTailJump.current && !prependAnchor) virtualizer.scrollToEnd();
    });
    observer.observe(port);
    return () => observer.disconnect();
  }, [presented, prependAnchor, query, scroll, snapshot?.session_id, virtualizer]);

  const recover = <button type="button" className="btn" onClick={history.retry}>Volver a intentar</button>;
  const loading = !snapshot && <ChatHistoryPlaceholder phase={history.phase} retry={history.retry} />;
  const boundary = <div className="chat-history-boundary">
    {history.hiddenThrough && <button type="button" className="btn" onClick={history.showPreviousMessages}>Volver a mostrar el historial</button>}
    {history.phase === 'failed' && snapshot && <p role="status">No se pudo actualizar la conversación. {recover}</p>}
    {olderAvailable && history.older === 'failed' && <span className="sr-only" role="status">No se pudieron cargar los mensajes anteriores.</span>}
    {olderAvailable && <button type="button" className="btn aria-disabled:opacity-50" onClick={readEarlier}
      aria-disabled={olderBlocked || undefined} aria-busy={olderLoading || undefined}>
      {olderLoading ? 'Cargando mensajes anteriores…' : history.older === 'failed'
        ? 'Volver a intentar mensajes anteriores' : 'Cargar mensajes anteriores'}
    </button>}
  </div>;
  const pendingBlocked = history.phase !== 'committed' || history.older === 'loading' || Boolean(history.pending && history.pending !== 'failed');
  const canCheckPending = history.phase === 'committed' || history.phase === 'failed';
  const custodyControls = (snapshot?.pending_inputs?.next_before !== undefined || history.pending === 'unconfirmed') &&
    <div className="chat-history-boundary">
      {history.pending === 'unconfirmed' ? <p role="status">No se confirmó si se ocultó el mensaje.{' '}
        <button type="button" className="btn aria-disabled:opacity-50" aria-disabled={!canCheckPending || undefined}
          onClick={() => { if (canCheckPending) history.retry(); }}>Comprobar estado</button></p>
        : <button type="button" className="btn" disabled={pendingBlocked} onClick={() => void history.loadPending()}>
          {history.pending === 'loading' ? 'Cargando entradas anteriores…' : history.pending === 'failed'
            ? 'Volver a intentar entradas anteriores' : 'Cargar entradas retenidas anteriores'}</button>}
    </div>;

  const activeTools = new Map<string, ToolCallRecord>();
  for (const message of activeActivity) {
    if (!message.activitySourceId) continue;
    for (const tool of toolsBySource.get(message.activitySourceId) ?? []) activeTools.set(tool.id, tool);
  }
  for (const tool of normalizeToolCallRecords(live?.tools ?? [])) {
    const previous = activeTools.get(tool.id);
    activeTools.set(tool.id, previous ? mergeLedgerToolRecord(previous, tool) : tool);
  }
  const liveTools = streamKey && activeTools.size > 0 ? new Map([[streamKey, [...activeTools.values()]]]) : undefined;
  const liveReply = live && splitAssistantReply(stripInternalRuntimeContext(live.tokens, { streaming: true }), { streaming: true });
  const streamingGroup: ThreadGroup | undefined = live && liveReply && streamKey ? {
    key: streamKey, role: 'assistant', runId: live.runId, senderLabel: sessionAgent?.display_name,
    speaker: sessionAgent ? { kind: 'agent', agent: sessionAgent } : undefined, timestamp: undefined,
    messages: [{ key: streamKey, text: liveReply.text, sourceMessageId: undefined, timestamp: undefined,
      error: undefined, thinking: transcript.reasoning && (reasoning === 'on' || reasoning === 'stream')
        ? (live.thinking && stripInternalRuntimeContext(live.thinking, { streaming: true })) || liveReply.thinking : undefined,
      activitySourceId: streamKey }],
  } : undefined;
  const streaming = streamingGroup && <FramedMessageGroup streaming key={streamKey}
    openToolOutput={presented ? openToolOutput : undefined} toolsBySource={liveTools} visibility={visibility} showTools={transcript.tools} group={streamingGroup} />;
  return <ChatThread scrollRef={scroll} empty={!hasRows && (!custodyControls || Boolean(query))} searchOpen={Boolean(query)}
    positionRail={!query && <ChatPositionRail groups={groups} streaming={streamingGroup} viewport={scroll} presented={presented} mountedRows={mountedRows}
      revealMessage={key => {
        const index = entries.findIndex(row => row.key === key || 'group' in row && row.group.messages.some(message => message.key === key));
        if (index < 0) return;
        manualTailJump.current = false;
        followTail.current = false;
        virtualizer.scrollToIndex(index, { align: 'start' });
      }} />}
    announcement={live ? live.cancellationPending ? 'Cancelación solicitada' : 'Respuesta en curso' : undefined}
    announce={presented}
    loading={loading || undefined} historyBoundary={boundary}
    welcome={history.hiddenThrough ? undefined : <p className="agent-chat__empty">Todavía no hay mensajes en esta conversación.</p>}
    interactions={{
      onFocus: event => setFocusedRow(event.target.closest<HTMLElement>('[data-virtual-row-key]')?.dataset.virtualRowKey),
      onBlur: event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setFocusedRow(undefined);
      },
    }}
    onScroll={event => {
      const element = event.currentTarget;
      if (query) return;
      browseOffset.current = element.scrollTop;
      const atTail = element.scrollHeight - element.clientHeight - element.scrollTop < 48;
      if (manualTailJump.current && !atTail) return;
      if (atTail) manualTailJump.current = false;
      followTail.current = atTail;
      if (presented) onTailVisibility?.(atTail);
    }}
    entries={<><div className="chat-virtual-sizer" ref={sizer}
      style={{ paddingBlockEnd: Math.max(0, scrollMargin + totalSize - (rowsInView.at(-1)?.end ?? scrollMargin)) }}
      data-transcript-rows={keys.length}>
      {rowsInView.map((row, position) => {
        // Only unmounted rows need an estimated gap. Mounted rows use their
        // actual height even before ResizeObserver updates the virtualizer.
        const previousEnd = rowsInView[position - 1]?.end ?? scrollMargin;
        const entry = entries[row.index];
        const group = entry && 'group' in entry ? entry.group : undefined;
        const reviewMessage = group?.messages.find(message => message.workshopReview);
        const notice = reviewMessage?.workshopReview;
        const reviewAgent = findNativeChatAgent(agents, notice?.agentId);
        const reviewScope = attachmentScope && !readOnly && !snapshot?.session_archived &&
          ['owner', 'admin'].includes(reviewRole ?? '') && notice?.agentId === sessionAgentId && reviewMessage?.sourceMessageId
          ? { ...attachmentScope, messageId: reviewMessage.sourceMessageId } : undefined;
        const pendingItem = entry && 'pending' in entry ? entry.pending : undefined;
        return <div className="chat-virtual-row" key={row.key} data-index={row.index} data-virtual-row-key={row.key} ref={virtualizer.measureElement}
          style={{ marginBlockStart: Math.max(0, row.start - previousEnd) }}>
          {notice ? <ChatWorkshopReview key={JSON.stringify([principal, snapshot?.session_id, notice.runId])}
            notice={notice} agentId={reviewAgent?.id} scope={reviewScope} /> : group ? <FramedMessageGroup group={group}
            duration={tail === group ? duration : undefined} toolsBySource={toolsBySource} visibility={visibility} showTools={transcript.tools}
            attachmentsBySource={attachmentsBySource} attachmentScope={attachmentScope} openAttachment={openAttachment}
            openFileLink={attachmentScope ? openFileLink : undefined}
            openToolOutput={presented ? openToolOutput : undefined}
            onReply={presented ? onReply : undefined}
            recoveryScope={recoveryScope} recoveryAuthority={recoveryAuthority}
            onExpandedText={rememberExpandedText}
            readAloudContext={presented ? snapshot?.session_id : undefined} /> : pendingItem
            ? <ChatPendingInputNotice item={pendingItem} disabled={pendingBlocked} dismiss={presented && !readOnly &&
              !snapshot?.session_archived && snapshot?.access === 'owner' && pendingItem.state === 'cancelled' && !pendingItem.queued
              ? () => void history.dismissPending(pendingItem.id) : undefined} /> : streaming}
        </div>;
      })}
    </div>{custodyControls}</>} />;
}
