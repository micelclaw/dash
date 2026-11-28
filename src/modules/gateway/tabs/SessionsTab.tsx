import { Fragment, useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent, type MouseEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Archive, ArrowDownUp, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, Clock, Copy, ExternalLink, Eye, EyeOff, Folder, GitFork, Link2, ListFilter, MoreHorizontal, PenLine, Pin, Plus, RefreshCw, Search, Settings, Users, Circle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AgentAvatar } from '@/components/shared/AgentAvatar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useChatStore } from '@/stores/chat.store';
import './sessions-presentation.css';
import { useI18n } from '@/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { toast } from 'sonner';
import {
  completeArchivedSelection, initialSessionsView, isNestedSession, localSnoozeInputValue, normalizeSessionLabel, observedSession, orderSessions, parseCustomSnooze, sameSession, sessionArchivable, sessionDeletable, sessionEditable, sessionIdentity,
  sessionLabel, sessionSnoozePresets, sessionsListHref, sessionsReturnFor, SESSION_DISPLAY_PAGE_SIZE, SESSION_PAGE_SIZE,
  type SessionRow, type SessionTarget, type SessionsView,
} from '../lib/personal-sessions';
import { groupSessionRows, sessionGroupOwnerId } from '../lib/session-grouping';
import { runNativeSessionAction, SessionPopupBlockedError, type SessionAction } from './native-session-actions';
import { nativeGatewaySessionHref } from './native-gateway-navigation';
import { Field, SessionDetailsPanel, sessionSelectClass } from './SessionDetailsPanel';
import { SessionAppearanceMenu } from './SessionAppearanceMenu';
import { SessionCommunicationMenu } from './SessionCommunicationMenu';
import { useSessionMutations, type SelectedSession } from './use-session-mutations';
import { usePersonalSessions } from './use-personal-sessions';
import { readSessionAgents, readSessionGroups, readSessionMarkdown, readSessionOwners, readSessionPin, readSessionSections } from './personal-session-api';

