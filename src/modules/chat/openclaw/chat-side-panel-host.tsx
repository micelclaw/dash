/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-pane-embedded-panels.ts and chat-sidebar-region-header.tsx.
 */
import { lazy, Suspense, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Bot, FileText, GitCompare, Globe, LayoutDashboard, Layers, Link2, Maximize2, MessageCircle, Minimize2, MonitorCog, MoreHorizontal, PanelRight, Plus, Terminal, X } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useAuthStore } from '@/stores/auth.store';
import type { ChatArtifactReference, ChatFileEntry, ChatFilePreview } from '@/services/openclaw-chat-files.service';
import { ChatFilesPanel, type ReviewFileAction, type WorkspaceCloseRequest, type WorkspaceHeaderActions } from './chat-files-panel';
import { ChatCompanionView, ChatProcessesView, ChatReviewView, ChatSubagentsView } from './chat-sidebar-session-views';
import type { TerminalHeaderActions } from './chat-terminal-panel';
import { PanelTabStrip, type HostedPanelHeader } from './panel-tab-strip';
import { submitNativeTurn } from './chat-outbox-owner';
import type { ChatSendScope } from './chat-send-contract';
import { useChatWorkContext } from './use-chat-work-context';
import { ChatComposerContext } from './chat-composer-context';
import { ChatToolOutputView, type ChatToolOutput } from './chat-tool-output-view';
import { ChatLinkReader, readSessionLinkReaders, type ReaderHeaderActions } from './chat-link-reader';
import type { LegacyPanelSelection } from './chat-side-panel-legacy-migration';
import { resetCompanion, useCompanionReset } from './chat-companion-drafts';

const ChatDashboardPanel = lazy(async () => ({
  default: (await import('./chat-dashboard-panel')).ChatDashboardPanel,
}));
const ChatBrowserPanel = lazy(() => import('./chat-browser-panel'));
const ChatTerminalView = lazy(async () => ({ default: (await import('./chat-terminal-panel')).ChatTerminalView }));

const panelDefinitions = {
  companion: { label: 'Chat lateral', icon: MessageCircle },
  workspace: { label: 'Archivos', icon: FileText },
  browser: { label: 'Navegador', icon: Globe },
  detail: { label: 'Revisar', icon: GitCompare },
  context: { label: 'Contexto', icon: Layers },
  'link-reader': { label: 'Lector de enlaces', icon: Link2 },
  dashboard: { label: 'Panel', icon: LayoutDashboard },
  subagents: { label: 'Subagentes', icon: Bot },
  processes: { label: 'Procesos', icon: MonitorCog },
  terminal: { label: 'Terminal', icon: Terminal },
} as const;
export type SessionPanelSlot = keyof typeof panelDefinitions;
type Slot = SessionPanelSlot;
const workspaceTabPrefix = 'hosted:workspace:';
const readerTabPrefix = 'hosted:link-reader:';
const terminalTabPrefix = 'hosted:terminal:';
const tabSlot = (tabId: string) => tabId.startsWith(workspaceTabPrefix) ? 'workspace'
  : tabId.startsWith(readerTabPrefix) ? 'link-reader' : tabId.startsWith(terminalTabPrefix) ? 'terminal' : tabId;
// e31bbf0 · chat-pane-panel-shortcuts and keyboard-shortcut-contract.
const panelShortcuts = {
  workspace: { key: 'B', alt: false },
  companion: { key: 'S', alt: false },
  detail: { key: 'E', alt: true },
  dashboard: { key: 'G', alt: true },
} as const;
const isApple = () => /Mac|iPhone|iPad|iPod/u.test(navigator.platform);
export function matchChatPanelShortcut(event: KeyboardEvent): Slot | undefined {
  const mod = isApple() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!mod || !event.shiftKey || event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) return;
  return (Object.keys(panelShortcuts) as (keyof typeof panelShortcuts)[]).find(slot => {
    const { key, alt } = panelShortcuts[slot];
    return event.altKey === alt && (event.code === `Key${key}` || event.key.toUpperCase() === key);
  });
}
type ViewMode = 'split' | 'expanded' | 'promoted';
type SideState = { slots: Slot[]; active: Slot | null };
export type SessionPanelIntent = { slot: Slot; file?: ChatFileEntry; fileLine?: number; artifact?: ChatArtifactReference; resourceId?: string;
  workspaceCatalog?: true; toggle?: boolean; companionLaunchId?: string; linkReaderUrl?: string; toolOutput?: ChatToolOutput;
  processInstanceId?: string | null };
