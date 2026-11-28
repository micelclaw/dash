/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ChatView and composer reused in the persistent Dash dock.
 */
import { useLayoutEffect, useRef, type ReactNode, type Ref } from 'react';
import { PanelTopClose, PanelTopOpen } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { useAuthStore } from '@/stores/auth.store';
import { useChatStore } from '@/stores/chat.store';
import { nativeChatHref } from '@/services/native-shell-contract';
import { ChatPaneComposer } from './chat-pane-composer';
import { ChatHistoryPlaceholder, ChatPaneTranscript } from './chat-pane-transcript';
import { useChatPaneHistory } from './use-chat-pane-history';
import { observeChatReadMarker } from './chat-history-registry';
import { useChatSessionUnread } from './chat-session-unread';
import { useChatHiddenReads } from './use-chat-hidden-reads';
import { ChatSessionNotices } from './chat-session-attention';
import { isLedgerConversation, useChatConversationSummary } from './use-chat-conversation-summary';

type DockProps = { expanded: boolean; onExpand: () => void; onCollapse: () => void;
  panel?: { ref: Ref<HTMLDivElement>; height: number | string; resize?: ReactNode } };

export function ChatGlobalDock(props: DockProps) {
  const user = useAuthStore(state => state.user);
  const generation = useAuthStore(state => state.sessionGeneration);
  const conversation = useChatStore(state => state.activeConversationId);
  const navigate = useNavigate();
  if (!user) return null;
  const principal = `${user.id}:${generation}`;
  if (!conversation) return <button type="button" className="btn" onClick={() => navigate('/chat')}>Abrir Chat</button>;
  return <DockForSummary key={`${principal}:${conversation}`} principal={principal} conversation={conversation}
    {...props} />;
}

function DockForSummary(props: DockProps & { principal: string; conversation: string }) {
  const summary = useChatConversationSummary(props.conversation, true);
  if (summary.status === 'loading') return <p role="status" className="px-3 py-2">Abriendo conversación…</p>;
  if (summary.status !== 'ready' || isLedgerConversation(summary.record)) {
    return <Link className="btn btn--ghost" to={nativeChatHref(props.conversation)}>Abrir en Chat</Link>;
  }
  return <DockForConversation {...props} readOnly={summary.record.access === 'viewer'} />;
}

function DockForConversation({ principal, conversation, expanded, onExpand, onCollapse, panel, readOnly }: DockProps & {
  principal: string; conversation: string; readOnly: boolean;
}) {
  const navigate = useNavigate();
  const history = useChatPaneHistory(conversation, true);
  const editor = useRef<HTMLTextAreaElement>(null);
  const collapsedStatus = useRef<HTMLDivElement>(null);
  const snapshot = history.snapshot;
  useLayoutEffect(() => {
    if (snapshot && !readOnly && document.activeElement === collapsedStatus.current && !editor.current?.disabled) {
      editor.current?.focus({ preventScroll: true });
    }
  }, [readOnly, snapshot]);
  const scope = snapshot && { principal, conversationId: conversation, sessionId: snapshot.session_id, sessionKey: snapshot.session_key };
  const childAttention = useChatHiddenReads(principal, conversation, snapshot, expanded && history.phase === 'committed' &&
    !snapshot?.session_archived, !readOnly && snapshot?.access !== 'viewer');
  useChatSessionUnread(scope, snapshot?.session_read_marker, !readOnly && snapshot?.access !== 'viewer' && !snapshot?.session_archived,
    expanded, history.phase === 'committed', (marker, attention) => {
      if (scope) observeChatReadMarker({ principal, conversationId: conversation }, scope.sessionKey, scope.sessionId, marker, attention);
    });
  return <div className="agent-chat chat-global-dock">
    {expanded && <div ref={panel?.ref} className="chat-global-dock__transcript" style={{ height: panel?.height ?? '30vh' }}>
      {panel?.resize}
      {!snapshot?.session_archived && <ChatSessionNotices session={snapshot?.session_attention} child={childAttention} />}
      <ChatPaneTranscript history={history} presented conversationId={conversation} readOnly={readOnly} />
    </div>}
    <div ref={collapsedStatus} tabIndex={-1} className="px-3">
      {!expanded && !snapshot && <ChatHistoryPlaceholder phase={history.phase} retry={() => {
        collapsedStatus.current?.focus({ preventScroll: true });
        history.retry();
      }} />}
    </div>
    <div className="chat-global-dock__footer">
      {snapshot?.session_archived ? <Link className="btn btn--ghost" to={nativeChatHref(conversation)}>Conversación archivada · Abrir en Chat</Link>
        : <ChatPaneComposer scope={scope} editorRef={editor} commands={snapshot?.commands} composerSettings={snapshot?.session_composer} nativeHistory={snapshot}
            historyReady={history.phase === 'committed'}
            readOnly={readOnly || snapshot?.access === 'viewer'} add={undefined}
            onChooseAgent={nativeId => {
              const query = new URLSearchParams({ new: '1', agent: nativeId });
              void navigate({ pathname: '/chat', search: query.toString() });
            }} openCompanion={launchId => {
              void navigate(nativeChatHref(conversation), { state: { companionLaunch: launchId } });
            }} />}
      <button className="btn btn--ghost btn--icon" type="button" aria-label={expanded ? 'Plegar conversación' : 'Ver conversación'}
        onClick={expanded ? onCollapse : onExpand}>
        {expanded ? <PanelTopClose size={16} aria-hidden="true" /> : <PanelTopOpen size={16} aria-hidden="true" />}
      </button>
      {expanded && <Link className="btn btn--ghost" to={nativeChatHref(conversation)}>Abrir en Chat</Link>}
    </div>
  </div>;
}
