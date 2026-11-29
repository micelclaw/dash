import { useEffect, useRef, useState } from 'react';
import { ApprovalCard } from '@/components/chat/ApprovalCard';
import { listPendingApprovals, type PendingApproval } from '@/services/approvals.service';
import { useAuthStore } from '@/stores/auth.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { api } from '@/services/api';
import type { MessageApproval } from '@/types/chat';

export function NativeChatApprovals({ conversationId, showHistory, historyOnly = false, readOnly = false }: {
  conversationId: string; showHistory?: boolean; historyOnly?: boolean; readOnly?: boolean;
}) {
  const client = useWebSocketStore((state) => state.client);
  const connection = useWebSocketStore((state) => state.status);
  const revoked = useChatWorkspaceStore(state => state.byConversation[conversationId]?.revoked === true);
  const generation = useAuthStore(state => state.sessionGeneration);
  const [pending, setPending] = useState<PendingApproval[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(historyOnly);
  const [history, setHistory] = useState<MessageApproval[]>();
  const [historyFailed, setHistoryFailed] = useState(false);
  const activeRead = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!client || revoked) return;
    return client.on('approval.*', event => {
      if (event.data.conversation_id !== conversationId || useAuthStore.getState().sessionGeneration !== generation) return;
      // Filter before the React batch can replace this event with another chat's frame.
      setRefresh(value => value + 1);
    });
  }, [client, conversationId, generation, revoked]);
  useEffect(() => {
    if (historyOnly || revoked || connection !== 'connected') return;
    const request = new AbortController();
    activeRead.current = request;
    const current = () => !request.signal.aborted && useAuthStore.getState().sessionGeneration === generation &&
      !useChatWorkspaceStore.getState().byConversation[conversationId]?.revoked;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void listPendingApprovals(conversationId, request.signal).then((approvals) => {
      if (!current()) return;
      const now = Date.now();
      const matching = approvals.filter((approval) =>
        approval.conversation_id === conversationId && Date.parse(approval.expires_at) > now,
      );
      setPending(matching);
      if (matching.length) {
        const expiresAt = Math.min(...matching.map((approval) => Date.parse(approval.expires_at)));
        timer = setTimeout(() => setRefresh((value) => value + 1), Math.min(expiresAt - now + 25, 2 ** 31 - 1));
      }
    }).catch((error: { status?: number }) => {
      if (current() && (error.status === 401 || error.status === 403)) setPending([]);
    });
    return () => {
      request.abort();
      clearTimeout(timer);
      if (activeRead.current === request) activeRead.current = null;
    };
  }, [conversationId, generation, refresh, connection, revoked, historyOnly]);
  useEffect(() => {
    if (!historyOpen || revoked || connection !== 'connected') return;
    const request = new AbortController();
    setHistoryFailed(false);
    void api.get<{ data: (MessageApproval & { conversation_id?: string })[] }>('/approvals/history',
      { conversation_id: conversationId, limit: 12 }, { signal: request.signal }).then(({ data }) => {
      if (!request.signal.aborted && useAuthStore.getState().sessionGeneration === generation &&
          !useChatWorkspaceStore.getState().byConversation[conversationId]?.revoked) {
        setHistory(data.filter(row => row.conversation_id === conversationId && row.status !== 'pending'));
      }
    }).catch(() => {
      if (!request.signal.aborted) { setHistory(undefined); setHistoryFailed(true); }
    });
    return () => request.abort();
  }, [connection, conversationId, generation, historyOpen, refresh, revoked]);

  if (revoked || connection !== 'connected' || (!pending.length && !showHistory && !historyOnly)) return null;
  const past = historyOpen && <section aria-label="Aprobaciones de la conversación" className="max-h-52 overflow-y-auto border-b">
    {historyFailed ? <p role="alert">No se pudieron consultar las aprobaciones.</p> : !history ? <p role="status">Consultando historial…</p>
      : history.length ? history.map(approval => <ApprovalCard key={approval.id} approval={approval} />)
        : <p>Esta conversación aún no tiene aprobaciones resueltas.</p>}
  </section>;
  if (historyOnly) return past;
  return <>{pending.length > 0 && <section aria-label="Aprobaciones pendientes" className="max-h-52 overflow-y-auto border-b">
    {pending.map((approval) => <ApprovalCard key={approval.id} approval={{ ...approval, status: 'pending' }} readOnly={readOnly}
      onDecisionSettled={(resolved) => {
        activeRead.current?.abort();
        if (resolved) setPending((entries) => entries.filter((entry) => entry.id !== approval.id));
        setRefresh((value) => value + 1);
      }} />)}
  </section>}
    {showHistory && <details className="chat-approval-history" open={historyOpen}
      onToggle={event => { setHistoryOpen(event.currentTarget.open); if (!event.currentTarget.open) setHistory(undefined); }}>
      <summary>Historial de aprobaciones</summary>
      {past}
    </details>}
  </>;
}
