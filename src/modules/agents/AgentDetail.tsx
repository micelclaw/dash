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

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/services/api';
import { updateAgentModel } from '@/services/agents-admin.service';
import { ModelSelect } from './ModelSelect';
import { useAgentDetail } from './hooks/use-agent-detail';
import { useContextBudget } from './hooks/use-context-budget';
import { AgentIdentity } from './AgentIdentity';
import { AgentSkills } from './AgentSkills';
import { ContextBudgetBars } from './ContextBudgetBars';
import { AgentActivity } from './AgentActivity';
import { AgentToolAccess } from './AgentToolAccess';
import { EmojiAvatarPicker } from '@/components/shared/EmojiAvatarPicker';
import { useChatStore } from '@/stores/chat.store';
import { AgentAdvancedConfig } from './AgentAdvancedConfig';
import { AgentSecurity } from './AgentSecurity';
import { AgentBootstrapConfig } from './AgentBootstrapConfig';
import { AgentDoctor } from './AgentDoctor';
import { AgentActivityCenter } from './AgentActivityCenter';
import { AgentSharedFolderAccess } from './AgentSharedFolderAccess';
import { AgentDecisionModel } from './AgentDecisionModel';
import { AgentHostedRuntime } from './AgentHostedRuntime';
import { getAgentColor, AGENT_PALETTE, AGENT_COLOR_NAMES } from './agent-colors';
import type { ManagedAgent, AgentDetailTab } from './types';

interface AgentDetailProps {
  agentId: string;
  activeTab: AgentDetailTab;
  onNavigateTab: (tab: AgentDetailTab) => void;
  agents: ManagedAgent[];
  onSelect: (id: string) => void;
  onAgentChanged?: () => void;
  onModelChanged?: (id: string, model: string) => void;
  onBrowseFiles?: (agentId: string) => void;
}

const STATUS_COLORS: Record<string, string> = {
  active: 'var(--text-muted)',
  idle: '#EAB308',
  error: 'var(--error)',
};