const quickSlots: Slot[] = ['companion', 'workspace', 'browser'];
const exploreSlots: Slot[] = ['detail', 'link-reader', 'dashboard', 'subagents', 'processes', 'terminal'];
const mobileExploreSlots: Slot[] = ['detail', 'link-reader', 'subagents', 'processes', 'dashboard', 'terminal'];
const valid = (value: unknown): value is Slot => typeof value === 'string' && Object.hasOwn(panelDefinitions, value);
const initial: SideState = { slots: [], active: null };
function readLayout(scope: string): SideState | undefined {
  try {
    const raw = sessionStorage.getItem(scope);
    if (!raw) return;
    const saved = JSON.parse(raw) as Partial<SideState>;
    if (!Array.isArray(saved?.slots)) return;
    const restored = [...new Set(saved.slots.filter(valid))];
    return { slots: restored, active: valid(saved.active) && restored.includes(saved.active) ? saved.active : restored[0] ?? null };
  } catch { /* unreadable storage leaves the session defaults available */ }
}

function saveLayout(key: string, state: SideState) {
  try { sessionStorage.setItem(key, JSON.stringify({ version: 1, ...state })); } catch { /* layout remains usable */ }
}

type Props = {
  scope: ChatSendScope;
  instance?: string;
  epoch: number;
  presented: boolean;
  narrow: boolean;
  assistantName?: string;
  close: () => void;
  onTabClose?: (slot: Slot, wasActive: boolean) => boolean | void;
  onBackToProcessDetails?: (instanceId: string, lastPanel: boolean) => void;
  viewMode: ViewMode;
  conversationInSide?: boolean;
  changeViewMode: (mode: ViewMode) => void;
  dock: 'left' | 'right' | 'bottom';
  changeDock: (dock: 'left' | 'right' | 'bottom') => void;
  readOnly?: boolean;
  legacySelection?: LegacyPanelSelection;
  onAttach?: (file: ChatFilePreview, signal: AbortSignal) => Promise<void>;
  request?: Readonly<SessionPanelIntent & { sequence: number }>;
  contextRevision?: string | null;
  boardDefault?: 'split' | 'expanded' | null;
  canSaveBoardDefault?: boolean;
  startAtBoard?: boolean;
};

export function ChatSidePanelHost(props: Props) {
  const { scope, instance } = props;
  const storageKey = `micelclaw.chat.side-layout:${JSON.stringify([scope.principal, scope.sessionKey, scope.sessionId])}${instance ? `:${instance}` : ''}`;
  return <PanelsForScope key={storageKey} storageKey={storageKey} {...props} />;
}

