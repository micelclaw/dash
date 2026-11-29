import { create } from 'zustand';
import { ApiError, api } from '@/services/api';
import { useAuthStore } from '@/stores/auth.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import type { ChatSendScope } from './chat-send-contract';
import { invalidateSessionProcessesRead } from './chat-workspace-observation';

type StopOutcome = 'requesting' | 'requested' | 'unconfirmed' | 'denied';
type StopSnapshot = { pending: ReadonlyMap<string, StopOutcome>; revision: number };
type ProcessTarget = { process_id: string; instance_id: string; name: string; status: string; can_stop: boolean };

const idle: StopSnapshot = { pending: new Map(), revision: 0 };
const requests = new Map<string, AbortController>();
const useStopSnapshots = create<{ bySession: ReadonlyMap<string, StopSnapshot> }>(() => ({ bySession: new Map() }));
const scopeKey = ({ principal, conversationId, sessionKey, sessionId }: ChatSendScope) =>
  JSON.stringify([principal, conversationId, sessionKey, sessionId]);

export function useProcessStopSnapshot(scope: ChatSendScope, enabled = true): StopSnapshot {
  const key = scopeKey(scope);
  return useStopSnapshots(state => enabled ? state.bySession.get(key) ?? idle : idle);
}

export function clearChatProcessStops() {
  for (const request of requests.values()) request.abort();
  requests.clear();
  useStopSnapshots.setState({ bySession: new Map() });
}

export async function requestChatProcessStop(scope: ChatSendScope, target: ProcessTarget) {
  const key = scopeKey(scope);
  const instance = target.instance_id;
  const authorized = () => {
    const { user, sessionGeneration, logoutState } = useAuthStore.getState();
    return logoutState === 'idle' && user && `${user.id}:${sessionGeneration}` === scope.principal &&
      !useChatWorkspaceStore.getState().byConversation[scope.conversationId]?.revoked;
  };
  const canRequest = () => authorized() && !requests.has(key) &&
    !useStopSnapshots.getState().bySession.get(key)?.pending.has(instance);
  if (target.status !== 'running' || !target.can_stop || !canRequest() ||
      !window.confirm(`¿Detener el proceso «${target.name}» de esta sesión?`) || !canRequest()) return;

  const controller = new AbortController();
  requests.set(key, controller);
  const mark = (outcome: StopOutcome) => useStopSnapshots.setState(state => {
    const current = state.bySession.get(key) ?? idle;
    return { bySession: new Map(state.bySession).set(key, {
      pending: new Map(current.pending).set(instance, outcome),
      revision: current.revision + (outcome === 'requesting' ? 0 : 1),
    }) };
  });
  const settle = (outcome: StopOutcome) => {
    if (controller.signal.aborted || !authorized()) return;
    invalidateSessionProcessesRead(scope);
    mark(outcome);
  };
  mark('requesting');
  try {
    const { data } = await api.post<{ data: { requested: boolean } }>(
      `/conversations/threads/${encodeURIComponent(scope.conversationId)}/processes/stop`,
      { session_id: scope.sessionId, process_id: target.process_id, instance_id: instance },
      { signal: controller.signal },
    );
    settle(data.requested ? 'requested' : 'unconfirmed');
  } catch (error) {
    settle(error instanceof ApiError && error.status === 403 ? 'denied' : 'unconfirmed');
  } finally {
    if (requests.get(key) === controller) requests.delete(key);
  }
}