function formatRelativeTime(dateStr: string | null): string {
  if (!dateStr) return '—';
  const diff = Date.now() - new Date(dateStr).getTime();
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return 'Ahora';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function AgentDetail({ agentId, agents, activeTab, onNavigateTab: setActiveTab, onSelect, onAgentChanged, onModelChanged, onBrowseFiles }: AgentDetailProps) {
  const navigate = useNavigate();
  const { agent, loading, refetch, observeModel } = useAgentDetail(agentId);
  // Context budget (Overview bar + per-app token badges). Refetches when the
  // agent's skill_modes change (toggling an app núcleo↔completo shifts its tools).
  const { budget: contextBudget, loading: budgetLoading } = useContextBudget(agent?.id ?? null, agent?.skill_modes);
  const appTokens = useMemo(
    () => Object.fromEntries((contextBudget?.apps ?? []).map((a) => [a.skill_id, a.tokens])),
    [contextBudget],
  );
  const [runtimeOpened, setRuntimeOpened] = useState(false);
  const [visitedOverview, setVisitedOverview] = useState(activeTab === 'overview');
  useEffect(() => {
    if (activeTab === 'overview') setVisitedOverview(true);
  }, [activeTab]);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => { scrollRef.current?.scrollTo(0, 0); }, [activeTab]);

  // Inline editing
  const [editingField, setEditingField] = useState<'display_name' | 'role' | null>(null);
  const [editValue, setEditValue] = useState('');
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const colorPickerRef = useRef<HTMLDivElement>(null);

  const handleInlineEdit = useCallback(async (field: 'display_name' | 'role' | 'color' | 'avatar', value: string) => {
    if (!agent || agent.id !== agentId) return;
    const updatesIdentity = field === 'display_name' || field === 'avatar';
    if (updatesIdentity && !agent.revision) {
      toast.error('Reload the agent before saving its identity.');
      return;
    }
    try {
      const result = await api.patch<{ data: { pending_effects?: string[] } }>(
        `/managed-agents/${agent.id}`,
        { [field]: value, ...(updatesIdentity ? { revision: agent.revision } : {}) },
        updatesIdentity ? { timeout: 240_000 } : undefined,
      );
      if (result.data.pending_effects?.length) {
        toast.warning('Identity saved. The workspace or Gateway still needs to sync.');
      }
      refetch();
      onAgentChanged?.();
      void useChatStore.getState().refreshAgents();
    } catch (error) {
      if (updatesIdentity) refetch();
      toast.error(error instanceof Error ? error.message : 'Could not save the agent.');
    }
  }, [agent, agentId, refetch, onAgentChanged]);

  const commitEdit = useCallback(() => {
    if (!editingField || !agent) return;
    const currentValue = editingField === 'display_name' ? agent.display_name : agent.role;
    if (editValue.trim() && editValue.trim() !== currentValue) {
      handleInlineEdit(editingField, editValue.trim());
    }
    setEditingField(null);
  }, [editingField, editValue, agent, handleInlineEdit]);

  // Close color picker on outside click
  useEffect(() => {
    if (!colorPickerOpen) return;
    const handler = (e: MouseEvent) => {
      if (colorPickerRef.current && !colorPickerRef.current.contains(e.target as Node)) {
        setColorPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [colorPickerOpen]);

  // ModelSelect muestra el catálogo personal; Core lo revalida al guardar.
  const [modelSaving, setModelSaving] = useState(false);
  const handleModelSelect = useCallback(async (model: string) => {
    if (!agent || modelSaving) return;
    setModelSaving(true);
    try {
      const result = await updateAgentModel(agent.id, model);
      observeModel(result.id, result.model);
      onModelChanged?.(result.id, result.model);
      if (result.write_receipt.pending) toast.info('Modelo guardado. Aplicación pendiente en Gateway.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to set model';
      toast.error(msg);
    } finally { setModelSaving(false); }
  }, [agent, modelSaving, observeModel, onModelChanged]);

  if (loading || !agent) {
    return (
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        color: 'var(--text-dim)',
        fontSize: '0.875rem',
      }}>
        {loading ? 'Loading...' : 'Agent not found'}
      </div>
    );
  }

  return (
    <div className="agent-detail">
      <header className="agent-detail-header">
        {/* Tabs */}
        <nav aria-label="Pestañas del agente" style={{ display: 'flex', gap: 0, borderBottom: '1px solid var(--border)', overflowX: 'auto', flexShrink: 0 }}>
          {([
            { key: 'overview' as const, label: 'Overview' },
            { key: 'activity' as const, label: 'Actividad' },
            { key: 'tools' as const, label: 'Tools' },
            { key: 'memory' as const, label: 'Memory' },
            { key: 'security' as const, label: 'Security' },
            { key: 'advanced' as const, label: 'Advanced' },
            { key: 'health' as const, label: 'Salud' },
          ]).map(tab => (
            <button
              key={tab.key}
              type="button"
              aria-current={activeTab === tab.key ? 'page' : undefined}
              onClick={() => setActiveTab(tab.key)}
              style={{
                padding: '7px clamp(4px, 1.3cqw, 10px)',
                fontSize: '0.69rem',
                fontWeight: activeTab === tab.key ? 600 : 400,
                color: activeTab === tab.key ? 'var(--amber)' : 'var(--text-dim)',
                background: 'transparent',
                border: 'none',
                borderBottom: activeTab === tab.key ? '2px solid var(--amber)' : '2px solid transparent',
                cursor: 'pointer',
                fontFamily: 'var(--font-sans)',
                transition: 'var(--transition-fast)',
                whiteSpace: 'nowrap',
              }}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="agent-detail-identity">
          <div style={{ marginTop: 2 }}>
            <EmojiAvatarPicker
              value={agent.avatar}
              onChange={(emoji) => handleInlineEdit('avatar', emoji)}
              size={28}
              fallback="🤖"
              title="Change avatar"
            />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* Display Name — click to edit */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
              <div ref={colorPickerRef} style={{ position: 'relative' }}>
                <span
                  onClick={() => setColorPickerOpen(!colorPickerOpen)}
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    background: getAgentColor(agent.name, agent.color),
                    flexShrink: 0,
                    display: 'inline-block',
                    cursor: 'pointer',
                    border: '1px solid rgba(255,255,255,0.15)',
                  }}
                  title="Change color"
                />
                {colorPickerOpen && (
                  <div style={{
                    position: 'absolute',
                    top: '100%',
                    left: 0,
                    marginTop: 6,
                    background: 'rgba(24, 24, 27, 0.95)',
                    backdropFilter: 'blur(16px)',
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--radius-md)',
                    boxShadow: 'var(--shadow-lg)',
                    padding: 6,
                    zIndex: 50,
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, 1fr)',
                    gap: 3,
                    minWidth: 200,
                  }}>
                    {AGENT_PALETTE.map(c => {
                      const selected = c === agent.color;
                      return (
                        <button
                          key={c}
                          onClick={() => {
                            handleInlineEdit('color', c);
                            setColorPickerOpen(false);
                          }}
                          title={AGENT_COLOR_NAMES[c] ?? c}
                          style={{
                            display: 'flex', alignItems: 'center', gap: 8,
                            padding: '5px 8px', borderRadius: 'var(--radius-sm)',
                            background: selected ? 'var(--surface-hover)' : 'transparent',
                            border: selected ? '1px solid var(--amber)' : '1px solid transparent',
                            cursor: 'pointer', textAlign: 'left',
                            fontFamily: 'var(--font-sans)', transition: 'var(--transition-fast)',
                          }}
                          onMouseEnter={e => { if (!selected) e.currentTarget.style.background = 'var(--surface-hover)'; }}
                          onMouseLeave={e => { if (!selected) e.currentTarget.style.background = 'transparent'; }}
                        >
                          <span style={{
                            width: 18, height: 18, borderRadius: '50%', background: c, flexShrink: 0,
                            border: '1px solid rgba(255,255,255,0.15)',
                          }} />
                          <span style={{ fontSize: '0.6875rem', color: selected ? 'var(--amber)' : 'var(--text-dim)', whiteSpace: 'nowrap' }}>
                            {AGENT_COLOR_NAMES[c] ?? c}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              {editingField === 'display_name' ? (
                <input
                  autoFocus
                  value={editValue}
                  onChange={e => setEditValue(e.target.value)}
                  onBlur={commitEdit}
                  onKeyDown={e => { if (e.key === 'Enter') commitEdit(); if (e.key === 'Escape') setEditingField(null); }}
                  style={{
                    background: 'var(--surface)',
                    border: '1px solid var(--amber)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--text)',
                    fontSize: '1rem',
                    fontWeight: 600,
                    padding: '2px 6px',
                    fontFamily: 'var(--font-sans)',
                    outline: 'none',
                    width: '100%',
                  }}
                />
              ) : (
                <span
                  onClick={() => { setEditingField('display_name'); setEditValue(agent.display_name); }}
                  style={{
                    fontSize: '0.875rem',
                    fontWeight: 600,
                    color: 'var(--text)',
                    cursor: 'text',
                    borderBottom: '1px dashed transparent',
                  }}
                  onMouseEnter={e => { e.currentTarget.style.borderBottomColor = 'var(--text-muted)'; }}
                  onMouseLeave={e => { e.currentTarget.style.borderBottomColor = 'transparent'; }}
                  title="Click to edit"
                >
                  {agent.display_name}
                </span>
              )}
            </div>
          </div>
          {!agent.is_chief && <DangerZone agent={agent} onDeleted={() => {
            onAgentChanged?.();
            onSelect('');
          }} />}
        </div>
      </header>

      <div className="agent-detail-scroll" ref={scrollRef}>
        {/* Tab content */}
        {(activeTab === 'overview' || visitedOverview) && <div hidden={activeTab !== 'overview'} className="agent-overview">
          {activeTab === 'overview' && (
            <section className="agent-overview-summary">
              {/* Role — click to edit */}
              {editingField === 'role' ? (
                <input
                  autoFocus
                  value={editValue}
                  onChange={e => setEditValue(e.target.value)}
                  onBlur={commitEdit}
                  onKeyDown={e => { if (e.key === 'Enter') commitEdit(); if (e.key === 'Escape') setEditingField(null); }}
                  style={{
                    background: 'var(--surface)',
                    border: '1px solid var(--amber)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--text-dim)',
                    fontSize: '0.8125rem',
                    padding: '2px 6px',
                    fontFamily: 'var(--font-sans)',
                    outline: 'none',
                    width: '100%',
                    marginBottom: 4,
                  }}
                />
              ) : (
                <div
                  onClick={() => { setEditingField('role'); setEditValue(agent.role); }}
                  style={{
                    fontSize: '0.75rem',
                    color: 'var(--text-dim)',
                    cursor: 'text',
                    borderBottom: '1px dashed transparent',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    marginBottom: 4,
                  }}
                  onMouseEnter={e => { e.currentTarget.style.borderBottomColor = 'var(--text-muted)'; }}
                  onMouseLeave={e => { e.currentTarget.style.borderBottomColor = 'transparent'; }}
                  title={agent.role || "Click to edit"}
                >
                  {agent.role || 'No role defined'}
                </div>
              )}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 6,
                fontSize: '0.688rem',
              }}>
                <div style={{
                  width: 8,
                  height: 8,
                  borderRadius: 'var(--radius-full)',
                  background: STATUS_COLORS[agent.status] || 'var(--text-muted)',
                }} />
                <span style={{ color: 'var(--text)' }}>{agent.status === 'active' ? 'Habilitado · disponibilidad sin comprobar' : agent.status}</span>
                <span style={{ color: 'var(--text-muted)' }}>
                  {' '} · última actividad: {formatRelativeTime(agent.last_active_at)}
                </span>
              </div>
              <div className="agent-overview-model">
                <ModelSelect key={agent.id} agentId={agent.id} value={agent.model} saving={modelSaving} onSelect={(m) => { void handleModelSelect(m); }} />
              </div>
            </section>
          )}
          <AgentIdentity agentId={agentId} visible={activeTab === 'overview'} onBrowseFiles={onBrowseFiles} />
          <AgentDecisionModel agentId={agent.id} />
          <ContextBudgetBars budget={contextBudget} loading={budgetLoading} />
          <AgentSkills skills={agent.skills} agentId={agent.id} agentName={agent.display_name} agentAvatar={agent.avatar ?? undefined} skillModes={agent.skill_modes} appTokens={appTokens} onSkillsChanged={refetch} />
          <AgentActivity agent={agent} onOpenActivity={() => setActiveTab('activity')} />
        </div>}

        {activeTab === 'tools' && (
          <AgentToolAccess agentId={agent.id} agentName={agent.display_name || agent.name} />
        )}

        {activeTab === 'memory' && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 10, padding: 16, border: '1px solid var(--border)', borderRadius: 10, background: 'var(--surface)' }}>
            <strong style={{ fontSize: '0.82rem', color: 'var(--text)' }}>Memory se gestiona desde la vista unificada</strong>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-dim)' }}>Resumen, Recuerdos, Sueños y Configuración viven ahora en la sección Memory de Agents.</span>
            <button
              onClick={() => window.dispatchEvent(new CustomEvent('claw:agents-tab', { detail: 'memory' }))}
              style={{ border: '1px solid var(--amber)', borderRadius: 7, padding: '7px 11px', background: 'var(--amber-dim)', color: 'var(--amber)', cursor: 'pointer', fontSize: '0.76rem', fontWeight: 600 }}
            >Abrir Memory</button>
          </div>
        )}

        {activeTab === 'security' && (
          <AgentSecurity
            agentId={agent.id}
            agentName={agent.display_name || agent.name}
            showSandbox
            showDataScope
            onChanged={onAgentChanged}
          />
        )}

        {activeTab === 'advanced' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {/* Non-security per-agent overrides. Execution policy and sandbox
                now live together in the dedicated Security tab. */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <h3 style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-dim)', margin: '0 0 -8px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Per-agent overrides
              </h3>
              <AgentBootstrapConfig agentId={agent.id} agentName={agent.display_name || agent.name} />
              <AgentSharedFolderAccess agentId={agent.id} agentName={agent.display_name || agent.name} />
            </div>

            <details className="agent-runtime" onToggle={event => setRuntimeOpened(event.currentTarget.open)}>
              <summary>Motor de ejecución alojado · AgentsAPI</summary>
              {runtimeOpened && <AgentHostedRuntime agentId={agent.id} onNewConversation={() => {
                const chat = useChatStore.getState();
                chat.startNewConversation();
                chat.selectAgent(agent.name);
                navigate('/chat');
              }} />}
            </details>

            {/* Global defaults. Editing here affects every agent that
                inherits — distinct from the per-agent block above. */}
            <div>
              <h3 style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-dim)', margin: '0 0 8px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Global defaults
              </h3>
              <AgentAdvancedConfig />
            </div>
          </div>
        )}

        {activeTab === 'activity' && (
          <AgentActivityCenter agentId={agent.id} agents={agents} />
        )}

        {activeTab === 'health' && (
          <AgentDoctor
            agentId={agent.id}
            agentName={agent.display_name || agent.name}
            onAgentChanged={onAgentChanged}
            onNavigateTab={setActiveTab}
          />
        )}
      </div>
    </div>
  );
}

