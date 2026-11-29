/**
 * Copyright (c) 2026 Micelclaw (Víctor García Valdunciel)
 * All rights reserved.
 *
 * This file is part of Micelclaw OS and is proprietary software.
 * Unauthorized copying, modification, distribution, or use of this
 * file, via any medium, is strictly prohibited.
 *
 * See LICENSE in the root of this repository for full terms.
 * https://micelclaw.com
 */

import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, UserPlus } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { AgentAvatar } from '@/components/shared/AgentAvatar';
import type { ManagedAgent } from '@/modules/agents/types';
import { useI18n } from '@/i18n';
import { readAgentModelCatalog, type AgentModelCatalog } from '@/services/agents-admin.service';
import { canonicalModelAddKey } from '@/stores/gateway-model-add.store';
import { useAuthStore } from '@/stores/auth.store';
import { useGatewayStore } from '@/stores/gateway.store';
import { useShallow } from 'zustand/react/shallow';

/**
 * Botón "Asignar" de la tarjeta de modelo (sustituye al viejo Set Default):
 * popover con los agentes del usuario — elegir uno asigna ESTE modelo a ese
 * agente (POST /managed-agents/:id/set-model, aplica a sesiones nuevas).
 */
export function AssignAgentButton({ agents, model, disabled, disabledReason, onAssign }: {
  agents: ManagedAgent[];
  model: string;
  /** orphan / no_auth: no tiene sentido asignar. */
  disabled?: boolean;
  disabledReason?: string;
  onAssign: (agent: ManagedAgent) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const auth = useAuthStore(state => state.sessionGeneration);
  const key = canonicalModelAddKey(model);
  const [observed, setObserved] = useState<{ auth: number; catalogs: Record<string, AgentModelCatalog | null> }>();
  const catalogs = observed?.auth === auth ? observed.catalogs : {};
  const requests = useRef<{ controller: AbortController; started: Set<string> } | null>(null);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    requests.current = { controller, started: new Set() };
    return () => { controller.abort(); requests.current = null; };
  }, [open, auth]);
  const readAgent = (id: string) => {
    const request = requests.current;
    if (!request || request.started.has(id)) return;
    request.started.add(id);
    void readAgentModelCatalog(id, request.controller.signal).catch(() => null).then(catalog => {
      if (!request.controller.signal.aborted) setObserved(previous => ({ auth, catalogs: {
        ...previous?.auth === auth ? previous.catalogs : {}, [id]: catalog,
      } }));
    });
  };
  const pending = useGatewayStore(state => !!key && Object.values(state.agentModelAssignments).includes(key));
  const assigned = useGatewayStore(useShallow(state => open ? agents.map(agent =>
    canonicalModelAddKey(state.agentModels[agent.id] ?? agent.model) === key) : []));
  const assigning = useGatewayStore(useShallow(state => open ? agents.map(agent => Boolean(state.agentModelAssignments[agent.id])) : []));

  return (
    <Popover open={open} onOpenChange={value => { if (value) setObserved(undefined); setOpen(value); }}>
      <PopoverTrigger asChild>
        <button
          disabled={disabled}
          title={disabled ? disabledReason : t('gateway.models.assign')}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          style={{
            background: hovered && !disabled ? 'var(--amber-dim)' : 'transparent',
            color: hovered && !disabled ? 'var(--amber)' : 'var(--text-dim)',
            border: '1px solid transparent',
            borderRadius: 'var(--radius-sm)',
            padding: '4px 10px',
            fontSize: '0.75rem',
            cursor: disabled ? 'not-allowed' : 'pointer',
            transition: 'var(--transition-fast)',
            fontFamily: 'var(--font-sans)',
            display: 'flex', alignItems: 'center', gap: 4,
            opacity: disabled ? 0.4 : 1,
          }}
        >
          {pending ? <Loader2 size={12} className="animate-spin" /> : <UserPlus size={12} />}
          {pending ? 'Asignando…' : t('gateway.models.assignAction')}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" style={{ width: 248, padding: 6 }}>
        <div style={{
          fontSize: '0.6875rem', color: 'var(--text-dim)',
          padding: '4px 8px 6px', fontFamily: 'var(--font-sans)',
        }}>
          {t('gateway.models.assignHelp')}
        </div>
        {agents.length === 0 && (
          <div style={{ padding: '6px 8px', fontSize: '0.75rem', color: 'var(--text-dim)' }}>
            {t('gateway.models.noAgents')}
          </div>
        )}
        {agents.map((a, i) => {
          const catalog = catalogs[a.id];
          const already = catalog
            ? catalog.defaults?.primary_source === 'agent' && canonicalModelAddKey(catalog.agent_default_model ?? '') === key
            : assigned[i];
          const busy = assigning[i];
          const selectable = catalog?.catalog_status === 'confirmed' && catalog.models.some(option => option.id === key);
          const denied = catalog?.catalog_status === 'confirmed' && !selectable;
          const restriction = denied ? 'Modelo no seleccionable para este agente' : 'Disponibilidad sin comprobar';
          return (
            <button
              key={a.id}
              disabled={already || busy || denied}
              data-model-availability={selectable ? 'selectable' : denied ? 'denied' : 'unknown'}
              title={already ? t('gateway.models.alreadyAssigned', { agent: a.display_name }) : selectable ? undefined : restriction}
              onClick={() => { onAssign(a); setOpen(false); }}
              style={{
                display: 'flex', alignItems: 'center', gap: 8,
                width: '100%', padding: '6px 8px',
                background: 'transparent', border: 'none',
                borderRadius: 'var(--radius-sm)',
                cursor: already || busy ? 'default' : 'pointer',
                fontFamily: 'var(--font-sans)',
              }}
              onFocus={() => readAgent(a.id)}
              onMouseEnter={(e) => {
                readAgent(a.id);
                if (!already && !busy && !denied) e.currentTarget.style.background = 'var(--surface-hover)';
              }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
            >
              <AgentAvatar avatar={a.avatar} name={a.name} color={a.color} size={20} title={a.display_name} />
              <span style={{
                flex: 1, textAlign: 'left', fontSize: '0.8125rem',
                color: already ? 'var(--amber)' : 'var(--text)',
                fontWeight: already ? 600 : 400,
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {a.display_name}
              </span>
              {busy
                ? <Loader2 size={13} className="animate-spin" style={{ color: 'var(--text-dim)', flexShrink: 0 }} />
                : already ? <Check size={13} style={{ color: 'var(--amber)', flexShrink: 0 }} />
                  : !selectable ? <small aria-label={restriction}>{catalog === undefined ? '…' : 'Sin opción'}</small> : null}
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