export function SessionsTab({ identity }: { identity: string }) {
  const { t, locale } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const view = sessionsReturnFor(location.state, identity)?.view ?? initialSessionsView;
  const { status, filter, transcript, offset } = view;
  const [searchOpen, setSearchOpen] = useState(!!transcript);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [agentRoster, setAgentRoster] = useState<Awaited<ReturnType<typeof readSessionAgents>> | 'error'>();
  const [agentRetry, setAgentRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void readSessionAgents(controller.signal).then(rows => {
      if (!controller.signal.aborted) setAgentRoster(rows);
    }, () => { if (!controller.signal.aborted) setAgentRoster('error'); });
    return () => controller.abort();
  }, [identity, agentRetry]);
  const agents = Array.isArray(agentRoster) ? agentRoster : [];
  const selectedAgent = agents.find(agent => agent.id === view.agentId);
  const agentName = (id?: string) => agents.find(agent => agent.id === id)?.label ?? id;
  const avatar = (id: string) => agents.find(agent => agent.id === id)?.avatar || agentName(id)?.charAt(0).toUpperCase();
  const allAgents = !view.agentId;
  const groupedCategory = view.groupBy === 'category';
  const columnCount = 4 + Number(allAgents) + Number(groupedCategory);
  const relativeTime = (timestamp: number) => {
    const minutes = Math.round((timestamp - Date.now()) / 60000);
    const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    if (Math.abs(minutes) < 60) return formatter.format(minutes, 'minute');
    if (Math.abs(minutes) < 1440) return formatter.format(Math.round(minutes / 60), 'hour');
    return formatter.format(Math.round(minutes / 1440), 'day');
  };
  const [filterDraft, setFilterDraft] = useState<string>();
  const nameFilter = filterDraft ?? filter;
  const hasUncommittedFilter = nameFilter !== filter;
  const [opening, setOpening] = useState<string>();
  const pending = useRef<AbortController>(null);
  const pageSize = view.pageSize ?? SESSION_DISPLAY_PAGE_SIZE;
  const inventoryLimit = view.limit ?? SESSION_PAGE_SIZE;
  const [categoryCatalog, setCategoryCatalog] = useState<{ identity: string; names: string[] }>();
  const [selectedRows, setSelectedRows] = useState<SelectedSession[]>([]);
  const categoryDrag = useRef<{ selection: SelectedSession; source: string | null }>(null);
  const [expanded, setExpanded] = useState<string>();
  const [rowMenu, setRowMenu] = useState<string>();
  const [confirmation, setConfirmation] = useState<SelectedSession[]>();
  const [rowEdit, setRowEdit] = useState<{
    field: 'label' | 'category' | 'section'; selected: SelectedSession; original: string; draft: string;
  }>();
  const [snoozeDraft, setSnoozeDraft] = useState('');
  const [snoozeInvalid, setSnoozeInvalid] = useState(false);
  const [snoozeMenuTime, setSnoozeMenuTime] = useState(() => new Date());
  const [customSnooze, setCustomSnooze] = useState<{ time: number; savedAt: number }>();
  const customSnoozeKey = `micelclaw.gateway.sessions.snooze:${identity.split(':')[0]}`;
  const clock = (time: number, weekday = false) => new Intl.DateTimeFormat(locale, {
    ...(weekday ? { weekday: 'short' } : {}), hour: 'numeric', minute: '2-digit',
  }).format(time);
  const rememberedSnooze = customSnooze && Number.isFinite(customSnooze.savedAt) &&
    customSnooze.savedAt <= snoozeMenuTime.getTime() &&
    snoozeMenuTime.getTime() - customSnooze.savedAt < 3_600_000 &&
    Number.isFinite(new Date(customSnooze.time).getTime()) && customSnooze.time > snoozeMenuTime.getTime()
    ? customSnooze.time : undefined;
  const groupRequest = useRef<AbortController>(null);
  const ownerRequest = useRef<AbortController>(null);
  const [ownerCatalog, setOwnerCatalog] = useState<{ result?: Awaited<ReturnType<typeof readSessionOwners>>; failed?: boolean }>({});
  const [groupCatalog, setGroupCatalog] = useState<{ names?: string[]; failed?: boolean }>({});
  const sectionRequest = useRef<AbortController>(null);
  const pinRequest = useRef<AbortController>(null);
  const [pinStatus, setPinStatus] = useState<{ target: SessionTarget; pinned?: boolean; failed?: boolean }>();
  const [sectionCatalog, setSectionCatalog] = useState<{
    items?: Awaited<ReturnType<typeof readSessionSections>>; failed?: boolean;
  }>({});
  const retire = useCallback(() => {
    pending.current?.abort();
    groupRequest.current?.abort();
    ownerRequest.current?.abort();
    sectionRequest.current?.abort();
    pinRequest.current?.abort();
    categoryDrag.current = null;
    setCategoryCatalog(undefined);
    setGroupCatalog({});
    setOwnerCatalog({});
    setSectionCatalog({});
    setPinStatus(undefined);
    setOpening(undefined);
    setSelectedRows([]);
    setExpanded(undefined);
    setRowMenu(undefined);
    setConfirmation(undefined);
    setRowEdit(undefined);
  }, []);
  const { receipt, refresh, counts, countsError, refreshCounts, revision, refreshing, suspended } = usePersonalSessions(identity,
    { ...view, offset: 0 }, { editingFilter: hasUncommittedFilter, showCounts: filtersOpen, onRetire: retire });
  useEffect(() => {
    if (!groupedCategory || suspended) return;
    const controller = new AbortController();
    void readSessionGroups(controller.signal).then(names => {
      if (!controller.signal.aborted) setCategoryCatalog({ identity, names });
    }, () => {
      if (!controller.signal.aborted) setCategoryCatalog(undefined);
    });
    return () => controller.abort();
  }, [identity, groupedCategory, revision, suspended]);
  const mutations = useSessionMutations(identity, refresh);
  const rowEditFailure = rowEdit && mutations.receipts.find(item =>
    sessionIdentity(item.target) === sessionIdentity(rowEdit.selected.target) && item.status !== 'confirmed');
  const rowEditTitle = t(rowEdit?.field === 'section' ? 'gateway.sessions.newSection'
    : rowEdit?.field === 'category' ? 'gateway.sessions.newGroup' : 'gateway.sessionEdit.editLabel');
  useEffect(() => () => {
    groupRequest.current?.abort();
    ownerRequest.current?.abort();
    sectionRequest.current?.abort();
    pinRequest.current?.abort();
  }, [identity]);
  const sort = view.sort ?? 'updated';
  const descending = view.descending ?? true;
  const selectionScope = JSON.stringify([status, transcript, filter, view.agentId, view.labelFilter, view.kindFilter]);
  useEffect(() => {
    categoryDrag.current = null;
    setSelectedRows([]);
    setExpanded(undefined);
    setRowMenu(undefined);
    setRowEdit(undefined);
  }, [identity, selectionScope]);
  useEffect(() => {
    setOpening(undefined);
    return () => pending.current?.abort();
  }, [identity, status, nameFilter, transcript, offset]);

  const change = useCallback((next: Partial<SessionsView>) => {
    void navigate(sessionsListHref, {
      replace: true,
      state: { sessionsReturn: { identity, view: { ...view, filter: nameFilter, offset: 0, selected: undefined, ...next } } },
    });
  }, [navigate, identity, view, nameFilter]);

  useEffect(() => {
    if (!hasUncommittedFilter) return;
    const timer = window.setTimeout(() => change({}), 260);
    return () => window.clearTimeout(timer);
  }, [hasUncommittedFilter, change]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get('transcript') ?? '').trim();
    if (query === transcript && !hasUncommittedFilter) refresh();
    else change({ transcript: query });
  }

  async function open(ref: SessionTarget, action: SessionAction | 'preview' | 'copy-transcript', returnRef = ref) {
    pending.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    const current = () => {
      const auth = useAuthStore.getState();
      return !signal.aborted && auth.logoutState === 'idle'
        && identity === `${auth.user?.id}:${auth.sessionGeneration}`;
    };
    pending.current = controller;
    setOpening(ref.sessionId);
    const follow = async (href: string) => {
      if (!current()) return;
      const state = { sessionsReturn: { identity, view: { ...view, selected: returnRef } } };
      await navigate(sessionsListHref, { replace: true, state });
      if (!current()) return;
      await navigate(href, { state });
    };
    try {
      if (action === 'preview') {
        await follow(nativeGatewaySessionHref({ session_key: ref.key, session_id: ref.sessionId }, true));
        return;
      }
      if (action === 'copy-transcript') {
        const { markdown } = await readSessionMarkdown(ref, locale.startsWith('es') ? 'es' : 'en', signal);
        if (!current()) return;
        if (!markdown) {
          toast.info(t('gateway.sessions.copyTranscriptEmpty'));
          return;
        }
        await navigator.clipboard.writeText(markdown);
        if (current()) toast.success(t('gateway.sessions.copied'));
        return;
      }
      const outcome = await runNativeSessionAction(ref.key, ref.sessionId, action, { signal, isCurrent: current, onNavigate: follow });
      if (outcome === 'copied') toast.success(t('gateway.sessions.copied'));
    } catch (error) {
      if (!current()) return;
      if (error instanceof SessionPopupBlockedError) toast.error(t('gateway.sessions.popupBlocked'));
      else if (action === 'copy-transcript') toast.error(t('gateway.sessions.copyTranscriptFailed'));
      else toast.error(t(action === 'copy' || action === 'copy-preview' || action === 'copy-id'
        ? 'gateway.sessions.copyFailed' : 'gateway.sessions.openError'));
    } finally {
      if (current()) setOpening(undefined);
    }
  }

  const result = receipt && 'result' in receipt ? receipt.result : undefined;
  const list = result?.kind === 'list' ? result.value : undefined;
  const archivedScope = status === 'archived' && list && !hasUncommittedFilter && !refreshing
    ? completeArchivedSelection(list) : [];
  const hits = result?.kind === 'search' ? result.value : undefined;
  const rowsByKey = new Map(hits?.sessions?.map(row => [row.key, row]));

  const orderedRows = orderSessions((list?.sessions ?? []).filter(ref => !view.kindFilter || ref.kind === view.kindFilter), sort, descending);
  const categories = [...new Set([
    ...(groupCatalog.names ?? []), ...orderedRows.flatMap(item => item.category ? [item.category] : []),
  ])];
  function openGroupCatalog(open: boolean) {
    groupRequest.current?.abort();
    setGroupCatalog({});
    if (!open) return;
    const controller = new AbortController();
    groupRequest.current = controller;
    void readSessionGroups(controller.signal).then(names => {
      if (!controller.signal.aborted) setGroupCatalog({ names });
    }, () => {
      if (!controller.signal.aborted) setGroupCatalog({ failed: true });
    });
  }
  function openSectionCatalog(target?: SessionTarget) {
    sectionRequest.current?.abort();
    setSectionCatalog({});
    if (!target) return;
    const controller = new AbortController();
    sectionRequest.current = controller;
    void readSessionSections(target, controller.signal).then(items => {
      if (!controller.signal.aborted) setSectionCatalog({ items });
    }, () => {
      if (!controller.signal.aborted) setSectionCatalog({ failed: true });
    });
  }
  function openOwnerCatalog(target?: SessionTarget) {
    ownerRequest.current?.abort();
    setOwnerCatalog({});
    if (!target) return;
    const controller = new AbortController();
    ownerRequest.current = controller;
    void readSessionOwners(target, controller.signal).then(result => {
      if (!controller.signal.aborted) setOwnerCatalog({ result });
    }, () => {
      if (!controller.signal.aborted) setOwnerCatalog({ failed: true });
    });
  }
  function openPinStatus(target?: SessionTarget) {
    pinRequest.current?.abort();
    setPinStatus(target && { target });
    if (!target) return;
    const controller = new AbortController();
    pinRequest.current = controller;
    void readSessionPin(target, controller.signal).then(({ pinned }) => {
      if (!controller.signal.aborted) setPinStatus({ target, pinned });
    }, () => {
      if (!controller.signal.aborted) setPinStatus({ target, failed: true });
    });
  }
  function changeRowMenu(id?: string, target?: SessionTarget) {
    setRowMenu(id);
    if (id) {
      setSnoozeMenuTime(new Date());
      try {
        const saved = localStorage.getItem(customSnoozeKey);
        if (saved) setCustomSnooze(JSON.parse(saved));
      } catch { /* Browser storage is optional. */ }
    }
    openPinStatus(target);
  }
  const groupModes = ['none', 'category', 'person', 'channel', 'kind', 'agent', 'date'] as const;
  const ownerCount = new Set(orderedRows.map(sessionGroupOwnerId).filter(Boolean)).size;
  const grouped = groupSessionRows(orderedRows, view.groupBy,
    categoryCatalog?.identity === identity ? categoryCatalog.names : []);
  const windowOffset = Math.min(offset, Math.max(0, Math.ceil(orderedRows.length / pageSize) - 1) * pageSize);
  const visibleRows = grouped.flatMap(group => group.rows).slice(windowOffset, windowOffset + pageSize);
  const pageKeys = new Set(visibleRows.map(sessionIdentity));
  const groups = list ? grouped.map(({ id, rows }) => ({
    id,
    name: view.groupBy === 'date' ? t(`gateway.sessions.dateBucket.${id || 'unknown'}`)
      : !view.groupBy || view.groupBy === 'none' ? ''
      : !id ? t('gateway.sessions.group.none')
      : view.groupBy === 'agent' ? agentName(id) ?? id
      : view.groupBy === 'person' ? rows[0]?.owner?.actor.label || rows[0]?.owner?.actor.id || '—' : id,
    count: rows.length,
    rows: rows.filter(item => pageKeys.has(sessionIdentity(item))),
  })).filter(group => group.rows.length > 0 || (groupedCategory && group.count === 0)) : [];
  const selectedIds = new Set(selectedRows.map(entry => sessionIdentity(entry.target)));
  const canArchive = selectedRows.length > 0 && selectedRows.every(row => !row.target.archived);
  const canRestore = selectedRows.length > 0 && selectedRows.every(row => row.target.archived);
  const canDelete = canRestore && selectedRows.every(row => row.target.updatedAt !== undefined);
  const rowsSelectable = visibleRows.filter(sessionArchivable).flatMap(ref => {
    const target = observedSession(ref);
    return target ? [{ target, label: sessionLabel(ref) }] : [];
  });
  const allSelected = rowsSelectable.length > 0 && rowsSelectable.every(row => selectedIds.has(sessionIdentity(row.target)));

  function chooseRows(rows: SelectedSession[], checked: boolean) {
    setSelectedRows(previous => {
      const affected = new Set(rows.map(row => sessionIdentity(row.target)));
      const rest = previous.filter(row => !affected.has(sessionIdentity(row.target)));
      return checked ? [...rest, ...rows].slice(0, 100) : rest;
    });
  }

  async function archive(rows: SelectedSession[], archived: boolean) {
    if (await mutations.archive(rows, archived)) chooseRows(rows, false);
  }

  function allowCategoryDrop(event: DragEvent) {
    if (!groupedCategory || !categoryDrag.current || mutations.busy || refreshing) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }

  function dropOnCategory(event: DragEvent, category: string | null) {
    const drag = categoryDrag.current;
    if (!groupedCategory || !drag || refreshing || mutations.busy) return;
    event.preventDefault();
    categoryDrag.current = null;
    if (drag.source !== category) {
      void mutations.edit(drag.selection.target, { category, expectedCategory: drag.source }, drag.selection.label);
    }
  }

  function row(ref: SessionRow, id: string, snippet?: string, timestamp = ref.updatedAt) {
    const selected = sameSession(view.selected, ref);
    const sessionId = ref.sessionId;
    const target = observedSession(ref);
    const operation = target ? { target, label: sessionLabel(ref) } : undefined;
    const detailOpen = expanded === id;
    const isSelected = selectedIds.has(sessionIdentity(ref));
    const label = sessionLabel(ref);
    const nested = isNestedSession(ref);
    const navigationTarget = sessionId && !nested && !ref.archived && !/^agent:[^:]+:subagent:/iu.test(ref.key) &&
      (ref.sidebarRoot || (!ref.spawnedBy &&
        (!ref.parentSessionKey || ref.parentSessionKey === `agent:${ref.agentId}:main`)))
      ? { key: ref.key, agentId: ref.agentId, sessionId } : undefined;
    const pin = pinStatus && sameSession(pinStatus.target, ref) ? pinStatus : undefined;
    const canOpenMenu = !!sessionId && opening !== sessionId;
    const toggleDetails = () => setExpanded(detailOpen ? undefined : id);
    const openRowLink = (event: MouseEvent<HTMLAnchorElement>) => {
      if (!sessionId || event.defaultPrevented || event.altKey || (event.button !== 0 && event.button !== 1)) return;
      event.preventDefault();
      const action = event.shiftKey ? 'new-window' : event.button === 1 || event.metaKey || event.ctrlKey ? 'new-tab' : 'open';
      void open({ key: ref.key, sessionId }, action);
    };
    const displayName = ref.displayName || ref.derivedTitle || (ref.isMain ? ref.key
      : ref.agentId ? `${agentName(ref.agentId)} (${ref.key.split(':')[2] ?? ref.kind ?? '—'})` : label);
    return <Fragment key={id}>
      <tr data-selected={selected || isSelected || undefined} data-archived={ref.archived || undefined} className="c01-row"
        tabIndex={sessionId ? 0 : undefined}
        onClick={event => {
          if (sessionId && !mutations.busy && event.target instanceof Element &&
            !event.target.closest('a, button, input, label, select, textarea, [role="menuitem"]')) toggleDetails();
        }}
        onContextMenu={event => {
          if (!canOpenMenu || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
          event.preventDefault();
          changeRowMenu(id, navigationTarget);
        }}
        onKeyDown={event => {
          if (event.target !== event.currentTarget) return;
          if (canOpenMenu && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
            event.preventDefault();
            changeRowMenu(id, navigationTarget);
          } else if (sessionId && !mutations.busy && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            toggleDetails();
          }
        }}
        draggable={!!operation && groupedCategory && !hits && !mutations.busy && !refreshing && sessionEditable(ref)}
        onDragStart={event => {
          if (!operation || hits || !groupedCategory || !sessionEditable(ref) || refreshing || mutations.busy) return;
          categoryDrag.current = { selection: operation, source: ref.category ?? null };
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('application/x-micelclaw-session-category', 'move');
        }}
        onDragEnd={() => { categoryDrag.current = null; }}
        onDragOver={allowCategoryDrop} onDrop={event => dropOnCategory(event, normalizeSessionLabel(ref.category ?? ''))}>
        <td className="c01-checkbox">
          {operation && sessionArchivable(ref) && <Checkbox checked={isSelected} disabled={mutations.busy || refreshing}
            onCheckedChange={checked => chooseRows([operation], checked === true)}
            aria-label={t('gateway.sessionEdit.selectRow', { name: label })} />}
        </td>
        <td className="c01-session-name">
          <div className="c01-title-line">
            {ref.unread && <span className="c01-unread" title={t('gateway.sessionEdit.markRead')} />}
            {ref.agentId && !ref.isMain && <span className="c01-avatar" aria-hidden="true">{avatar(ref.agentId)}</span>}
            {sessionId ? <Link to={nativeGatewaySessionHref({ session_key: ref.key, session_id: sessionId }, true)}
              className="c01-title-link" title={ref.key} onClick={openRowLink} onAuxClick={openRowLink}>
              {displayName}</Link> : <span title={ref.key} className="truncate">{displayName}</span>}
            {ref.label && ref.label !== displayName && <span className="c01-row-label" title={ref.label}>{ref.label}</span>}
          </div>
          {snippet && <p className="c01-snippet">{snippet}</p>}
        </td>
        {allAgents && <td className="c01-agent"><div className="c01-title-line">
          {ref.agentId && <span className="c01-avatar" aria-hidden="true">{avatar(ref.agentId)}</span>}
          <span title={ref.agentId}>{agentName(ref.agentId) ?? '—'}</span>
        </div></td>}
        {groupedCategory && <td className="c01-group"><span title={ref.category}>{ref.category ?? '—'}</span></td>}
        <td className="c01-updated">
          {timestamp != null && <time dateTime={new Date(timestamp).toISOString()} title={new Date(timestamp).toLocaleString(locale)}>
            {relativeTime(timestamp)}
          </time>}
          {ref.archived && <Archive size={12} aria-label={t('gateway.sessions.archivedRow')} />}
        </td>
        <td className="c01-row-actions">
          {sessionId && <div>
            <Button size="icon" variant="ghost" aria-label={t('gateway.sessionEdit.details')} title={t('gateway.sessionEdit.details')}
              aria-expanded={detailOpen} disabled={mutations.busy} onClick={toggleDetails}>
              <ChevronDown size={14} className={detailOpen ? 'rotate-180' : ''} />
            </Button>
            <DropdownMenu open={rowMenu === id}
              onOpenChange={open => changeRowMenu(open ? id : undefined, open ? navigationTarget : undefined)}>
              <DropdownMenuTrigger asChild>
                <Button size="icon" variant="ghost" disabled={opening === sessionId} aria-label={t('gateway.sessions.actions')}>
                  <MoreHorizontal size={16} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" onClick={event => event.stopPropagation()}>
                {operation && navigationTarget && <DropdownMenuItem
                  disabled={mutations.busy || pin?.pinned === undefined}
                  onSelect={() => { if (pin?.pinned !== undefined) void mutations.pin(operation, !pin.pinned); }}>
                  <Pin size={14} /> {pin?.failed ? t('gateway.sessions.pinUnavailable')
                    : pin?.pinned === undefined ? t('gateway.sessions.loading')
                    : t(pin.pinned ? 'gateway.sessions.unpinShortcut' : 'gateway.sessions.pinShortcut')}
                </DropdownMenuItem>}
                {operation && sessionEditable(ref) && <>
                  <DropdownMenuItem disabled={mutations.busy} onSelect={() => setRowEdit({
                    field: 'label', selected: operation, original: ref.label ?? '', draft: ref.label ?? '',
                  })}><PenLine size={14} /> {t('gateway.sessionEdit.editLabel')}</DropdownMenuItem>
                  <DropdownMenuItem disabled={mutations.busy} onSelect={() => {
                    void mutations.edit(operation.target, ref.unread ? { unread: false, expectedMarkedUnreadAt: ref.markedUnreadAt ?? null }
                      : { unread: true }, operation.label);
                  }}><Circle size={14} /> {t(ref.unread ? 'gateway.sessionEdit.markRead' : 'gateway.sessionEdit.markUnread')}</DropdownMenuItem>
                </>}
                <DropdownMenuItem onSelect={() => void open({ key: ref.key, sessionId }, 'copy')}>
                  <Link2 size={14} /> {t('gateway.sessions.copy')}
                </DropdownMenuItem>
                {operation && (ref.sharingRole === 'owner' || ref.sharingRole === 'admin') &&
                  <DropdownMenuSub onOpenChange={open => openOwnerCatalog(open
                    ? { key: ref.key, sessionId, agentId: ref.agentId } : undefined)}>
                    <DropdownMenuSubTrigger><Users size={14} /> {t('gateway.sessions.assignOwner')}</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {ownerCatalog.result?.choices.map(choice => <DropdownMenuItem key={choice.type + ':' + choice.id}
                        disabled={mutations.busy || ref.owner?.actor.id === choice.id}
                        onSelect={() => void mutations.assignOwner(operation, { type: choice.type, id: choice.id })}>
                        {choice.label}
                      </DropdownMenuItem>)}
                      {!ownerCatalog.result?.choices.length && <DropdownMenuItem disabled>{
                        ownerCatalog.failed || ownerCatalog.result?.available === false ? t('gateway.sessions.assignOwnerUnavailable')
                          : ownerCatalog.result ? t('gateway.sessions.assignOwnerEmpty') : t('gateway.sessions.loading')
                      }</DropdownMenuItem>}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>}
                {operation && sessionEditable(ref) && <>
                  <DropdownMenuSeparator />
                  {nested && <DropdownMenuItem disabled={mutations.busy} onSelect={() => {
                    void mutations.edit(operation.target, { sidebarRoot: true }, operation.label);
                  }}><ArrowUpRight size={14} /> {t('gateway.sessions.moveToTopLevel')}</DropdownMenuItem>}
                  <DropdownMenuSub onOpenChange={openGroupCatalog}>
                    <DropdownMenuSubTrigger><Folder size={14} /> {t('gateway.sessions.moveGroup')}</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {!groupCatalog.names && <DropdownMenuItem disabled>{
                        groupCatalog.failed ? t('gateway.sessions.groupsUnavailable') : t('gateway.sessions.loading')
                      }</DropdownMenuItem>}
                      {groupCatalog.names && !categories.length && <DropdownMenuItem disabled>{t('gateway.sessions.groupsEmpty')}</DropdownMenuItem>}
                      {ref.category && <DropdownMenuItem disabled={mutations.busy} onSelect={() => {
                        void mutations.edit(operation.target, { category: null, expectedCategory: ref.category ?? null }, operation.label);
                      }}>{t('gateway.sessions.group.none')}</DropdownMenuItem>}
                      {categories.filter(category => category !== ref.category).map(category =>
                        <DropdownMenuItem key={category} disabled={mutations.busy} onSelect={() => {
                          void mutations.edit(operation.target, { category, expectedCategory: ref.category ?? null }, operation.label);
                        }}>{category}</DropdownMenuItem>)}
                      <DropdownMenuItem disabled={mutations.busy} onSelect={() => setRowEdit({
                        field: 'category', selected: operation, original: ref.category ?? '', draft: '',
                      })}><Plus size={14} /> {t('gateway.sessions.newGroup')}</DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                </>}
                {operation && navigationTarget &&
                  <DropdownMenuSub onOpenChange={open => openSectionCatalog(open
                    ? navigationTarget : undefined)}>
                    <DropdownMenuSubTrigger><Folder size={14} /> {t('gateway.sessions.addToSection')}</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {!sectionCatalog.items && <DropdownMenuItem disabled>{
                        sectionCatalog.failed ? t('gateway.sessions.sectionsUnavailable') : t('gateway.sessions.loading')
                      }</DropdownMenuItem>}
                      {sectionCatalog.items?.map(item => <DropdownMenuItem key={item.id}
                        disabled={mutations.busy || item.includesSession} onSelect={() => {
                          void mutations.addSection(operation, { id: item.id });
                        }}>{item.label}</DropdownMenuItem>)}
                      {sectionCatalog.items && <DropdownMenuItem disabled={mutations.busy} onSelect={() => setRowEdit({
                        field: 'section', selected: operation, original: '', draft: '',
                      })}><Plus size={14} /> {t('gateway.sessions.newSection')}</DropdownMenuItem>}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>}
                {operation && sessionEditable(ref) && !ref.archived && !ref.isMain && ref.kind !== 'global' &&
                  ((ref.snoozedUntil ?? 0) > snoozeMenuTime.getTime() ? (
                    <DropdownMenuItem disabled={mutations.busy} onSelect={() => {
                      void mutations.edit(operation.target, { snoozedUntil: null }, operation.label);
                    }}><Clock size={14} /> {t('gateway.sessionEdit.unsnooze')} · {clock(ref.snoozedUntil!, true)}</DropdownMenuItem>
                  ) : (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger><Clock size={14} /> {t('gateway.sessions.snooze')}</DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        {sessionSnoozePresets(snoozeMenuTime).map(({ id, time }) => (
                          <DropdownMenuItem key={id} disabled={mutations.busy} onSelect={() => {
                            void mutations.edit(operation.target, { snoozedUntil: time }, operation.label);
                          }}>{t(`gateway.sessions.snooze.${id}`)} · {clock(time, id === 'nextWeek')}</DropdownMenuItem>
                        ))}
                        {rememberedSnooze && <DropdownMenuItem disabled={mutations.busy} onSelect={() => {
                          void mutations.edit(operation.target, { snoozedUntil: rememberedSnooze }, operation.label);
                        }}>{t('gateway.sessions.snooze.remembered')} · {new Date(rememberedSnooze).toLocaleString(locale)}</DropdownMenuItem>}
                        <DropdownMenuSub onOpenChange={open => {
                          if (open) {
                            setSnoozeDraft(localSnoozeInputValue(new Date(rememberedSnooze ?? Date.now() + 3_600_000)));
                            setSnoozeInvalid(false);
                          }
                        }}>
                          <DropdownMenuSubTrigger>{t('gateway.sessions.snooze.custom')}</DropdownMenuSubTrigger>
                          <DropdownMenuSubContent>
                            <div className="flex flex-col gap-2 px-2 py-1.5">
                              <Field label={t('gateway.sessionEdit.snooze')}>
                                <Input type="datetime-local" value={snoozeDraft} aria-invalid={snoozeInvalid}
                                  onChange={event => {
                                    setSnoozeDraft(event.currentTarget.value);
                                    setSnoozeInvalid(false);
                                  }}
                                  onKeyDown={event => { if (event.key !== 'Escape' && event.key !== 'Tab') event.stopPropagation(); }} />
                              </Field>
                              <span className="text-xs text-muted-foreground">{Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
                              {snoozeInvalid && <span role="alert" className="text-xs text-destructive">{t('gateway.sessions.snooze.future')}</span>}
                            </div>
                            <DropdownMenuItem disabled={mutations.busy} onSelect={event => {
                              const time = parseCustomSnooze(snoozeDraft);
                              if (time === null) {
                                event.preventDefault();
                                setSnoozeInvalid(true);
                                return;
                              }
                              void mutations.edit(operation.target, { snoozedUntil: time }, operation.label).then(receipt => {
                                const auth = useAuthStore.getState();
                                if (receipt?.status !== 'confirmed' || auth.logoutState !== 'idle' ||
                                    identity !== `${auth.user?.id}:${auth.sessionGeneration}`) return;
                                const saved = { time, savedAt: Date.now() };
                                setCustomSnooze(saved);
                                try { localStorage.setItem(customSnoozeKey, JSON.stringify(saved)); }
                                catch { /* The current page still retains the confirmed choice. */ }
                              });
                            }}>{t('gateway.sessions.snooze')}</DropdownMenuItem>
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  ))}
                {operation && sessionArchivable(ref) && <DropdownMenuItem disabled={mutations.busy}
                  onSelect={() => void archive([operation], !ref.archived)}><Archive size={14} /> {t(ref.archived ? 'gateway.sessionEdit.restore' : 'gateway.sessionEdit.archive')}</DropdownMenuItem>}
                <DropdownMenuSeparator />
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger><Settings size={14} /> {t('gateway.models.advanced')}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {operation && sessionEditable(ref) && <SessionAppearanceMenu icon={ref.icon} color={ref.color}
                      busy={mutations.busy} onChange={patch => void mutations.edit(operation.target, patch, operation.label)} />}
                    {(list?.forkAvailable || hits?.forkAvailable) && operation && sessionEditable(ref) &&
                      <DropdownMenuItem disabled={mutations.busy || ref.modelSelectionLocked === true} onSelect={() => {
                        void mutations.fork(operation).then(receipt => {
                          if (receipt?.status === 'confirmed' && receipt.branch) {
                            void open(receipt.branch, 'open', operation.target);
                          }
                        });
                      }}><GitFork size={14} /> {t('gateway.sessions.fork')}</DropdownMenuItem>}
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger><Copy size={14} /> {t('gateway.sessions.copyDetails')}</DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        <DropdownMenuItem onSelect={() => void open({ key: ref.key, sessionId }, 'copy-preview')}>
                          {t('gateway.sessions.copyPreview')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => void open({ key: ref.key, agentId: ref.agentId, sessionId }, 'copy-transcript')}>
                          {t('gateway.sessions.copyTranscript')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => void open({ key: ref.key, sessionId }, 'copy-id')}>
                          {t('gateway.sessions.copyId')}
                        </DropdownMenuItem>
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger><ExternalLink size={14} /> {t('gateway.sessions.openIn')}</DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        <DropdownMenuItem onSelect={() => void open({ key: ref.key, sessionId }, 'preview')}>{t('gateway.sessions.preview')}</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => void open({ key: ref.key, sessionId }, 'new-tab')}>{t('gateway.sessions.newTab')}</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => void open({ key: ref.key, sessionId }, 'new-window')}>{t('gateway.sessions.newWindow')}</DropdownMenuItem>
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    {operation && (ref.sharingRole === 'owner' || ref.sharingRole === 'admin') &&
                      <SessionCommunicationMenu target={operation.target} revision={revision} busy={mutations.busy}
                        edit={patch => { void mutations.edit(operation.target, patch, operation.label); }} />}
                    {(list?.involvementAvailable || hits?.involvementAvailable) && operation && ref.hiddenFromInvolvingMe !== undefined &&
                      <DropdownMenuItem disabled={mutations.busy}
                        onSelect={() => void mutations.setInvolvement(operation, !ref.hiddenFromInvolvingMe)}>
                        {ref.hiddenFromInvolvingMe ? <Eye size={14} /> : <EyeOff size={14} />}
                        {t(ref.hiddenFromInvolvingMe ? 'gateway.sessions.involvement.show' : 'gateway.sessions.involvement.hide')}
                      </DropdownMenuItem>}
                    {operation && sessionDeletable(ref) && <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem disabled={mutations.busy} onSelect={() => setConfirmation([operation])}>
                        {t('gateway.sessionEdit.deleteArchived')}
                      </DropdownMenuItem>
                    </>}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>}
        </td>
      </tr>
      {detailOpen && sessionId && <tr className="c01-expanded"><td colSpan={columnCount}>
        <SessionDetailsPanel target={{ key: ref.key, agentId: ref.agentId, sessionId }} revision={revision} busy={mutations.busy}
          readOnly={ref.sharingRole === 'viewer'}
          edit={mutations.edit}
          editWebSearch={(policy, blocked, rowLabel) => { void mutations.setWebSearchPolicy(policy, blocked, rowLabel); }}
          editSkill={(target, skill, blocked, rowLabel) => { void mutations.setSkillPolicy(target, skill, blocked, rowLabel); }}
          editMcp={(target, change, rowLabel) => { void mutations.setMcpPolicy(target, change, rowLabel); }}
          inheritSandbox={(target, revision, rowLabel) => { void mutations.inheritSandbox(target, revision, rowLabel); }}
          archive={(observed, archived) => { void archive([{ target: observed, label }], archived); }} />
      </td></tr>}
    </Fragment>;
  }

  return <ScrollArea className="h-full">
    <section data-scope="react-sessions" className="c01-page">
      <header className="c01-heading">
        <div>
          <h1>{t('gateway.sessions.title')}</h1>
          <p>{t('gateway.sessions.description')} <a href="https://docs.openclaw.ai/concepts/session" target="_blank" rel="noreferrer">{t('gateway.sessions.learn')}</a></p>
        </div>
        <div className="c01-scope">
          {agentRoster === 'error' ? <Button variant="outline" size="sm"
            onClick={() => { setAgentRoster(undefined); setAgentRetry(attempt => attempt + 1); }}>
            {t('gateway.sessions.agentsRetry')}
          </Button> : <Select disabled={!agentRoster} value={selectedAgent?.id ?? (view.agentId ? '' : 'all')}
            onValueChange={id => change({ agentId: id === 'all' ? undefined : id })}>
            <SelectTrigger aria-label={t('gateway.sessionEdit.agent')} className="h-9 bg-[var(--card)]">
              <SelectValue placeholder={t(agentRoster ? 'gateway.sessions.agentUnavailable' : 'gateway.sessions.loading')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all"><span className="flex items-center gap-2">
                <Users size={16} aria-hidden="true" /> {t('gateway.sessions.allAgents')}
              </span></SelectItem>
              {agents.map(agent => <SelectItem key={agent.id} value={agent.id} textValue={agent.label}>
                <span className="flex items-center gap-2">
                  <span aria-hidden="true"><AgentAvatar avatar={agent.avatar} name={agent.label} /></span>
                  <span>{agent.label}</span>
                </span>
              </SelectItem>)}
            </SelectContent>
          </Select>}
        </div>
      </header>
      <nav aria-label={t('gateway.sessions.title')} className="c01-hub">
        <span aria-current="page">{t('gateway.sessions.title')}</span>
        <button type="button" disabled title={t('gateway.sessions.worktreesPending')}>{t('gateway.sessions.worktrees')}</button>
      </nav>
      <div className="c01-toolbar">
        <h2>{t('gateway.sessions.title')}</h2>
        <div className="c01-tools">
          <Button size="icon" variant="ghost" title={t('gateway.sessions.searchTranscripts')} aria-label={t('gateway.sessions.searchTranscripts')}
            aria-expanded={searchOpen} onClick={() => {
              setSearchOpen(!searchOpen);
              if (searchOpen && transcript) change({ transcript: '' });
            }}><Search size={16} /></Button>
          <Button size="icon" variant="ghost" disabled={refreshing} title={t('gateway.common.refresh')}
            aria-label={t('gateway.common.refresh')} onClick={refresh}><RefreshCw size={16} /></Button>
          <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
            <PopoverTrigger asChild>
              <Button size="icon" variant="ghost" aria-label={t('gateway.sessions.filters')} title={t('gateway.sessions.filters')}
                data-filtered={Boolean(filter || status !== 'active' || view.activeMinutes || view.limit ||
                  view.includeGlobal === false || view.includeUnknown === true || view.groupBy && view.groupBy !== 'none')}>
                <ListFilter size={16} />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" aria-label={t('gateway.sessions.filters')} className="c01-filters">
              <Input id="session-name-filter" aria-label={t('gateway.sessions.byName')} placeholder={t('gateway.sessions.byName')}
                value={nameFilter} maxLength={200} type="search" onChange={event => setFilterDraft(event.currentTarget.value)} />
              <div className="c01-segment" role="group" aria-label={t('gateway.sessions.status')}>
                {(['active', 'archived', 'all'] as const).map(value =>
                  <button key={value} type="button" aria-pressed={status === value} onClick={() => change({ status: value })}>
                    {t(`gateway.sessions.${value}`)}{counts && ` · ${counts[value]}`}
                  </button>)}
              </div>
              {countsError && <div className="flex flex-wrap items-center gap-2 text-xs">
                <span role="status">{t('gateway.sessions.countsUnavailable')}</span>
                <Button type="button" variant="outline" size="sm" onClick={refreshCounts}>
                  {t('gateway.sessions.retryCounts')}
                </Button>
              </div>}
              <div className="c01-filter-fields">
                <Field label={t('gateway.sessions.activityMinutes')}>
                  <Input type="number" min={1} max={1000000} disabled={status !== 'active'} value={view.activeMinutes ?? ''}
                    onChange={event => {
                      const value = event.currentTarget.valueAsNumber;
                      if (Number.isSafeInteger(value) && value > 0 && value <= 1000000) change({ activeMinutes: value });
                      else if (!event.currentTarget.value) change({ activeMinutes: undefined });
                    }} />
                </Field>
                <Field label={t('gateway.sessions.limit')}>
                  <Input type="number" min={1} max={100} defaultValue={inventoryLimit} key={inventoryLimit}
                    onBlur={event => { const value = event.currentTarget.valueAsNumber;
                      if (Number.isInteger(value) && value >= 1 && value <= 100) change({ limit: value });
                      else event.currentTarget.value = String(inventoryLimit);
                    }} />
                </Field>
              </div>
              <div className="c01-source-filters">
                <label><Checkbox checked={view.includeGlobal !== false} onCheckedChange={checked => change({ includeGlobal: checked === true })} /> {t('gateway.sessions.global')}</label>
                <label><Checkbox checked={view.includeUnknown === true} onCheckedChange={checked => change({ includeUnknown: checked === true })} /> {t('gateway.sessions.unknown')}</label>
              </div>
              <Field label={t('gateway.sessions.groupBy')}>
                <select className={sessionSelectClass} value={view.groupBy ?? 'none'}
                  onChange={event => change({ groupBy: event.currentTarget.value as SessionsView['groupBy'] })}>
                  {groupModes.filter(group => group !== 'person' || ownerCount > 1 || view.groupBy === 'person').map(group =>
                    <option value={group} key={group}>{t(`gateway.sessions.group.${group}`)}</option>)}
                </select>
              </Field>
              {status === 'archived' &&
                <Button size="sm" variant="destructive" disabled={!archivedScope.length || mutations.busy}
                  title={!archivedScope.length ? t('gateway.sessions.deleteCompleteScopeRequired') : undefined}
                  onClick={() => { setFiltersOpen(false); setConfirmation(archivedScope); }}>
                  {t('gateway.sessions.deleteArchivedScope')}
                </Button>}
            </PopoverContent>
          </Popover>
          <Button size="icon" title={t('gateway.sessions.newSession')} aria-label={t('gateway.sessions.newSession')}
            onClick={() => {
              const chat = useChatStore.getState();
              if (selectedAgent) chat.selectAgent(selectedAgent.name);
              chat.startNewConversation();
              void navigate('/chat');
            }}><Plus size={18} /></Button>
        </div>
      </div>
      {(searchOpen || transcript) && <form onSubmit={search} key={transcript} className="c01-transcript">
        <Input name="transcript" type="search" defaultValue={transcript} maxLength={4096}
          aria-label={t('gateway.sessions.transcriptText')} placeholder={t('gateway.sessions.searchTranscripts')} />
        <Button size="sm" type="submit" variant="outline">{t('gateway.sessions.search')}</Button>
        <Button size="sm" type="button" variant="ghost" onClick={() => { setSearchOpen(false); change({ transcript: '' }); }}>
          {t('gateway.sessions.clearTranscript')}
        </Button>
      </form>}

      {selectedRows.length > 0 && <div className="c01-bulk">
        <span className="text-sm">{t('gateway.sessionEdit.selectedCount', { count: selectedRows.length })}</span>
        <Button variant="ghost" size="sm" onClick={() => setSelectedRows([])}>{t('gateway.sessionEdit.clearSelection')}</Button>
        <Button size="sm" variant="outline" disabled={!canArchive || mutations.busy} onClick={() => void archive(selectedRows, true)}>{t('gateway.sessionEdit.archive')}</Button>
        <Button size="sm" variant="outline" disabled={!canRestore || mutations.busy} onClick={() => void archive(selectedRows, false)}>{t('gateway.sessionEdit.restore')}</Button>
        <Button size="sm" variant="destructive" disabled={!canDelete || mutations.busy}
          onClick={() => setConfirmation(selectedRows.map(row => ({ ...row, target: { ...row.target } })))}>{t('gateway.sessionEdit.deleteArchived')}</Button>
      </div>}
      {mutations.busy && <p role="status">{t('gateway.sessionEdit.working')}</p>}
      {refreshing && <p role="status">{t('gateway.sessions.loading')}</p>}
      {mutations.receipts.length > 0 && <section aria-label={t('gateway.sessionEdit.receipts')} className="space-y-1 rounded-md border border-[var(--border)] p-3 text-sm">
        <h2 className="font-medium">{t('gateway.sessionEdit.receipts')}</h2>
        <ul>
          {mutations.receipts.map(item => <li key={sessionIdentity(item.target)} data-operation-status={item.status}>
            {item.label} · {t(`gateway.sessionEdit.${item.status}`)}
            {item.worktreePreserved && ` · ${t('gateway.sessionEdit.workspacePreserved')}`}
          </li>)}
        </ul>
        {mutations.receipts.some(item => item.status === 'confirmed') && (refreshing || !receipt || 'error' in receipt) &&
          <p role="status">{t('gateway.sessionEdit.confirmedRefreshPending')}</p>}
      </section>}
      <Dialog open={!!confirmation} onOpenChange={open => { if (!open) setConfirmation(undefined); }}>
        <DialogContent className="max-h-[90dvh] w-[calc(100%-24px)] overflow-auto">
          <DialogTitle>{t('gateway.sessionEdit.deleteTitle', { count: confirmation?.length ?? 0 })}</DialogTitle>
          <DialogDescription>{t('gateway.sessionEdit.deleteDescription')}</DialogDescription>
          <ul className="my-3 max-h-52 overflow-auto text-sm">
            {confirmation?.map(item => <li className="break-words py-1" key={sessionIdentity(item.target)}>
              {item.label} <span className="text-xs text-muted-foreground">{item.target.key} · {item.target.sessionId}</span>
            </li>)}
          </ul>
          <div className="flex flex-wrap justify-end gap-2">
            <Button autoFocus variant="outline" onClick={() => setConfirmation(undefined)}>{t('gateway.sessionEdit.cancel')}</Button>
            <Button variant="destructive" disabled={mutations.busy || !confirmation?.length} onClick={() => {
              if (!confirmation) return;
              const captured = confirmation;
              setConfirmation(undefined);
              void mutations.remove(captured).then(outcomes => { if (outcomes) chooseRows(captured, false); });
            }}>{t('gateway.sessionEdit.confirmDelete')}</Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!rowEdit} onOpenChange={open => { if (!open) setRowEdit(undefined); }}>
        <DialogContent>
          <DialogTitle>{rowEditTitle}</DialogTitle>
          <DialogDescription>{rowEdit?.selected.label}</DialogDescription>
          {rowEdit && <form className="space-y-4" onSubmit={event => {
            event.preventDefault();
            const value = normalizeSessionLabel(rowEdit.draft);
            if (rowEditFailure || mutations.busy || (rowEdit.field !== 'label' && !value)) return;
            if (value === normalizeSessionLabel(rowEdit.original)) { setRowEdit(undefined); return; }
            const request = rowEdit;
            // The native patch registers a new category as part of assigning
            // this exact session. The shared catalog is not replaced.
            const effect = request.field === 'section'
              ? mutations.addSection(request.selected, { label: request.draft.trim() })
              : mutations.edit(request.selected.target, request.field === 'category'
                ? { category: value, expectedCategory: normalizeSessionLabel(request.original) }
                : { label: value }, request.selected.label);
            void effect.then(receipt => {
              if (receipt?.status === 'confirmed') setRowEdit(current => current === request ? undefined : current);
            });
          }}>
            <Field label={t(rowEdit.field === 'section' ? 'gateway.sessions.sectionName'
              : rowEdit.field === 'category' ? 'gateway.sessionEdit.category' : 'gateway.sessionEdit.label')}>
              <Input autoFocus maxLength={rowEdit.field === 'section' ? 80 : 512} disabled={mutations.busy} value={rowEdit.draft}
                onChange={event => setRowEdit({ ...rowEdit, draft: event.currentTarget.value })} />
            </Field>
            {rowEditFailure && <p role="alert">{t(`gateway.sessionEdit.${rowEditFailure.status}`)}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setRowEdit(undefined)}>{t('gateway.sessionEdit.cancel')}</Button>
              <Button type="submit" disabled={mutations.busy || !!rowEditFailure || (rowEdit.field !== 'label' && !rowEdit.draft.trim())}>
                {t(rowEdit.field === 'section' ? 'gateway.sessions.newSectionConfirm'
                  : rowEdit.field === 'category' ? 'gateway.sessions.newGroupConfirm' : 'gateway.sessionEdit.save')}
              </Button>
            </div>
          </form>}
        </DialogContent>
      </Dialog>

      {!receipt ? <p role="status" className="text-sm text-muted-foreground">{t(suspended ? 'gateway.sessions.checkingAccess' : 'gateway.sessions.loading')}</p>
        : 'error' in receipt ? <p role="alert" className="text-sm text-[var(--error)]">{t('gateway.sessions.loadFailed')}</p>
        : <>
          {hits && <p role="status" className="text-sm text-muted-foreground">
            {hits.indexing ? t('gateway.sessions.indexing')
              : t(hits.results.length === 1 ? 'gateway.sessions.matchOne' : 'gateway.sessions.matchMany', { count: hits.results.length })}
          </p>}
          {hits?.archivedTranscriptsExcluded ? <p className="text-xs text-muted-foreground">
            {t(hits.archivedTranscriptsExcluded === 1 ? 'gateway.sessions.archivedExcludedOne' : 'gateway.sessions.archivedExcludedMany', { count: hits.archivedTranscriptsExcluded })}
          </p> : null}
          {hits?.truncated && <p className="text-xs text-muted-foreground">{t('gateway.sessions.truncated')}</p>}
          <div className="c01-table-box">
            <table aria-label={t('gateway.sessions.results')} className="c01-table">
              <thead><tr>
                <th scope="col" className="c01-checkbox">
                  {rowsSelectable.length > 0 && <Checkbox checked={allSelected ? true : rowsSelectable.some(row => selectedIds.has(sessionIdentity(row.target))) ? 'indeterminate' : false}
                    disabled={mutations.busy} onCheckedChange={checked => chooseRows(rowsSelectable, checked === true)}
                    aria-label={t('gateway.sessionEdit.selectPage')} />}
                </th>
                <th scope="col" className="c01-name-header" aria-sort={sort === 'key' ? (descending ? 'descending' : 'ascending') : undefined}>
                  <button type="button" onClick={() => change({ sort: 'key', descending: sort !== 'key' || !descending, offset })}>
                    {t('gateway.sessions.sessionColumn')} <ArrowDownUp size={12} />
                  </button>
                </th>
                {allAgents && <th scope="col" className="c01-agent">{t('gateway.sessionEdit.agent')}</th>}
                {groupedCategory && <th scope="col" className="c01-group">{t('gateway.sessions.group.category')}</th>}
                <th scope="col" className="c01-updated" aria-sort={sort === 'updated' ? (descending ? 'descending' : 'ascending') : undefined}>
                  <button type="button" onClick={() => change({ sort: 'updated', descending: sort !== 'updated' || !descending, offset })}>
                    {t('gateway.sessions.updatedColumn')} <ArrowDownUp size={12} />
                  </button>
                </th>
                <th scope="col" className="c01-row-actions"><span className="sr-only">{t('gateway.sessions.actions')}</span></th>
              </tr></thead>
              <tbody>
              {groups.map(group => <Fragment key={group.id}>
                {group.name && <tr className="c01-group-heading"
                  data-category-drop={groupedCategory ? group.id : undefined}
                  onDragOver={allowCategoryDrop}
                  onDrop={event => dropOnCategory(event, group.id || null)}>
                  <th colSpan={columnCount} scope="rowgroup">{group.name} · {group.count}</th></tr>}
                {group.rows.map(item => row(item, sessionIdentity(item)))}
              </Fragment>)}
              {hits?.results.map(hit => {
                const rosterRow = rowsByKey.get(hit.sessionKey);
                const match = rosterRow?.sessionId === hit.sessionId ? rosterRow : { key: hit.sessionKey, sessionId: hit.sessionId };
                return row(match, JSON.stringify([hit.sessionKey, hit.sessionId, hit.messageId]), hit.snippet, hit.timestamp);
              })}
              {!visibleRows.length && !hits?.results.length && !hits?.indexing && <tr><td className="c01-empty" colSpan={columnCount}>
                {t(hits ? 'gateway.sessions.emptySearch' : 'gateway.sessions.emptyView')}
              </td></tr>}
              </tbody>
            </table>
          </div>
          {list && orderedRows.length > 0 && <nav aria-label={t('gateway.sessions.pagination')} className="c01-pagination">
            <span>{t('gateway.sessions.pageRange', { start: visibleRows.length ? windowOffset + 1 : 0, end: windowOffset + visibleRows.length,
              total: orderedRows.length })}</span>
            <div>
              <select aria-label={t('gateway.sessionEdit.pageSize')} value={pageSize}
                onChange={event => change({ pageSize: Number(event.currentTarget.value) })}>
                {[...new Set([10, 25, 50, 100, pageSize])].sort((a,b) => a-b).map(size =>
                  <option key={size} value={size}>{t('gateway.sessions.perPage', { size })}</option>)}
              </select>
              <Button variant="outline" size="sm" disabled={windowOffset === 0}
                onClick={() => change({ offset: Math.max(0, windowOffset - pageSize) })}>
                <ChevronLeft size={14} /> {t('gateway.sessions.previous')}
              </Button>
              <Button variant="outline" size="sm" disabled={windowOffset + pageSize >= orderedRows.length}
                onClick={() => change({ offset: windowOffset + pageSize })}>{t('gateway.sessions.next')} <ChevronRight size={14} /></Button>
            </div>
          </nav>}
        </>}
    </section>
  </ScrollArea>;
}