function DangerZone({ agent, onDeleted }: { agent: ManagedAgent; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [deleting, setDeleting] = useState(false);

  const handleDelete = useCallback(async () => {
    if (typed !== agent.name) return;
    setDeleting(true);
    try {
      const result = await api.delete<{ data: { pending_effects?: string[] } }>(
        `/managed-agents/${agent.id}`, undefined, { timeout: 180_000 },
      );
      if (result.data.pending_effects?.length) {
        toast.warning('El agente se retiró. Queda pendiente sincronizar su acceso y sus permisos.');
      } else {
        toast.success(`Deleted ${agent.display_name}`);
      }
      onDeleted();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
      setOpen(false);
      setTyped('');
    }
  }, [agent.id, agent.name, agent.display_name, typed, onDeleted]);

  return (
    <>
      <button type="button" className="agent-delete-trigger" onClick={() => setOpen(true)}
        title="Retirar agente" aria-label={`Retirar a ${agent.display_name}`}>
        <Trash2 size={14} />
      </button>

      {open && createPortal(
        <div
          onClick={() => !deleting && setOpen(false)}
          style={{
            position: 'fixed', inset: 0, zIndex: 100,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'rgba(0, 0, 0, 0.6)', backdropFilter: 'blur(8px)',
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              background: 'var(--card)', border: '1px solid var(--border)',
              borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-lg)',
              padding: 24, maxWidth: 440, width: '90vw', fontFamily: 'var(--font-sans)',
            }}
          >
            <h3 style={{ margin: 0, fontSize: '1.0625rem', fontWeight: 600, color: 'var(--text)' }}>
              Delete &ldquo;{agent.display_name}&rdquo;?
            </h3>
            <p style={{ margin: '10px 0 0', fontSize: '0.8125rem', color: 'var(--text-dim)', lineHeight: 1.5 }}>
              This revokes its tokens, removes it from openclaw.json, and soft-deletes the DB row.
              The workspace files at <code style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>{agent.workspace_path || '~/.openclaw/workspaces/...'}</code> stay on disk for recovery.
            </p>
            <div style={{ marginTop: 14, fontSize: '0.75rem', color: 'var(--text-dim)' }}>
              Type <code style={{ fontFamily: 'var(--font-mono)', color: 'var(--error)' }}>{agent.name}</code> to confirm:
            </div>
            <input
              autoFocus
              value={typed}
              onChange={e => setTyped(e.target.value)}
              disabled={deleting}
              style={{
                marginTop: 6, width: '100%', boxSizing: 'border-box',
                background: 'var(--surface)', border: '1px solid var(--border)',
                borderRadius: 'var(--radius-sm)', color: 'var(--text)',
                fontSize: '0.8125rem', fontFamily: 'var(--font-mono)',
                padding: '8px 10px', outline: 'none',
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button
                onClick={() => { setOpen(false); setTyped(''); }}
                disabled={deleting}
                style={{
                  padding: '8px 16px', borderRadius: 'var(--radius-md)',
                  fontSize: '0.8125rem', fontFamily: 'var(--font-sans)',
                  cursor: deleting ? 'not-allowed' : 'pointer',
                  border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-dim)',
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleDelete}
                disabled={typed !== agent.name || deleting}
                style={{
                  padding: '8px 16px', borderRadius: 'var(--radius-md)',
                  fontSize: '0.8125rem', fontFamily: 'var(--font-sans)',
                  cursor: typed !== agent.name || deleting ? 'not-allowed' : 'pointer',
                  border: 'none',
                  background: typed === agent.name && !deleting ? 'var(--error)' : 'var(--surface-hover)',
                  color: typed === agent.name && !deleting ? '#fff' : 'var(--text-muted)',
                  fontWeight: 600,
                  display: 'flex', alignItems: 'center', gap: 6,
                }}
              >
                {deleting && <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />}
                {deleting ? 'Deleting…' : 'Delete agent'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