function PanelsForScope({ storageKey, scope, instance, presented, narrow, assistantName, epoch, close, onTabClose, onBackToProcessDetails, readOnly, onAttach, request, contextRevision, boardDefault, canSaveBoardDefault, startAtBoard, viewMode, conversationInSide,
  changeViewMode, dock, changeDock, legacySelection }:
  Props & { storageKey: string }) {
  const id = useId();
  const [saved, setSaved] = useState(() => readLayout(storageKey));
  // A saved frame geometry does not replace the session's default tab.
  const state = useMemo<SideState>(() => saved ?? (legacySelection ? {
    slots: [...legacySelection.slots, 'workspace'], active: legacySelection.active ?? 'workspace',
  } : startAtBoard ? { slots: ['dashboard'], active: 'dashboard' } : initial), [legacySelection, saved, startAtBoard]);
  const [output, setOutput] = useState<{ sequence: number; content: ChatToolOutput }>();
  const [reviewFile, setReviewFile] = useState<{ file: ChatFileEntry; action: ReviewFileAction; before: Props['request'] }>();
  const focusedReviewFile = useRef<typeof reviewFile>(undefined);
  const openedRequest = useRef<Props['request']>(undefined);
  const getWorkContext = useChatWorkContext();
  const role = useAuthStore(value => value.user?.role);
  const terminalOffered = role === 'admin' || role === 'owner';
  const [epochView, setEpochView] = useState(0);
  const [newTab, setNewTab] = useState(false);
  const [readerHeader, setReaderHeader] = useState<HostedPanelHeader>();
  const readerHeaderActions = useRef<ReaderHeaderActions>(null);
  const [terminalHeader, setTerminalHeader] = useState<HostedPanelHeader>();
  const terminalHeaderActions = useRef<TerminalHeaderActions>(null);
  const [filesHeader, setFilesHeader] = useState<HostedPanelHeader>();
  const filesHeaderActions = useRef<WorkspaceHeaderActions>(null);
  const hostedFiles = filesHeader?.tabs.length ? filesHeader : undefined;
  const companion = useCompanionReset(scope);
  const presentation = useRef<symbol | undefined>(undefined);
  const closingTabs = useRef<AbortController>(undefined);
  const [workspaceClose, setWorkspaceClose] = useState<WorkspaceCloseRequest>();
  useLayoutEffect(() => {
    presentation.current = presented ? Symbol('side-panel') : undefined;
    return () => { presentation.current = undefined; closingTabs.current?.abort(); };
  }, [epoch, narrow, presented, readOnly]);
  useLayoutEffect(() => {
    if (workspaceClose && state.active !== 'workspace') closingTabs.current?.abort();
  }, [state.active, workspaceClose]);
  const { conversationId, sessionId } = scope;
  const addTrigger = useRef<HTMLButtonElement>(null);
  const launcherHeading = useRef<HTMLDivElement>(null);
  const launcher = !state.active || newTab;
  const processRequest = request?.slot === 'processes' ? request : undefined;
  const processInstanceId = processRequest?.processInstanceId;
  const readerActive = !launcher && state.active === 'link-reader';
  const [readerOffer, setReaderOffer] = useState<{ epoch: number; available: boolean }>();
  useEffect(() => {
    if (!presented || !launcher) return;
    const read = new AbortController();
    void readSessionLinkReaders({ conversationId, sessionId }, read.signal).then(readers => {
      if (!read.signal.aborted) setReaderOffer({ epoch, available: readers.length > 0 });
    }).catch(() => {
      if (!read.signal.aborted) setReaderOffer({ epoch, available: false });
    });
    return () => read.abort();
  }, [conversationId, epoch, launcher, presented, sessionId]);
  const temporarilyLaunch = () => {
    if (!launcher) setNewTab(true);
    const trigger = document.activeElement;
    requestAnimationFrame(() => {
      if (document.activeElement === trigger || document.activeElement === document.body) {
        launcherHeading.current?.focus({ preventScroll: true });
      }
    });
  };
  const exitLauncher = () => {
    if (!state.active) { close(); return; }
    setNewTab(false);
    requestAnimationFrame(() => addTrigger.current?.focus({ preventScroll: true }));
  };
  const select = (next: SideState) => {
    if (state.active !== next.active) setEpochView(previous => previous + 1);
    setSaved(next);
    saveLayout(storageKey, next);
  };
  useEffect(() => {
    if (saved || !legacySelection) return;
    const frame = requestAnimationFrame(() => {
      const restored = readLayout(storageKey);
      if (!restored) saveLayout(storageKey, state);
      setSaved(previous => previous ?? restored ?? state);
    });
    return () => cancelAnimationFrame(frame);
  }, [legacySelection, saved, state, storageKey]);
  const openPanel = (slot: Slot, focus = false) => {
    const trigger = document.activeElement;
    setNewTab(false);
    select({ slots: state.slots.includes(slot) ? state.slots : [...state.slots, slot], active: slot });
    if (focus) requestAnimationFrame(() => {
      const tab = document.getElementById(`${id}-tab-${slot}`);
      if (tab?.getAttribute('aria-selected') !== 'true' || tab.closest('[hidden], [inert]')) return;
      const activeElement = document.activeElement;
      if (activeElement && activeElement !== document.body && activeElement !== trigger && activeElement !== tab) return;
      const editor = slot === 'companion' && document.getElementById(`${id}-pane-companion`)?.querySelector('textarea:not(:disabled)');
      (editor instanceof HTMLElement ? editor : tab).focus({ preventScroll: true });
    });
  };
  const launcherId = `${id}-new`;
  const launcherPanel = `${launcherId}-panel`;
  const closeWorkspaceFiles = (action: AbortController) => {
    openPanel('workspace');
    return new Promise<(() => boolean) | null>(resolve => {
      action.signal.addEventListener('abort', () => resolve(null), { once: true });
      setWorkspaceClose({ signal: action.signal, complete: resolve });
    });
  };
  const releaseCloseAction = (action: AbortController) => {
    if (closingTabs.current !== action) return;
    closingTabs.current = undefined;
    setWorkspaceClose(undefined);
  };
  const closePanelTab = async (slot: string, restoreFocus = true, emptyWorkspace = false) => {
    if (closingTabs.current) return false;
    if (slot === launcherId) { exitLauncher(); return true; }
    if (!valid(slot)) return false;
    const view = presentation.current;
    const before = readLayout(storageKey) ?? state;
    if (!view || !before.slots.includes(slot)) return false;
    const action = slot === 'workspace' && !emptyWorkspace ? new AbortController() : undefined;
    if (action) closingTabs.current = action;
    try {
      if (action) {
        const filesStillEmpty = await closeWorkspaceFiles(action);
        if (!filesStillEmpty?.() || presentation.current !== view) return false;
      }
      if (slot === 'companion' && !narrow && (readOnly || !await resetCompanion(scope) || presentation.current !== view)) return false;
      const current = readLayout(storageKey) ?? state;
      const index = current.slots.indexOf(slot);
      if (index < 0) return false;
      if (slot === 'detail') setOutput(undefined);
      if (slot === 'workspace') setReviewFile(undefined);
      const remaining = current.slots.filter(value => value !== slot);
      const previousActive = action && before.active && remaining.includes(before.active) ? before.active : undefined;
      const active = current.active === slot ? previousActive ?? remaining[index] ?? remaining[index - 1] ?? null : current.active;
      select({ slots: remaining, active });
      const restored = onTabClose?.(slot, (action ? before : current).active === slot);
      if (narrow && !remaining.length && !newTab) close();
      if (!narrow && restoreFocus && !remaining.length && !restored) requestAnimationFrame(() => launcherHeading.current?.focus({ preventScroll: true }));
      return true;
    } finally {
      if (action) releaseCloseAction(action);
    }
  };
  async function closeHostedWorkspaceTab(file: string) {
    const view = presentation.current;
    if (!view || closingTabs.current || !filesHeaderActions.current) return false;
    if (state.active !== 'workspace' && filesHeaderActions.current.needsPresentation(file)) {
      openPanel('workspace');
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    if (presentation.current !== view || !await filesHeaderActions.current?.close(file)) return false;
    if (presentation.current === view && filesHeaderActions.current?.empty()) {
      return closePanelTab('workspace', true, true);
    }
    return true;
  }
  const closeWorkspaceShortcut = useEffectEvent(async () => {
    if (!await closePanelTab('workspace')) return;
    requestAnimationFrame(() => {
      const active = readLayout(storageKey)?.active;
      if (active) document.getElementById(`${id}-tab-${active}`)?.focus({ preventScroll: true });
    });
  });
  useEffect(() => {
    if (!request || !presented || openedRequest.current === request) return;
    const { slot } = request;
    const frame = requestAnimationFrame(async () => {
      openedRequest.current = request;
      setNewTab(false);
      const previous = readLayout(storageKey) ?? state;
      const togglesOff = request.toggle && previous.active === slot && !newTab;
      if (togglesOff && slot === 'workspace') {
        await closeWorkspaceShortcut();
        return;
      }
      const view = presentation.current;
      if (togglesOff && slot === 'companion' && !narrow &&
          (readOnly || !await resetCompanion(scope) || !view || presentation.current !== view)) return;
      const current = readLayout(storageKey) ?? previous;
      if (togglesOff && !current.slots.includes(slot)) return;
      const remaining = togglesOff ? current.slots.filter(value => value !== slot) : undefined;
      if (slot === 'detail') setOutput(!togglesOff && request.toolOutput ? { sequence: request.sequence, content: request.toolOutput } : undefined);
      const next = remaining ? { slots: remaining, active: current.active === slot ? remaining.at(-1) ?? null : current.active }
        : { slots: current.slots.includes(slot) ? current.slots : [...current.slots, slot], active: slot };
      setSaved(next);
      setEpochView(previous => previous + 1);
      saveLayout(storageKey, next);
      if (remaining) {
        const restored = onTabClose?.(slot, current.active === slot);
        if (!remaining.length && narrow) close();
        else if (!restored) requestAnimationFrame(() => {
          (next.active ? document.getElementById(`${id}-tab-${next.active}`) : launcherHeading.current)?.focus({ preventScroll: true });
        });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [close, id, narrow, newTab, onTabClose, presented, readOnly, request, scope, state, storageKey]);
  useEffect(() => {
    if (presented && request && !request.file && !request.artifact && !request.workspaceCatalog && !request.companionLaunchId && !request.processInstanceId &&
        openedRequest.current === request && state.active === request.slot) {
      document.getElementById(`${id}-tab-${request.slot}`)?.focus();
    }
  }, [epochView, id, presented, request, state.active]);
  useLayoutEffect(() => {
    if (presented && reviewFile && reviewFile.before === request && state.active === 'workspace' && focusedReviewFile.current !== reviewFile) {
      focusedReviewFile.current = reviewFile;
      document.getElementById(`${id}-tab-workspace`)?.focus();
    }
  }, [id, presented, request, reviewFile, state.active]);

  const closeAllTabs = async () => {
    const view = presentation.current;
    if (!view || closingTabs.current) return;
    const action = new AbortController();
    closingTabs.current = action;
    let closing = state.slots;
    try {
      let filesStillEmpty: (() => boolean) | null = null;
      if (closing.includes('workspace')) {
        filesStillEmpty = await closeWorkspaceFiles(action);
        if (!filesStillEmpty) return;
      }
      if (action.signal.aborted || presentation.current !== view) return;
      if (closing.includes('companion') && !narrow && (readOnly || !await resetCompanion(scope))) return;
      if (action.signal.aborted || presentation.current !== view) return;
      const current = readLayout(storageKey) ?? state;
      if (closing.includes('workspace') && !filesStillEmpty?.()) {
        closing = closing.filter(slot => slot !== 'workspace');
      }
      const remaining = current.slots.filter(slot => !closing.includes(slot));
      let restored = false;
      for (const slot of closing) {
        const restoredBySlot = onTabClose?.(slot, current.active === slot);
        restored ||= Boolean(restoredBySlot);
      }
      if (closing.includes('detail')) setOutput(undefined);
      if (closing.includes('workspace')) setReviewFile(undefined);
      setNewTab(false);
      select({ slots: remaining, active: current.active && remaining.includes(current.active) ? current.active : remaining[0] ?? null });
      if (!remaining.length && !restored) requestAnimationFrame(() => launcherHeading.current?.focus({ preventScroll: true }));
    } finally {
      releaseCloseAction(action);
    }
  };
  const tabs = state.slots.flatMap(slot => {
    if (slot === 'workspace' && hostedFiles) {
      return hostedFiles.tabs.map(tab => ({ ...tab, id: workspaceTabPrefix + tab.id }));
    }
    if (slot === 'link-reader' && readerHeader?.tabs.length) {
      return readerHeader.tabs.map(tab => ({ ...tab, id: readerTabPrefix + tab.id }));
    }
    if (slot === 'terminal' && terminalHeader?.tabs.length) {
      return terminalHeader.tabs.map(tab => ({ ...tab, id: terminalTabPrefix + tab.id }));
    }
    const { label: slotLabel, icon: Icon } = panelDefinitions[slot];
    const label = slot === 'detail' && output ? 'Salida de herramienta' : slotLabel;
    return [{ id: slot as string, domId: `${id}-tab-${slot}`, contentId: `${id}-pane-${slot}`, label, closeLabel: `Cerrar ${label}`,
      closeDisabled: slot === 'companion' && !narrow && Boolean(readOnly || companion.disabled),
      icon: <Icon size={14} aria-hidden="true" /> }];
  });
  const activeTab = state.active === 'workspace' && hostedFiles?.activeId != null ? workspaceTabPrefix + hostedFiles.activeId
    : state.active === 'link-reader' && readerHeader?.activeId != null ? readerTabPrefix + readerHeader.activeId
      : state.active === 'terminal' && terminalHeader?.activeId != null ? terminalTabPrefix + terminalHeader.activeId : state.active;
  return <div className="chat-side-panel-host" data-narrow={narrow || undefined} onKeyDown={event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !launcher) return;
    event.preventDefault();
    exitLauncher();
  }}>
    <header className="rail-header side-panel__header" hidden={narrow && !state.slots.length}>
      <div className="side-panel__header-tabs">
      <div className="side-panel__session-tabs">
      <PanelTabStrip label="Paneles de sesión" activeId={newTab ? launcherId : launcher ? null : activeTab}
        onSelect={slot => {
          if (slot.startsWith(workspaceTabPrefix)) {
            if (state.active !== 'workspace' || launcher) openPanel('workspace');
            filesHeaderActions.current?.select(slot.slice(workspaceTabPrefix.length));
          } else if (slot.startsWith(readerTabPrefix)) {
            if (state.active !== 'link-reader' || launcher) openPanel('link-reader');
            readerHeaderActions.current?.select(slot.slice(readerTabPrefix.length));
          } else if (slot.startsWith(terminalTabPrefix)) {
            if (state.active !== 'terminal' || launcher) openPanel('terminal');
            terminalHeaderActions.current?.select(slot.slice(terminalTabPrefix.length));
          } else if (valid(slot)) openPanel(slot);
          else if (slot === launcherId) temporarilyLaunch();
        }}
        onClose={slot => slot.startsWith(workspaceTabPrefix) ? closeHostedWorkspaceTab(slot.slice(workspaceTabPrefix.length))
          : slot.startsWith(readerTabPrefix) ? readerHeaderActions.current?.close(slot.slice(readerTabPrefix.length)) ?? false
            : slot.startsWith(terminalTabPrefix) ? terminalHeaderActions.current?.close(slot.slice(terminalTabPrefix.length)) ?? false
              : closePanelTab(slot)}
        canReorder={(source, target) => source.startsWith(workspaceTabPrefix)
          ? target.startsWith(workspaceTabPrefix) && target !== workspaceTabPrefix
          : valid(source) && valid(tabSlot(target)) && source !== tabSlot(target)}
        onReorder={(source, target, side) => {
          if (source.startsWith(workspaceTabPrefix)) {
            filesHeaderActions.current?.reorder(source.slice(workspaceTabPrefix.length), target.slice(workspaceTabPrefix.length), side);
            return;
          }
          target = tabSlot(target);
          if (source === target) return;
          if (!valid(source) || !valid(target)) return;
          const ordered = state.slots.filter(slot => slot !== source);
          const anchor = ordered.indexOf(target);
          if (anchor < 0) return;
          ordered.splice(anchor + (side === 'after' ? 1 : 0), 0, source);
          select({ ...state, slots: ordered });
        }}
        tabs={newTab ? [...tabs, { id: launcherId, domId: launcherId, contentId: launcherPanel,
          label: 'Nueva pestaña', closeLabel: 'Cerrar nueva pestaña', icon: <Plus size={14} aria-hidden="true" /> }] : tabs} />
      </div>
      {readerActive && <button type="button" className="btn btn--ghost btn--icon side-panel__frame-action"
        title="Nuevo enlace" aria-label="Nuevo enlace" disabled={!readerHeader || readerHeader.newDisabled}
        onClick={() => readerHeaderActions.current?.add()}><Link2 size={16} aria-hidden="true" /></button>}
      {state.slots.length > 0 && (!narrow || !launcher) && <button ref={addTrigger} type="button"
        className="btn btn--ghost btn--icon side-panel__frame-action" title="Añadir panel" aria-label="Añadir panel" onClick={temporarilyLaunch}>
          <Plus size={16} aria-hidden="true" />
      </button>}
      </div>
      {!narrow && <DropdownMenu>
        <DropdownMenuTrigger asChild><button type="button" className="btn btn--ghost btn--icon side-panel__frame-action"
          title="Posición del panel" aria-label="Posición del panel"><MoreHorizontal size={16} aria-hidden="true" /></button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {(['left', 'right', 'bottom'] as const).map(position => <DropdownMenuItem key={position} role="menuitemradio"
            aria-checked={dock === position} onSelect={() => changeDock(position)}>
            <PanelRight size={14} aria-hidden="true" />{position === 'left' ? 'Izquierda' : position === 'right' ? 'Derecha' : 'Abajo'}
          </DropdownMenuItem>)}
          {viewMode !== 'expanded' && (state.active === 'dashboard' || viewMode === 'promoted') && <DropdownMenuItem
            onSelect={() => changeViewMode(viewMode === 'promoted' ? 'split' : 'promoted')}>
            <ArrowLeftRight size={15} aria-hidden="true" />
            {viewMode === 'promoted' ? 'Devolver la conversación al centro' : 'Mover el panel al centro'}
          </DropdownMenuItem>}
          {state.slots.length > 0 && <>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={Boolean(workspaceClose) || state.slots.includes('companion') && Boolean(readOnly || companion.disabled)}
              onSelect={() => void closeAllTabs()}>
              <X size={14} aria-hidden="true" />
              {conversationInSide ? 'Cerrar las demás pestañas' : 'Cerrar todas las pestañas'}
            </DropdownMenuItem>
          </>}
        </DropdownMenuContent>
      </DropdownMenu>}
      {!narrow && <button type="button" className="btn btn--ghost btn--icon side-panel__frame-action"
        aria-label={viewMode === 'expanded' ? 'Restaurar división' : 'Ampliar panel'}
        aria-pressed={viewMode === 'expanded'} onClick={() => changeViewMode(viewMode === 'expanded' ? 'split' : 'expanded')}>
        {viewMode === 'expanded' ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}</button>}
      {!narrow && <button type="button" className="btn btn--ghost btn--icon side-panel__frame-action"
        aria-label="Cerrar panel lateral" onClick={close}>
        {dock === 'bottom' ? <X size={15} aria-hidden="true" /> : <PanelRight size={15} aria-hidden="true" />}
      </button>}
    </header>
    <div className="chat-side-panel-host__body">
      {state.slots.map(slot => {
        const active = presented && !launcher && slot === state.active;
        const key = `${epoch}:${epochView}`;
        const hostsTabs = slot === 'workspace' && hostedFiles || slot === 'link-reader' && readerHeader?.tabs.length ||
          slot === 'terminal' && terminalHeader?.tabs.length;
        return <div key={slot} className="chat-side-panel-host__page" id={`${id}-pane-${slot}`} role={hostsTabs ? undefined : 'tabpanel'}
          aria-labelledby={hostsTabs ? undefined : `${id}-tab-${slot}`} hidden={!active} inert={!active}>
          {slot === 'workspace' && <ChatFilesPanel principal={scope.principal} scope={scope} instance={instance} presented={active}
            headerActions={filesHeaderActions} onHeaderChange={setFilesHeader}
            presentationEpoch={epoch + epochView} narrow={narrow} onAttach={onAttach} closeRequest={workspaceClose}
            requestedFile={reviewFile && reviewFile.before === request ? reviewFile.file : request?.slot === 'workspace' ? request.file : undefined}
            requestedAction={reviewFile?.before === request ? reviewFile?.action : undefined}
            requestedLine={reviewFile && reviewFile.before === request ? undefined : request?.slot === 'workspace' ? request.fileLine : undefined}
            requestedArtifact={reviewFile && reviewFile.before === request ? undefined : request?.slot === 'workspace' ? request.artifact : undefined}
            requestedCatalog={request?.slot === 'workspace' && request.workspaceCatalog ? request.sequence : undefined} />}
          {slot === 'context' && <ChatComposerContext scope={scope} historyRevision={contextRevision} presented={active} surface="panel" />}
          {slot === 'subagents' && <ChatSubagentsView accessEpoch={key} scope={scope} instance={instance} presented={active} narrow={narrow} readOnly={readOnly} />}
          {slot === 'companion' && <ChatCompanionView accessEpoch={key} scope={scope} presented={active} readOnly={readOnly}
            narrow={narrow} assistantName={assistantName} launchId={request?.slot === 'companion' ? request.companionLaunchId : undefined} />}
          {slot === 'processes' && <ChatProcessesView accessEpoch={key} scope={scope} presented={active} readOnly={readOnly}
            request={processRequest && processInstanceId !== undefined
              ? { sequence: processRequest.sequence, instanceId: processInstanceId } : undefined}
            onBackToDetails={processInstanceId && onBackToProcessDetails ? () => {
              if (!narrow) void closePanelTab('processes', false);
              onBackToProcessDetails(processInstanceId, state.slots.length === 1);
            } : undefined} />}
          {slot === 'terminal' && <Suspense fallback={<p role="status">Cargando Terminal…</p>}>
            <ChatTerminalView accessEpoch={epoch} presentationEpoch={epochView} scope={scope} presented={active} readOnly={readOnly} fallbackTabId={`${id}-tab-terminal`}
              headerActions={terminalHeaderActions} onHeaderChange={setTerminalHeader} onClose={() => closePanelTab('terminal')} />
          </Suspense>}
          {slot === 'detail' && (output ? active && <ChatToolOutputView key={output.sequence} content={output.content} scope={readOnly ? undefined : scope} /> : <ChatReviewView narrow={narrow} accessEpoch={key} scope={scope} presented={active} readOnly={readOnly} openFile={(file, action) => {
            if (!active) return;
            setReviewFile({ file, action, before: request });
            openPanel('workspace');
          }} />)}
          {slot === 'link-reader' && <ChatLinkReader accessEpoch={key} scope={scope} presented={active}
            headerActions={readerHeaderActions} onHeaderChange={setReaderHeader} onClose={() => closePanelTab('link-reader')} onDismiss={close}
            intent={request?.slot === 'link-reader' && request.linkReaderUrl ? { url: request.linkReaderUrl, sequence: request.sequence } : undefined} />}
          {active && slot === 'dashboard' && <Suspense fallback={<p role="status">Cargando panel…</p>}>
            <ChatDashboardPanel scope={scope} readOnly={readOnly} presented={active}
              boardDefault={boardDefault} canSaveBoardDefault={canSaveBoardDefault}
              promoted={viewMode === 'promoted'} expanded={viewMode === 'expanded'}
              onSwap={!narrow && viewMode !== 'expanded' ? () => changeViewMode(viewMode === 'promoted' ? 'split' : 'promoted') : undefined}
              onExpand={!narrow ? () => changeViewMode(viewMode === 'expanded' ? 'split' : 'expanded') : undefined}
              request={request?.slot === 'dashboard' && request.resourceId ? { resourceId: request.resourceId, sequence: request.sequence } : undefined}
              sendWidgetPrompt={text => !readOnly && Boolean(submitNativeTurn(scope, text, getWorkContext))} />
          </Suspense>}
          {slot === 'browser' && <Suspense fallback={<p role="status">Cargando navegador…</p>}>
            <ChatBrowserPanel conversationId={scope.conversationId} presented={active} readOnly={readOnly} narrow={narrow} />
          </Suspense>}
        </div>;
      })}
      {presented && launcher && <div className="side-panel-launcher" data-mobile={narrow || undefined} id={launcherPanel}
        role={newTab ? 'tabpanel' : undefined} aria-labelledby={newTab ? launcherId : undefined}>
        <div className="side-panel-launcher__content" ref={launcherHeading} tabIndex={-1}>
          <h3 className="side-panel-launcher__heading">Acceso rápido</h3>
          <div className="side-panel-launcher__quick">{quickSlots.map(slot => <LauncherOption key={slot} slot={slot} quick open={openPanel} narrow={narrow} />)}</div>
          <h3 className="side-panel-launcher__heading">Explorar paneles</h3>
          <div className="side-panel-launcher__explore">{(narrow ? mobileExploreSlots : exploreSlots)
            .filter(slot => slot !== 'terminal' || terminalOffered)
            .filter(slot => slot !== 'link-reader' || state.slots.includes(slot) || readerOffer?.epoch === epoch && readerOffer.available)
            .map(slot => <LauncherOption key={slot} slot={slot} open={(option, focus) => {
              if (option === 'detail') setOutput(undefined);
              openPanel(option, focus);
            }} narrow={narrow} />)}</div>
        </div>
      </div>}
    </div>
  </div>;
}

function LauncherOption({ slot, quick, open, narrow }: { slot: Slot; quick?: boolean; open: (slot: Slot, focus: boolean) => void; narrow: boolean }) {
  const { label, icon: Icon } = panelDefinitions[slot];
  const combo = !narrow && panelShortcuts[slot as keyof typeof panelShortcuts];
  const shortcut = combo && `${isApple() ? 'Meta' : 'Control'}+${combo.alt ? 'Alt+' : ''}Shift+${combo.key}`;
  return <button type="button" aria-label={label} aria-keyshortcuts={shortcut || undefined}
    className={quick ? 'side-panel-launcher__card' : 'side-panel-launcher__item'} onClick={() => open(slot, true)}>
    <Icon size={16} className="side-panel-type-option__icon" aria-hidden="true" />
    <span className="side-panel-type-option__label">{label}</span>
    {shortcut && <kbd aria-hidden="true">{shortcut.replace('Control', 'Ctrl').replace('Meta', '⌘').replaceAll('+', ' + ')}</kbd>}
  </button>;
}
