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

import { useEffect, useMemo, useState, useRef, type ReactNode } from 'react';
import { Plus, Search, Pencil, Trash2, PanelLeftClose, Info, Copy, Check, GitBranch, Clock3, CircleCheck, CircleX, Paperclip, X, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useShallow } from 'zustand/react/shallow';
import { useChatStore } from '@/stores/chat.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { getMockConversations, getMockMessages } from '@/services/mock';
import { Input } from '@/components/ui/input';
import { ContextMenu } from '@/components/shared/ContextMenu';
import { AgentAvatar } from '@/components/shared/AgentAvatar';
import { getAgentColor } from '@/modules/agents/agent-colors';
import type { ContextMenuItem } from '@/components/shared/ContextMenu';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import type { ChatAttachment, Conversation } from '@/types/chat';
import { api } from '@/services/api';
import { stripInternalRuntimeContext } from './openclaw/chat-display-text';
import { SESSION_DRAG_MIME } from './openclaw/split-drop-zone';
import { isLedgerConversation } from './openclaw/use-chat-conversation-summary';
import { ChatSessionAttentionBadge, isCurrentAttention, useAttentionClock } from './openclaw/chat-session-attention';
import type { NativeSessionAttention } from '@/services/openclaw-react-chat.service';
import type { ChatCollection } from '@/modules/gateway/tabs/personal-session-api';
import type { ChatSessionDisplay } from './openclaw/chat-session-appearance';
import type { ChatSessionPlacement } from './openclaw/chat-session-organization';
import { SessionAppearanceMark } from '@/modules/gateway/tabs/SessionAppearanceMenu';
import { useChatAgentRoster } from './openclaw/use-chat-agent-roster';

function formatRelativeDate(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfYesterday = new Date(startOfToday.getTime() - 86_400_000);
  const startOfWeek = new Date(startOfToday.getTime() - 86_400_000 * ((startOfToday.getDay() + 6) % 7));
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

  if (date >= startOfToday) return time;
  if (date >= startOfYesterday) return `Yesterday ${time}`;
  if (date >= startOfWeek) {
    const weekday = date.toLocaleDateString('en-GB', { weekday: 'short' });
    return `${weekday} ${time}`;
  }
  if (date >= startOfMonth) return date.toLocaleDateString('en-GB', { month: 'short', day: 'numeric' });
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function groupByDate<T extends { id: string; created_at: string; updated_at?: string }>(conversations: T[]) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfYesterday = new Date(startOfToday.getTime() - 86_400_000);
  const startOfWeek = new Date(startOfToday.getTime() - 86_400_000 * ((startOfToday.getDay() + 6) % 7));
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const groups: { label: string; items: typeof conversations }[] = [];
  const today: typeof conversations = [];
  const yesterday: typeof conversations = [];
  const thisWeek: typeof conversations = [];
  const thisMonth: typeof conversations = [];
  const older: typeof conversations = [];

  for (const conv of conversations) {
    // Group by last activity (updated_at if present, else created_at).
    // A thread that was created yesterday but is still active today
    // belongs in TODAY, not YESTERDAY.
    const date = new Date(conv.updated_at ?? conv.created_at);
    if (date >= startOfToday) today.push(conv);
    else if (date >= startOfYesterday) yesterday.push(conv);
    else if (date >= startOfWeek) thisWeek.push(conv);
    else if (date >= startOfMonth) thisMonth.push(conv);
    else older.push(conv);
  }

  if (today.length) groups.push({ label: 'Today', items: today });
  if (yesterday.length) groups.push({ label: 'Yesterday', items: yesterday });
  if (thisWeek.length) groups.push({ label: 'This Week', items: thisWeek });
  if (thisMonth.length) groups.push({ label: 'This Month', items: thisMonth });
  if (older.length) groups.push({ label: 'Older', items: older });

  return groups;
}

interface ConversationsSidebarProps {
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  headerAccessory?: ReactNode;
  chatPage?: { selected?: string; pinned?: readonly string[]; archived?: ReadonlySet<string>; unread?: ReadonlySet<string>;
    placements?: ReadonlyMap<string, ChatSessionPlacement>; collections?: ChatCollection[]; appearance?: ReadonlyMap<string, ChatSessionDisplay>;
    involvement?: { enabled: boolean; ids?: ReadonlySet<string> | null; choose: (value: boolean) => void; retry: () => void };
    search?: { text: string; change: (text: string) => void };
    attention?: Readonly<Record<string, NativeSessionAttention>>; dragSessions?: boolean; onSelect: (id: string) => void; onRename?: (id: string) => void; onNew: () => void };
}

