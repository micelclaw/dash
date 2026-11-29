import { useEffect, useRef, useState } from 'react';
import { ApprovalCard } from '@/components/chat/ApprovalCard';
import { listPendingApprovals, type PendingApproval } from '@/services/approvals.service';
import { useAuthStore } from '@/stores/auth.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { api } from '@/services/api';
import type { MessageApproval } from '@/types/chat';

type Props = {
  conversationId: string; showHistory?: boolean; historyOnly?: boolean; readOnly?: boolean;
};

export function NativeChatApprovals(props: Props) {
  const connection = useWebSocketStore((state) => state.status);
  const revoked = useChatWorkspaceStore(state => state.byConversation[props.conversationId]?.revoked === true);
  const generation = useAuthStore(state => state.sessionGeneration);
  const [historyOpen, setHistoryOpen] = useState(Boolean(props.historyOnly));
  if (revoked || connection !== 'connected') return null;
  return <ConnectedChatApprovals key={JSON.stringify([generation, props.conversationId])} {...props}
    generation={generation} historyOpen={historyOpen} setHistoryOpen={setHistoryOpen} />;
}

function ConnectedChatApprovals({ conversationId, showHistory, historyOnly = false, readOnly = false,
  generation, historyOpen, setHistoryOpen }: Props & {
  generation: number; historyOpen: boolean; setHistoryOpen: (value: boolean) => void;
}) {
  const client = useWebSocketStore((state) => state.client);
  const [pending, setPending] = useState<PendingApproval[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [confirmedAt, setConfirmedAt] = useState<number>();
  const [failedAt, setFailedAt] = useState<number>();
  const [history, setHistory] = useState<MessageApproval[]>();
  const [historyFailed, setHistoryFailed] = useState(false);
  const activeRead = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!client) return;
    return client.on('approval.*', event => {
      if (event.data.conversation_id !== conversationId || useAuthStore.getState().sessionGeneration !== generation) return;
      // Filter before the React batch can replace this event with another chat's frame.
      setRefresh(value => value + 1);
    });
  }, [client, conversationId, generation]);
  useEffect(() => {
    if (historyOnly) return;
    const request = new AbortController();
    activeRead.current = request;
    const current = () => !request.signal.aborted && useAuthStore.getState().sessionGeneration === generation &&
      !useChatWorkspaceStore.getState().byConversation[conversationId]?.revoked;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      request.signal.throwIfAborted();
      const approvals = await listPendingApprovals(conversationId, request.signal);
      if (!current()) return;
      const now = Date.now();
      const matching = approvals.filter((approval) =>
        approval.conversation_id === conversationId && Date.parse(approval.expires_at) > now,
      );
      setPending(matching);
      setConfirmedAt(refresh);
      setFailedAt(undefined);
      if (matching.length) {
        const expiresAt = Math.min(...matching.map((approval) => Date.parse(approval.expires_at)));
        timer = setTimeout(() => setRefresh((value) => value + 1), Math.min(expiresAt - now + 25, 2 ** 31 - 1));
      }
    };
    void Promise.resolve().then(read).catch((error: { status?: number }) => {
      if (!current()) return;
      setFailedAt(refresh);
      if (error.status === 401 || error.status === 403 || error.status === 404) setPending([]);
    });
    return () => {
      request.abort();
      clearTimeout(timer);
      if (activeRead.current === request) activeRead.current = null;
    };
  }, [conversationId, generation, refresh, historyOnly]);
  useEffect(() => {
    if (!historyOpen) return;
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
  }, [conversationId, generation, historyOpen, refresh]);

  const failed = failedAt === refresh;
  if (!pending.length && !showHistory && !historyOnly && !failed) return null;
  const past = historyOpen && <section aria-label="Aprobaciones de la conversación" className="max-h-52 overflow-y-auto border-b">
    {historyFailed ? <p role="alert">No se pudieron consultar las aprobaciones.</p> : !history ? <p role="status">Consultando historial…</p>
      : history.length ? history.map(approval => <ApprovalCard key={approval.id} approval={approval} />)
        : <p>Esta conversación aún no tiene aprobaciones resueltas.</p>}
  </section>;
  if (historyOnly) return past;
  return <>{failed && <div role="alert">No se pudo comprobar el estado de las aprobaciones.{' '}
    <button type="button" className="btn" onClick={() => setRefresh(value => value + 1)}>Volver a comprobar las aprobaciones</button>
  </div>}{pending.length > 0 && <section aria-label="Aprobaciones pendientes" className="max-h-52 overflow-y-auto border-b">
    {pending.map((approval) => <ApprovalCard key={approval.id} approval={{ ...approval, status: 'pending' }} readOnly={readOnly}
      revalidating={confirmedAt !== refresh}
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
