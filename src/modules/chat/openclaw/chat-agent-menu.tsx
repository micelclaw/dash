/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · composer agent selection and accessible menu, with Core's personal roster.
 */
import { Bot, Check, ChevronDown, ExternalLink } from 'lucide-react';
import { Link } from 'react-router';
import { AgentAvatar } from '@/components/shared/AgentAvatar';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { getAgentColor } from '@/modules/agents/agent-colors';
import { nativeManagementHref } from '@/services/native-shell-contract';
import type { ChatSendScope } from './chat-send-contract';
import { findNativeChatAgent, useChatAgentRoster } from './use-chat-agent-roster';
import './chat-agent-menu.css';

export function ChatAgentMenu({ scope, onChooseAgent }: { scope: ChatSendScope; onChooseAgent?: (nativeId: string) => void }) {
  const { agents, ready, refresh } = useChatAgentRoster();
  const currentId = scope.sessionKey.split(':')[1];
  const current = findNativeChatAgent(agents, currentId);
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild>
      <button type="button" className="btn btn--ghost chat-agent-menu__trigger" aria-label="Agente"
        title={current?.display_name ?? 'Agente'} style={{ color: current && getAgentColor(current.name, current.color) }}>
        {current ? <span className="chat-agent-menu__avatar"><AgentAvatar name={current.name} title={current.display_name}
          avatar={current.avatar ?? null} color={current.color} size={19} /></span>
          : <Bot size={16} aria-hidden="true" />}
        <span className="chat-agent-menu__name">{current?.display_name ?? 'Agente'}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent side="top" align="start" aria-label="Agente de la conversación" aria-labelledby={undefined} className="chat-agent-menu__options">
      {!ready && <DropdownMenuItem onSelect={event => { event.preventDefault(); void refresh(); }}>Consultar mis agentes</DropdownMenuItem>}
      {ready && !agents.length && <p className="chat-agent-menu__empty" role="status">Tu perfil no tiene agentes disponibles.</p>}
      {agents.map(agent => {
        const nativeId = agent.native_agent_id;
        if (!nativeId || findNativeChatAgent(agents, nativeId) !== agent || agent.role === 'slack_meeting') return null;
        const selected = nativeId === currentId;
        return <DropdownMenuItem key={nativeId} role="menuitemradio" aria-checked={selected} disabled={!selected && !onChooseAgent}
          onSelect={() => { if (!selected) onChooseAgent?.(nativeId); }}>
          <AgentAvatar avatar={agent.avatar ?? null} name={agent.name} title={agent.display_name} color={agent.color} size={20} />
          <span className="chat-agent-menu__name">{agent.display_name}</span>
          {selected && <Check size={14} aria-hidden="true" />}
        </DropdownMenuItem>;
      })}
      {current?.id && <>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to={nativeManagementHref({ kind: 'agent', agentId: current.id })} state={{ fromChat: scope.conversationId }}>
            <ExternalLink size={14} aria-hidden="true" />Abrir agente
          </Link>
        </DropdownMenuItem>
      </>}
      {ready && agents.length > 0 && !current && <p className="chat-agent-menu__empty" role="status">El agente de este hilo no está en tu catálogo.</p>}
    </DropdownMenuContent>
  </DropdownMenu>;
}
