import { useEffect } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { useChatStore } from '@/stores/chat.store';
import type { Agent } from '@/types/chat';

const noAgents: readonly Agent[] = [];

/** Use Core's exact native IDs, and retire the old account's display data on the first render. */
export function useChatAgentRoster(demand = true) {
  const principal = useAuthStore(state => state.user && state.logoutState === 'idle'
    ? `${state.user.id}:${state.sessionGeneration}` : undefined);
  const ready = useChatStore(state => principal !== undefined && state.agentsPrincipal === principal);
  const agents = useChatStore(state => ready ? state.agents : noAgents);
  const refresh = useChatStore(state => state.refreshAgents);
  useEffect(() => {
    if (demand && principal && !ready) void refresh(false);
  }, [demand, principal, ready, refresh]);
  return { agents, ready, refresh };
}

export function findNativeChatAgent(agents: readonly Agent[], id: string | undefined) {
  if (!id) return undefined;
  const matches = agents.filter(agent => agent.native_agent_id === id);
  return matches.length === 1 ? matches[0] : undefined;
}