export function ConversationsSidebar({ collapsed, onToggleCollapse, chatPage, headerAccessory }: ConversationsSidebarProps) {
  const conversations = useChatStore((s) => s.conversations);
  const nativeTitles = useChatStore((s) => s.nativeTitles);
  const activeConversationId = useChatStore((s) => s.activeConversationId);
  const selectConversation = useChatStore((s) => s.selectConversation);
  const startNewConversation = useChatStore((s) => s.startNewConversation);
  const deleteConversation = useChatStore((s) => s.deleteConversation);
  const renameConversation = useChatStore((s) => s.renameConversation);
  const setConversations = useChatStore((s) => s.setConversations);
  const addMessage = useChatStore((s) => s.addMessage);
  const unreadByConv = useChatStore((s) => s.unreadByConv);
  const attentionTime = useAttentionClock(Object.values(chatPage?.attention ?? {}));
  const backgroundRuns = useChatStore((s) => s.backgroundRuns);
  const startBackgroundConversation = useChatStore((s) => s.startBackgroundConversation);
  const cancelBackgroundConversation = useChatStore((s) => s.cancelBackgroundConversation);
  const legacyAgents = useChatStore((s) => s.agents);
  const personalRoster = useChatAgentRoster(Boolean(chatPage));
  const agents = chatPage ? personalRoster.agents : legacyAgents;
  const [localSearch, setLocalSearch] = useState('');
  const searchQuery = chatPage?.search?.text ?? localSearch;
  const setSearchQuery = chatPage?.search?.change ?? setLocalSearch;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const editInputRef = useRef<HTMLInputElement>(null);
  // Details modal — set to the conversation whose IDs the user wants to inspect.
  const [detailsConv, setDetailsConv] = useState<Conversation | null>(null);
  const [backgroundDialogOpen, setBackgroundDialogOpen] = useState(false);
  const [backgroundAgent, setBackgroundAgent] = useState('francis');
  const [backgroundPrompt, setBackgroundPrompt] = useState('');
  const [backgroundAttachments, setBackgroundAttachments] = useState<ChatAttachment[]>([]);
  const [backgroundUploading, setBackgroundUploading] = useState(false);
  const backgroundFileRef = useRef<HTMLInputElement>(null);

  const uploadBackgroundFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setBackgroundUploading(true);
    const uploaded: ChatAttachment[] = [];
    for (const file of Array.from(files)) {
      try {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('parent_folder', '/chat-attachments/');
        const response = await api.upload<{ data: ChatAttachment }>('/files/upload', formData);
        uploaded.push(response.data);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : `No se pudo adjuntar ${file.name}`);
      }
    }
    setBackgroundAttachments((current) => [...current, ...uploaded]);
    setBackgroundUploading(false);
    if (backgroundFileRef.current) backgroundFileRef.current.value = '';
  };

  // Build agent color/name lookup
  const agentLookup = useMemo(() => {
    const map = new Map<string, { color: string; avatar: string; display_name: string }>();
    for (const a of agents) {
      map.set(a.name, {
        color: chatPage ? getAgentColor(a.name, a.color) : a.color ?? 'var(--text-muted)',
        avatar: a.avatar ?? '🤖',
        display_name: a.display_name,
      });
    }
    return map;
  }, [agents, chatPage]);

  const loadConversations = useChatStore((s) => s.loadConversations);
  const loadMessages = useChatStore((s) => s.loadMessages);

  // Load conversations on mount
  useEffect(() => {
    const isMock = import.meta.env.VITE_MOCK_API === 'true';
    if (isMock) {
      if (conversations.length === 0) {
        const mockConvs = getMockConversations();
        setConversations(mockConvs);
        for (const conv of mockConvs) {
          const msgs = getMockMessages(conv.id);
          for (const msg of msgs) {
            addMessage(msg);
          }
        }
      }
    } else {
      void loadConversations();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const preferNativeTitles = Boolean(chatPage);
  const pinnedIds = chatPage?.pinned;
  const archivedIds = chatPage?.archived;
  const placements = chatPage?.placements;
  const collections = chatPage?.collections;
  const involvement = chatPage?.involvement;
  const involvingOnly = involvement?.enabled;
  const involvedIds = involvement?.ids;
  const revoked = useChatWorkspaceStore(useShallow(state =>
    preferNativeTitles ? Object.keys(state.byConversation).filter(id => state.byConversation[id]?.revoked) : []));
  const filtered = useMemo(() => {
    const visible = revoked.length || involvingOnly ? conversations.filter(conversation =>
      !revoked.includes(conversation.id) && (!involvingOnly || involvedIds?.has(conversation.id))) : conversations;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return visible;
    return visible.filter((c) => c.first_message.toLowerCase().includes(q) ||
      preferNativeTitles && nativeTitles.get(c.id)?.toLowerCase().includes(q));
  }, [conversations, involvingOnly, involvedIds, nativeTitles, preferNativeTitles, revoked, searchQuery]);

  // Los hilos delegados son transcripciones hijas, no chats principales.
  // Conservamos los huérfanos (por ejemplo, si el padre ya no está en la
  // página actual) para que un filtro o una paginación no los oculte.
  const childrenByParent = useMemo(() => {
    const visibleIds = new Set(filtered.map((conversation) => conversation.id));
    const next = new Map<string, Conversation[]>();
    for (const conversation of filtered) {
      if (placements?.get(conversation.id)?.topLevel || !conversation.is_delegated ||
          !conversation.parent_conversation_id || !visibleIds.has(conversation.parent_conversation_id)) continue;
      const current = next.get(conversation.parent_conversation_id) ?? [];
      current.push(conversation);
      next.set(conversation.parent_conversation_id, current);
    }
    for (const children of next.values()) children.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return next;
  }, [filtered, placements]);
  const groups = useMemo(() => {
    const childIds = new Set(Array.from(childrenByParent.values()).flatMap((children) => children.map((child) => child.id)));
    const roots = filtered.filter(conversation => !childIds.has(conversation.id) && (preferNativeTitles || !conversation.is_background));
    const archived = roots.filter(conversation => archivedIds?.has(conversation.id));
    const active = roots.filter(conversation => !archivedIds?.has(conversation.id));
    const byId = new Map(active.map(conversation => [conversation.id, conversation]));
    const pinned = (pinnedIds ?? []).flatMap(id => byId.get(id) ?? []);
    const pinnedSet = new Set(pinned.map(conversation => conversation.id));
    const categorized = new Map<string, Conversation[]>();
    const ordinary = [];
    for (const conversation of active) {
      if (pinnedSet.has(conversation.id)) continue;
      const category = placements?.get(conversation.id)?.category;
      if (!category) { ordinary.push(conversation); continue; }
      const members = categorized.get(category) ?? [];
      members.push(conversation);
      categorized.set(category, members);
    }
    const dated = groupByDate(ordinary).map(group => ({ ...group, key: `date:${group.label}`, ariaLabel: group.label }));
    dated.unshift(...[...categorized].map(([label, items]) => ({ label, items, key: `group:${label}`, ariaLabel: `Grupo ${label}` })));
    if (pinned.length) dated.unshift({ label: 'Fijadas', items: pinned, key: 'pinned', ariaLabel: 'Fijadas' });
    if (archived.length) dated.push({ label: 'Archivadas', items: archived, key: 'archived', ariaLabel: 'Archivadas' });
    return dated;
  }, [filtered, childrenByParent, pinnedIds, archivedIds, preferNativeTitles, placements]);
  const visibleCollections = useMemo(() => {
    const byId = new Map(filtered.filter(conversation => !archivedIds?.has(conversation.id)).map(conversation => [conversation.id, conversation]));
    return (collections ?? []).flatMap(collection => {
      const items = collection.conversationIds.flatMap(id => byId.get(id) ?? []);
      return items.length ? [{ ...collection, items }] : [];
    });
  }, [archivedIds, collections, filtered]);
  const backgroundConversations = useMemo(
    () => filtered.filter((conversation) => conversation.is_background).sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
    [filtered],
  );

  if (collapsed) return null;

  return (
    <aside
      aria-label="Conversaciones"
      style={{
        width: onToggleCollapse ? 224 : '100%',
        minWidth: 0,
        flexShrink: 0,
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--surface)',
        borderRight: '1px solid var(--border)',
      }}
    >
      {/* Header with collapse toggle */}
      <div style={{ padding: '8px 12px', display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
          <Search
            size={14}
            style={{
              position: 'absolute',
              left: 8,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--text-muted)',
              pointerEvents: 'none',
            }}
          />
          <Input
            placeholder={chatPage ? 'Buscar conversaciones…' : 'Search conversations...'}
            aria-label={chatPage ? 'Buscar conversaciones' : undefined}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ paddingLeft: 28, height: 28, fontSize: '0.75rem' }}
          />
        </div>
        {onToggleCollapse && (
          <button
            onClick={onToggleCollapse}
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
            aria-expanded={true}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 28,
              height: 28,
              background: 'transparent',
              border: 'none',
              borderRadius: 'var(--radius-sm)',
              cursor: 'pointer',
              color: 'var(--text-dim)',
              flexShrink: 0,
              transition: 'background var(--transition-fast)',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--surface-hover)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
          >
            <PanelLeftClose size={16} />
          </button>
        )}
      </div>

      {headerAccessory}
      {involvement && <div className="flex gap-1 px-2 pb-1" role="group" aria-label="Ámbito de conversaciones">
        <button type="button" className="rounded px-2 py-1 text-xs aria-pressed:bg-muted" aria-pressed={!involvement.enabled}
          onClick={() => involvement.choose(false)}>Todas</button>
        <button type="button" className="rounded px-2 py-1 text-xs aria-pressed:bg-muted" aria-pressed={involvement.enabled}
          onClick={() => involvement.choose(true)}>Me involucra</button>
      </div>}

      {/* Conversation list */}
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
        <div style={{ padding: '0 8px 4px' }}>
          {chatPage && !involvingOnly && searchQuery.trim() && !filtered.length &&
            <p role="status" className="px-1 py-2 text-xs">No hay conversaciones que coincidan.</p>}
          {involvingOnly && (involvedIds === null
            ? <p role="alert" className="px-1 py-2 text-xs">No se pudo comprobar qué conversaciones te involucran.{' '}
                <button type="button" className="underline" onClick={involvement.retry}>Reintentar</button></p>
            : involvedIds === undefined
              ? <p role="status" className="px-1 py-2 text-xs">Cargando conversaciones…</p>
              : !filtered.length && <p role="status" className="px-1 py-2 text-xs">No hay conversaciones que coincidan.</p>)}
          {!chatPage && backgroundConversations.length > 0 && (
            <div style={{ marginBottom: 10 }}>
              <div style={{ padding: '12px 8px 4px', fontSize: '0.6875rem', fontWeight: 600, color: 'var(--text-muted)', letterSpacing: '0.05em' }}>CHATS EN SEGUNDO PLANO</div>
              {backgroundConversations.map((conversation) => {
                const status = backgroundRuns.get(conversation.id) ?? 'completed';
                const Icon = status === 'completed' ? CircleCheck : status === 'failed' || status === 'cancelled' ? CircleX : Clock3;
                const label = status === 'queued' ? 'En cola' : status === 'running' ? 'En curso' : status === 'completed' ? 'Terminado' : status === 'cancelled' ? 'Cancelado' : 'Fallido';
                return (
                  <div
                    key={conversation.id}
                    className="mb-0.5 flex min-w-0 items-center rounded-[var(--radius-md)] hover:bg-[var(--surface-hover)]"
                    style={{ background: conversation.id === activeConversationId ? 'var(--surface-hover)' : undefined }}
                  >
                    <button
                      type="button"
                      data-conversation-id={conversation.id}
                      onClick={() => { selectConversation(conversation.id); void loadMessages(conversation.id); }}
                      className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 p-2 text-left text-[var(--text)]"
                    >
                      <Icon size={14} className="mt-0.5 shrink-0" style={{ color: status === 'completed' ? 'var(--success, #22c55e)' : status === 'failed' ? 'var(--error, #ef4444)' : 'var(--amber)' }} />
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-xs leading-snug [overflow-wrap:anywhere]" title={conversation.first_message}>{conversation.first_message}</span>
                        <span className="mt-1 block truncate text-[0.6875rem] text-[var(--text-muted)]">{conversation.agent} · {label}</span>
                      </span>
                    </button>
                    {(status === 'running' || status === 'queued') && (
                      <button type="button" onClick={() => cancelBackgroundConversation(conversation.id)} className="mr-2 shrink-0 cursor-pointer text-[0.6875rem] text-[var(--text-dim)] hover:text-[var(--text)]">Detener</button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {chatPage && visibleCollections.map(collection => <details key={collection.id} className="px-2 pt-3 text-xs">
            <summary className="cursor-pointer truncate text-muted-foreground" title={collection.label}>{collection.label}</summary>
            <ul aria-label={`Colección ${collection.label}`} className="pb-1 ps-3">
              {collection.items.map(conversation => <li key={conversation.id}>
                <button type="button" data-collection-conversation-id={conversation.id}
                  aria-current={chatPage.selected === conversation.id ? 'page' : undefined}
                  className="w-full truncate rounded px-2 py-1 text-left text-foreground hover:bg-muted focus-visible:outline"
                  onClick={() => chatPage.onSelect(conversation.id)}>
                  {nativeTitles.get(conversation.id) || stripInternalRuntimeContext(conversation.first_message ?? '') || 'Conversación'}
                </button>
              </li>)}
            </ul>
          </details>)}
          {groups.map((group) => (
            <div key={group.key} role="group" aria-label={group.ariaLabel}>
              <div
                style={{
                  fontSize: '0.6875rem',
                  fontWeight: 500,
                  color: 'var(--text-muted)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  padding: '12px 8px 4px',
                }}
              >
                {group.label}
              </div>
              {group.items.flatMap((conversation) => [conversation, ...(childrenByParent.get(conversation.id) ?? [])]).map((conv) => {
                const agentInfo = agentLookup.get(conv.agent);
                const agentColor = agentInfo?.color ?? 'var(--text-muted)';
                const agentName = agentInfo?.display_name ?? (chatPage ? 'Agente' : conv.agent);
                const isActive = conv.id === (chatPage ? chatPage.selected : activeConversationId);
                const attention = chatPage?.archived?.has(conv.id) ? undefined : chatPage?.attention?.[conv.id];
                const appearance = chatPage?.appearance?.get(conv.id);
                const preview = chatPage ? nativeTitles.get(conv.id) || stripInternalRuntimeContext(conv.first_message ?? '') || 'Conversación' : conv.first_message;

                const contextItems: ContextMenuItem[] = [
                  {
                    label: chatPage ? 'Renombrar' : 'Rename',
                    icon: Pencil,
                    onClick: () => {
                      if (chatPage?.onRename && !isLedgerConversation(conv)) { chatPage.onRename(conv.id); return; }
                      setEditingId(conv.id);
                      setEditingTitle(preview);
                      setTimeout(() => editInputRef.current?.focus(), 0);
                    },
                  },
                  {
                    label: 'Details',
                    icon: Info,
                    onClick: () => setDetailsConv(conv),
                  },
                  { label: '', onClick: () => {}, separator: true },
                  {
                    label: 'Delete',
                    icon: Trash2,
                    variant: 'danger',
                    onClick: () => deleteConversation(conv.id),
                  },
                ];

                return (
                  <ContextMenu key={conv.id} trigger={
                    <button
                      data-conversation-id={conv.id}
                      draggable={Boolean(chatPage?.dragSessions && editingId !== conv.id)}
                      onDragStart={event => {
                        if (!chatPage?.dragSessions || editingId === conv.id) { event.preventDefault(); return; }
                        event.dataTransfer.setData(SESSION_DRAG_MIME, conv.id);
                        event.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() => {
                        if (editingId !== conv.id) {
                          if (chatPage) chatPage.onSelect(conv.id);
                          else {
                            selectConversation(conv.id);
                            void loadMessages(conv.id);
                          }
                        }
                      }}
                      style={{
                        display: 'flex',
                        minWidth: 0,
                        alignItems: 'flex-start',
                        gap: 8,
                        padding: '8px',
                        marginBottom: 2,
                        marginLeft: conv.is_delegated ? 12 : 0,
                        width: conv.is_delegated ? 'calc(100% - 12px)' : '100%',
                        background: isActive ? 'var(--surface-hover)' : 'transparent',
                        border: `1px solid ${isActive ? 'var(--border)' : 'transparent'}`,
                        borderLeft: `3px solid ${isActive ? agentColor : 'transparent'}`,
                        cursor: 'pointer',
                        borderRadius: 'var(--radius-md)',
                        transition: 'background var(--transition-fast)',
                        textAlign: 'left',
                        color: 'var(--text)',
                        fontFamily: 'var(--font-sans)',
                      }}
                      onMouseEnter={(e) => {
                        if (!isActive) e.currentTarget.style.background = 'var(--surface-hover)';
                      }}
                      onMouseLeave={(e) => {
                        if (!isActive) e.currentTarget.style.background = 'transparent';
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        {/* Agent avatar + name (G9) */}
                        <div style={{
                          fontSize: '0.625rem',
                          fontWeight: 500,
                          color: agentColor,
                          marginBottom: 2,
                          textTransform: 'uppercase',
                          letterSpacing: '0.03em',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                        }}>
                          {chatPage && agentInfo
                            ? <AgentAvatar avatar={agentInfo.avatar} name={conv.agent} title={agentName} color={agentInfo.color} size={17} />
                            : <span style={{ fontSize: '0.875rem', lineHeight: 1, textTransform: 'none', flexShrink: 0 }}>
                            {agentInfo?.avatar ?? '🤖'}
                          </span>}
                          <span className="min-w-0 truncate" title={agentName}>{agentName}</span>
                          {conv.is_delegated && <span title="Conversación de trabajo delegada" style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--amber)' }}><GitBranch size={11} /></span>}
                        </div>
                        {editingId === conv.id ? (
                          <input
                            ref={editInputRef}
                            value={editingTitle}
                            onChange={(e) => setEditingTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                renameConversation(conv.id, editingTitle.trim() || conv.first_message);
                                setEditingId(null);
                              }
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            onBlur={() => {
                              renameConversation(conv.id, editingTitle.trim() || conv.first_message);
                              setEditingId(null);
                            }}
                            onClick={(e) => e.stopPropagation()}
                            style={{
                              width: '100%',
                              fontSize: '0.8125rem',
                              background: 'var(--surface)',
                              border: '1px solid var(--amber)',
                              borderRadius: 'var(--radius-sm)',
                              padding: '1px 4px',
                              color: 'var(--text)',
                              fontFamily: 'var(--font-sans)',
                              outline: 'none',
                            }}
                          />
                        ) : (
                          <div
                            title={preview}
                            style={{
                              fontSize: '0.8125rem',
                              overflowWrap: 'anywhere',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              display: '-webkit-box',
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: 'vertical',
                              lineHeight: '1.3',
                            }}
                          >
                            {appearance && <><SessionAppearanceMark {...appearance} />{' '}</>}{preview}
                          </div>
                        )}
                        <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', marginTop: 4, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                          <span>{formatRelativeDate(conv.created_at)}</span>
                          {conv.parent_conversation_id && (
                            <span
                              title="Forked from another conversation at a compaction checkpoint"
                              style={{
                                padding: '0 5px',
                                background: 'var(--amber-dim, #5a430022)',
                                color: 'var(--amber)',
                                borderRadius: 3,
                                fontSize: '0.625rem',
                                fontWeight: 600,
                                textTransform: 'uppercase',
                                letterSpacing: '0.04em',
                              }}
                            >
                              fork
                            </span>
                          )}
                        </div>
                      </div>
                      {isCurrentAttention(attention, attentionTime) && <ChatSessionAttentionBadge notice={attention} />}
                      {(() => {
                        const unread = unreadByConv.get(conv.id) ?? 0;
                        if (unread <= 0) return chatPage?.unread?.has(conv.id) ? <span role="img" aria-label="Conversación sin leer"
                          className="mt-1 size-2 shrink-0 self-center rounded-full bg-[var(--amber)]" /> : null;
                        return (
                          <div
                            style={{
                              alignSelf: 'center',
                              minWidth: 18,
                              height: 18,
                              padding: '0 6px',
                              borderRadius: 9,
                              background: 'var(--amber)',
                              color: '#000',
                              fontSize: '0.6875rem',
                              fontWeight: 700,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                            }}
                            aria-label={`${unread} sin leer`}
                          >
                            {unread > 99 ? '99+' : unread}
                          </div>
                        );
                      })()}
                    </button>
                  } items={contextItems} />
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* New chat actions */}
      <div style={{ padding: 8, borderTop: '1px solid var(--border)', display: 'flex', gap: 6 }}>
        <button
          onClick={chatPage?.onNew ?? startNewConversation}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            flex: 1,
            height: 32,
            background: 'transparent',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-md)',
            cursor: 'pointer',
            color: 'var(--text-dim)',
            fontSize: '0.8125rem',
            fontFamily: 'var(--font-sans)',
            transition: 'background var(--transition-fast), border-color var(--transition-fast)',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = 'var(--surface-hover)';
            e.currentTarget.style.borderColor = 'var(--border-hover)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'transparent';
            e.currentTarget.style.borderColor = 'var(--border)';
          }}
        >
          <Plus size={14} />
          {chatPage ? 'Nuevo chat' : 'New chat'}
        </button>
        {!chatPage && <button onClick={() => { setBackgroundAgent(useChatStore.getState().selectedAgent); setBackgroundDialogOpen(true); }} title="Nueva conversación en segundo plano" style={{ width: 36, border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', background: 'transparent', color: 'var(--text-dim)', cursor: 'pointer', display: 'grid', placeItems: 'center' }}>
          <Clock3 size={14} />
        </button>}
      </div>

      <DetailsModal conv={detailsConv} onClose={() => setDetailsConv(null)} />
      <Dialog open={backgroundDialogOpen} onOpenChange={setBackgroundDialogOpen}>
        <DialogContent className="max-w-[560px]">
          <DialogHeader>
            <DialogTitle>Nueva conversación en segundo plano</DialogTitle>
            <DialogDescription>Se abrirá un chat independiente con este encargo. Podrás seguir usando el chat actual; el nuevo aparecerá en «Chats en segundo plano» de la lista izquierda.</DialogDescription>
            <DialogDescription>Se iniciará una conversación independiente sin abandonar el chat actual.</DialogDescription>
          </DialogHeader>
          <div style={{ display: 'grid', gap: 14, marginTop: 12 }}>
            <label style={{ display: 'grid', gap: 6, fontSize: '0.75rem', color: 'var(--text-dim)' }}>Agente
              <select value={backgroundAgent} onChange={(event) => setBackgroundAgent(event.target.value)} style={{ height: 36, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', color: 'var(--text)', padding: '0 10px' }}>
                {agents.map((agent) => <option key={agent.name} value={agent.name}>{agent.display_name}</option>)}
              </select>
            </label>
            <label style={{ display: 'grid', gap: 6, fontSize: '0.75rem', color: 'var(--text-dim)' }}>Modelo
              <input disabled value="Heredar del agente" style={{ height: 36, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', color: 'var(--text-muted)', padding: '0 10px' }} />
            </label>
            <label style={{ display: 'grid', gap: 6, fontSize: '0.75rem', color: 'var(--text-dim)' }}>Encargo
              <textarea value={backgroundPrompt} onChange={(event) => setBackgroundPrompt(event.target.value)} rows={6} placeholder="Prepara un resumen de estos documentos…" style={{ resize: 'vertical', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', color: 'var(--text)', padding: 10 }} />
            </label>
            <div style={{ display: 'grid', gap: 7 }}>
              <input ref={backgroundFileRef} type="file" multiple style={{ display: 'none' }} onChange={(event) => void uploadBackgroundFiles(event.target.files)} accept="image/*,.pdf,.txt,.md,.csv,.json,.yaml,.yml,.xml,.html,.css,.js,.ts,.py,.sh,.sql,.log,.zip,.tar,.gz" />
              <button type="button" disabled={backgroundUploading} onClick={() => backgroundFileRef.current?.click()} style={{ justifySelf: 'start', display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 10px', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', background: 'transparent', color: 'var(--text-dim)', cursor: backgroundUploading ? 'wait' : 'pointer' }}>{backgroundUploading ? <Loader2 size={14} className="animate-spin" /> : <Paperclip size={14} />} Añadir adjuntos</button>
              {backgroundAttachments.length > 0 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{backgroundAttachments.map((attachment) => <span key={attachment.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, maxWidth: 240, padding: '4px 7px', borderRadius: 6, background: 'var(--surface-hover)', color: 'var(--text-dim)', fontSize: '0.7rem' }}><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{attachment.filename}</span><button type="button" aria-label={`Quitar ${attachment.filename}`} onClick={() => setBackgroundAttachments((current) => current.filter((item) => item.id !== attachment.id))} style={{ border: 0, padding: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', display: 'flex' }}><X size={12} /></button></span>)}</div>}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button onClick={() => setBackgroundDialogOpen(false)} style={{ padding: '8px 14px', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', background: 'transparent', color: 'var(--text)', cursor: 'pointer' }}>Cancelar</button>
              <button disabled={!backgroundPrompt.trim() || backgroundUploading} onClick={() => { const result = startBackgroundConversation(backgroundPrompt.trim(), backgroundAgent, backgroundAttachments); if (!result.accepted) { toast.error('No se pudo iniciar la conversación. La entrada se conserva.'); return; } setBackgroundPrompt(''); setBackgroundAttachments([]); setBackgroundDialogOpen(false); toast.success('Conversación iniciada en segundo plano'); }} style={{ padding: '8px 14px', border: 0, borderRadius: 'var(--radius-sm)', background: 'var(--amber)', color: '#111', fontWeight: 600, cursor: backgroundPrompt.trim() && !backgroundUploading ? 'pointer' : 'not-allowed', opacity: backgroundPrompt.trim() && !backgroundUploading ? 1 : 0.5 }}>Iniciar</button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </aside>
  );
}

// ─── Details modal ────────────────────────────────────────────────
// Shown when the user clicks "Details" in a chat card's context menu.
// Exposes the two IDs power users need when correlating a dash
// conversation with backend artifacts:
//   - Conversation ID — the `agent_conversations.conversation_id` UUID
//     (= the row in the database; appears in every Core route).
//   - OpenClaw Session — the deterministic session key
//     `agent:<prefix>--<agentName>:webchat:<convId>`. This is what
//     surfaces in `/tmp/openclaw/*.log` and the agent JSONL transcript.
//     Null when the conv has no webchat row yet.
function DetailsModal({ conv, onClose }: { conv: Conversation | null; onClose: () => void }) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(label);
      window.setTimeout(() => setCopiedKey((k) => (k === label ? null : k)), 1500);
      toast.success(`${label} copied`);
    } catch {
      toast.error('Clipboard unavailable');
    }
  };

  return (
    <Dialog open={!!conv} onOpenChange={(open) => { if (!open) onClose(); }}>
      {/* className passes through cn() in DialogContent; do NOT pass `style`
          here — shadcn's DialogContent inlines its background/border in
          `style={...}` BEFORE spreading props, so any `style` we pass would
          clobber the opaque background and the modal would render see-through. */}
      <DialogContent className="max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Conversation details</DialogTitle>
          <DialogDescription>
            Internal identifiers for this chat. Useful when correlating the
            conversation with Core logs or the OpenClaw transcript.
          </DialogDescription>
        </DialogHeader>

        {conv && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 4 }}>
            <DetailRow
              label="Conversation ID"
              value={conv.id}
              hint="The row id in agent_conversations (DB)."
              copied={copiedKey === 'Conversation ID'}
              onCopy={() => copy('Conversation ID', conv.id)}
            />
            <DetailRow
              label="OpenClaw Session"
              value={conv.session_id ?? null}
              fallback="Not assigned yet — send a message in this conversation first."
              hint="Deterministic session key as it appears in OpenClaw logs and the agent JSONL transcript."
              copied={copiedKey === 'OpenClaw Session'}
              onCopy={conv.session_id ? () => copy('OpenClaw Session', conv.session_id!) : undefined}
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DetailRow({
  label,
  value,
  fallback,
  hint,
  copied,
  onCopy,
}: {
  label: string;
  value: string | null;
  fallback?: string;
  hint?: string;
  copied: boolean;
  onCopy?: () => void;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontSize: '0.6875rem', color: 'var(--text-dim)', fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
        {label}
      </div>
      <div style={{ display: 'flex', alignItems: 'stretch', gap: 8 }}>
        <code
          style={{
            flex: 1,
            padding: '8px 10px',
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-sm)',
            fontFamily: 'var(--font-mono)',
            fontSize: '0.75rem',
            color: value ? 'var(--text)' : 'var(--text-dim)',
            wordBreak: 'break-all',
            lineHeight: 1.5,
          }}
        >
          {value ?? fallback ?? '—'}
        </code>
        {onCopy && (
          <button
            type="button"
            onClick={onCopy}
            aria-label={`Copy ${label}`}
            title={`Copy ${label}`}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '0 10px',
              background: 'transparent',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-sm)',
              color: copied ? 'var(--accent, #d4a017)' : 'var(--text-dim)',
              cursor: 'pointer',
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        )}
      </div>
      {hint && (
        <div style={{ fontSize: '0.6875rem', color: 'var(--text-dim)', lineHeight: 1.4 }}>
          {hint}
        </div>
      )}
    </div>
  );
}
