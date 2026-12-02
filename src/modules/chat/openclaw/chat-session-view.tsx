/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-pane.tsx, chat-pane-layout-view.tsx, chat-view.tsx.
 */
import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { ChevronLeft, Maximize2, Minimize2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAuthStore } from '@/stores/auth.store';
import { useChatStore } from '@/stores/chat.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useChatBoardPresence } from '@/hooks/use-canvas-events';
import { chatDraftKey, readAvailableChatDraft, writeChatDraft } from '@/lib/chat-composer-draft';
import { ChatPane } from './chat-pane';
import { ChatPaneComposer } from './chat-pane-composer';
import { ChatPaneHeader } from './chat-pane-header';
import { PaneLayout } from './chat-pane-layout-view';
import { ChatMobilePanelGrabber } from './chat-mobile-panel-grabber';
import { ChatPaneTranscript } from './chat-pane-transcript';
import { ChatReaderLinks } from './chat-link-reader-link';
import { ChatView } from './chat-view';
import { useChatTranscriptSearch } from './chat-transcript-search';
import { ChatDetails, ChatDetailsContents, detailsMobileTitles, type ChatDetailsMobilePage } from './chat-details';
import { ChatVersionsMenu, useChatSessionVersions } from './chat-session-versions';
import { ChatProgressControls, ChatProgressPill, useChatSessionProgress } from './chat-session-progress';
import { ChatSidePanelHost, matchChatPanelShortcut, type SessionPanelIntent, type SessionPanelSlot } from './chat-side-panel-host';
import { projectLegacyResultTabs } from './chat-side-panel-legacy-migration';
import { attachNativeWorkspaceFile } from './chat-composer-attachments';
import { ChatHeaderSessionMenu } from './chat-header-session-menu';
import { useChatSessionArchive } from './chat-session-archive';
import { observeChatArchiveState, observeChatReadMarker } from './chat-history-registry';
import { useChatSessionUnread } from './chat-session-unread';
import { useChatHiddenReads } from './use-chat-hidden-reads';
import { ChatSessionNotices } from './chat-session-attention';
import type { ChatSessionAppearance, ChatSessionDisplay } from './chat-session-appearance';
import type { ChatSessionPlacement } from './chat-session-organization';
import { SessionAppearanceMark } from '@/modules/gateway/tabs/SessionAppearanceMenu';
import type { NativeSessionAttention } from '@/services/openclaw-react-chat.service';
import { webchatConversationId } from '@/services/native-shell-contract';
import type { ChatArtifactReference, ChatFileEntry } from '@/services/openclaw-chat-files.service';
import { ConversationCollaboration } from '../ConversationCollaboration';
import { companionDraftKey, retireCompanionLaunch, useCompanionDrafts, useCompanionReset } from './chat-companion-drafts';

const MCPAppApprovalList = lazy(async () => ({
  default: (await import('../mcp-apps/MCPAppApprovalList')).MCPAppApprovalList,
}));

function CompanionResetNotice({ scope }: { scope: Parameters<typeof useCompanionReset>[0] }) {
  const { state } = useCompanionReset(scope);
  if (state === 'requesting') return <p role="status" className="px-3">Vaciando el chat lateral…</p>;
  if (state === 'rejected') return <p role="alert" className="px-3">Se rechazó el vaciado del chat lateral. El borrador se conserva.</p>;
  if (state === 'unconfirmed') return <p role="alert" className="px-3">No se confirmó el vaciado. Consulta el chat lateral antes de repetirlo.</p>;
  return null;
}

type Props = {
  conversationId: string;
  instance?: string;
  title: string;
  presented: boolean;
  narrow: boolean;
  readOnly?: boolean;
  approvalOwner?: boolean;
  composer: Omit<ComponentProps<typeof ChatPaneComposer>, 'scope' | 'readOnly' | 'editorRef' | 'mobile'>;
  headerActions?: ReactNode;
  details?: ReactNode;
  side?: { header: ReactNode; body: ReactNode; width: number };
  workspaceFiles?: Pick<ComponentProps<typeof ChatSidePanelHost>, 'onAttach'>;
  navDrawer?: ComponentProps<typeof ChatPaneHeader>['navDrawer'];
  onSplit?: (orientation: 'below' | 'right') => void;
  onClosePane?: () => void;
  renameRequest?: number;
  onRenameHandled?: (token: number) => void;
  onPinObserved?: () => void;
  pinnedInRail?: boolean;
  onArchiveObserved?: (conversationId: string, archived: boolean) => void;
  onUnreadObserved?: (conversationId: string, unread: boolean) => void;
  onFoldedUnreadObserved?: (conversationId: string, unread: boolean, attention: NativeSessionAttention | null) => void;
  onPlacementObserved?: (conversationId: string, value: ChatSessionPlacement) => void;
  onCollectionsObserved?: () => void;
  onInvolvementObserved?: () => void;
  appearance?: ChatSessionDisplay;
  onAppearanceObserved?: (conversationId: string, appearance: ChatSessionDisplay) => void;
};

type PanelLayout = { dock: 'left' | 'right' | 'bottom'; open: boolean; width: number; height: number;
  panelMode?: 'expanded' | 'promoted'; expandedFrom?: 'promoted' };
const defaultLayout: PanelLayout = { dock: 'right', open: false, width: 480, height: 340 };
const sidebarMinWidth = 260; // e31bbf0 · sidebar-layout-geometry.ts
const sidebarMinHeight = 220;

function savedPanelLayout(key: string | undefined): PanelLayout | undefined {
  if (!key) return;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Partial<PanelLayout> | null;
    if (!saved || typeof saved.open !== 'boolean') return;
    return { dock: saved.dock === 'left' || saved.dock === 'bottom' ? saved.dock : 'right', open: saved.open,
      panelMode: saved.panelMode === 'expanded' || saved.panelMode === 'promoted' ? saved.panelMode : undefined,
      expandedFrom: saved.panelMode === 'expanded' && saved.expandedFrom === 'promoted' ? 'promoted' : undefined,
      width: typeof saved.width === 'number' && saved.width >= 240 && saved.width <= 900 ? saved.width : 480,
      height: typeof saved.height === 'number' && saved.height >= 140 && saved.height <= 720 ? saved.height : 340 };
  } catch { /* layout remains available without persistence */ }
}

function SessionFrame({ conversationId, instance, title: fallbackTitle, presented, narrow, readOnly: conversationReadOnly, approvalOwner = true, composer, headerActions, details, side, workspaceFiles,
  navDrawer, history, onSplit, onClosePane, renameRequest, onRenameHandled, onPinObserved, pinnedInRail, onArchiveObserved, onUnreadObserved, onFoldedUnreadObserved,
  onPlacementObserved, onCollectionsObserved, onInvolvementObserved, appearance, onAppearanceObserved }:
  Props & { history: Parameters<ComponentProps<typeof ChatPane>['render']>[0]['history'] },
) {
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const tailJumpRef = useRef<((smooth: boolean) => void) | null>(null);
  const sessionMenuTrigger = useRef<HTMLButtonElement>(null);
  const approvalsRef = useRef<HTMLDivElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const pendingResize = useRef<{ key?: string; layout: PanelLayout }>(undefined);
  const [dimensions, setDimensions] = useState({ width: 1100, height: 680 });
  const panelTrigger = useRef<HTMLButtonElement>(null);
  const mobileReturn = useRef<HTMLButtonElement | null>(null);
  const attachmentReturn = useRef<HTMLElement | null>(null);
  const mobileClose = useRef<HTMLButtonElement>(null);
  const [mobileInspector, setMobileInspector] = useState<string>();
  const [desktopInspector, setDesktopInspector] = useState<string>();
  const [processReturn, setProcessReturn] = useState<{ key: string; instanceId: string }>();
  const [mobileDetails, setMobileDetails] = useState<{ key: string; pages: { page: ChatDetailsMobilePage; source?: HTMLButtonElement; title?: string }[] }>();
  const [mobileMode, setMobileMode] = useState<'dock' | 'expanded'>('dock');
  const [mobileHeight, setMobileHeight] = useState<number>();
  const [sideEpoch, setSideEpoch] = useState(0);
  const [panelRequest, setPanelRequest] = useState<SessionPanelIntent & { sequence: number; sessionId: string; principal: string }>();
  const panelSequence = useRef(0);
  const seenResource = useRef<string | undefined>(undefined);
  const principal = useAuthStore(state => `${state.user?.id ?? ''}:${state.sessionGeneration}`);
  const snapshot = history.snapshot;
  const [awayFromTail, setAwayFromTail] = useState<string>();
  const projectedTitle = useChatStore(state => state.nativeTitles.get(conversationId));
  const startupTitle = snapshot?.session_label;
  const startupPlacement = snapshot?.session_placement;
  const startupAppearance = snapshot?.session_appearance;
  const [observedAppearance, setObservedAppearance] = useState<{ sessionId: string; value: ChatSessionAppearance }>();
  const sessionAppearance = (appearance && appearance.sessionId === snapshot?.session_id ? appearance : undefined) ??
    (observedAppearance?.sessionId === snapshot?.session_id ? observedAppearance?.value : undefined) ?? startupAppearance;
  const title = (projectedTitle === undefined ? startupTitle : projectedTitle) || fallbackTitle;
  useEffect(() => {
    const auth = useAuthStore.getState();
    if (startupTitle !== undefined && `${auth.user?.id}:${auth.sessionGeneration}` === principal) {
      useChatStore.getState().setNativeTitle(conversationId, startupTitle);
    }
  }, [conversationId, principal, snapshot?.session_id, startupTitle]);
  useEffect(() => {
    if (presented && startupPlacement) onPlacementObserved?.(conversationId, startupPlacement);
  }, [conversationId, onPlacementObserved, presented, startupPlacement]);
  const workspaceState = useChatWorkspaceStore(state => state.byConversation[conversationId]);
  const readOnly = conversationReadOnly || snapshot?.access === 'viewer';
  const scope = snapshot && { principal, conversationId, sessionId: snapshot.session_id, sessionKey: snapshot.session_key };
  const companionKey = scope && companionDraftKey(scope);
  const companionLaunchId = useCompanionDrafts(state => companionKey ? state.drafts[companionKey]?.launch?.id : undefined);
  const location = useLocation();
  const dockLaunch = (location.state as { companionLaunch?: unknown } | null)?.companionLaunch;
  const archived = snapshot?.session_archived === true;
  const progressRun = useChatStore(state => Boolean(state.streams.get(conversationId)));
  const progressTool = useChatStore(state => state.streams.get(conversationId)?.tools.findLast(tool =>
    tool.tool === 'progress_card' && (tool.status === 'success' || tool.status === 'completed'))?.id);
  const progress = useChatSessionProgress(!archived && !workspaceState?.revoked ? scope : undefined,
    JSON.stringify([snapshot?.history.activeLeafEntryId, progressTool]), presented && history.phase === 'committed' &&
      (narrow || progressRun || Boolean(desktopInspector && desktopInspector === scope?.sessionId)), Boolean(readOnly));
  const versions = useChatSessionVersions(scope, snapshot?.history.activeLeafEntryId,
    presented && history.phase === 'committed', Boolean(readOnly || archived || workspaceState?.revoked));
  const marker = snapshot?.session_read_marker;
  const childAttention = useChatHiddenReads(principal, conversationId, snapshot,
    approvalOwner && presented && history.phase === 'committed' && !archived, !readOnly,
    (pending, attention) => onFoldedUnreadObserved?.(conversationId, pending, attention));
  const unreadItem = useChatSessionUnread(scope, marker, presented && !readOnly && !archived,
    approvalOwner && presented, history.phase === 'committed', (next, attention) => {
      if (!scope) return;
      observeChatReadMarker({ principal, conversationId }, scope.sessionKey, scope.sessionId, next, attention);
      onUnreadObserved?.(conversationId, next.unread);
    });
  useEffect(() => {
    if (presented && marker) onUnreadObserved?.(conversationId, marker.unread);
  }, [conversationId, marker, onUnreadObserved, presented]);
  const archive = useChatSessionArchive(scope, archived, Boolean(presented && !readOnly), (key, id, desired) => {
    const affected = webchatConversationId(key);
    if (!affected) return;
    observeChatArchiveState({ principal, conversationId: affected }, key, id, desired);
    onArchiveObserved?.(affected, desired);
  }, sessionMenuTrigger);
  useEffect(() => {
    if (presented && snapshot?.session_archived !== undefined) onArchiveObserved?.(conversationId, snapshot.session_archived);
  }, [conversationId, onArchiveObserved, presented, snapshot?.session_archived]);
  const key = scope ? `micelclaw.chat.panel-frame:${JSON.stringify([scope.principal, scope.sessionKey, scope.sessionId])}${instance ? `:${instance}` : ''}` : undefined;
  const legacy = useMemo(() => instance || !key || !workspaceState?.restoredLayout ? undefined : projectLegacyResultTabs(workspaceState, conversationId),
    [conversationId, instance, key, workspaceState]);
  const [stored, setStored] = useState<{ key?: string; layout: PanelLayout }>();
  const saved = stored?.key === key ? stored?.layout ?? savedPanelLayout(key) : savedPanelLayout(key);
  const boardDefault = snapshot?.session_board_default;
  const frame = saved ?? (legacy?.visible ? { ...defaultLayout, open: true } : boardDefault
    ? { ...defaultLayout, open: true, panelMode: boardDefault === 'expanded' ? 'expanded' as const : undefined } : defaultLayout);
  useEffect(() => {
    if (!key || !legacy || saved) return;
    try { sessionStorage.setItem(key, JSON.stringify({ ...defaultLayout, open: legacy.visible })); } catch { /* preserve the layout in memory */ }
  }, [key, legacy, saved]);
  useEffect(() => {
    const element = region.current;
    if (!presented || !element) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      if (width && height) setDimensions(previous => previous.width === width && previous.height === height ? previous : { width, height });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [presented]);
  const showAppApprovals = Boolean(scope && presented && frame.open && workspaceFiles && approvalOwner && !readOnly);
  useEffect(() => {
    if (!showAppApprovals) return;
    const focus = (event: Event) => {
      if ((event as CustomEvent<{ conversation_id?: string }>).detail?.conversation_id !== conversationId) return;
      const pending = approvalsRef.current?.querySelector<HTMLElement>('[data-mcp-app-approvals] button:not([disabled])');
      if (!pending) return;
      pending.focus({ preventScroll: true });
      pending.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('micelclaw:mcp-app-focus-chat', focus);
    return () => window.removeEventListener('micelclaw:mcp-app-focus-chat', focus);
  }, [conversationId, showAppApprovals]);
  const setFrame = (patch: Partial<PanelLayout>, persist = true) => {
    const layout = { ...frame, ...patch };
    setStored({ key, layout });
    if (key && persist) {
      try { sessionStorage.setItem(key, JSON.stringify(layout)); } catch { /* keep the current pane layout */ }
    }
  };
  const selectedResource = workspaceState?.activeId ? workspaceState.resources[workspaceState.activeId] : undefined;
  const revealResource = selectedResource && workspaceState?.panelOpen && !workspaceState.revoked &&
    selectedResource.sourceConversationId === conversationId ? selectedResource.id : undefined;
  const targetSlot = selectedResource?.kind === 'browser' ? 'browser' : 'dashboard';
  const restoredResult = Boolean(saved && revealResource && workspaceState?.restoredActiveId === revealResource);
  useEffect(() => {
    if (!revealResource) { seenResource.current = undefined; return; }
    if (!snapshot || !presented || !approvalOwner || !workspaceFiles || readOnly || restoredResult) return;
    const selection = JSON.stringify([snapshot.session_id, revealResource]);
    if (seenResource.current === selection) return;
    const ticket = requestAnimationFrame(() => {
      const current = useChatWorkspaceStore.getState().byConversation[conversationId];
      if (!current?.panelOpen || current.revoked || current.activeId !== revealResource) return;
      seenResource.current = selection;
      setPanelRequest({ slot: targetSlot, resourceId: revealResource, sessionId: snapshot.session_id, principal,
        sequence: ++panelSequence.current });
      if (!frame.open) setFrame({ open: true });
    });
    return () => cancelAnimationFrame(ticket);
  // Frame edits use the live frame in this render. Re-running because of an
  // unrelated layout change must never take focus away from a selected panel.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approvalOwner, presented, readOnly, restoredResult, revealResource, snapshot?.session_id, targetSlot, workspaceFiles]);
  const closeSide = () => {
    const focusTargets = [attachmentReturn.current, narrow ? mobileReturn.current : null];
    attachmentReturn.current = null;
    mobileReturn.current = null;
    setMobileInspector(undefined);
    setMobileDetails(undefined);
    setProcessReturn(undefined);
    setMobileMode('dock');
    if (mobileMode === 'expanded') setMobileHeight(undefined);
    if (companionKey && panelRequest?.companionLaunchId) retireCompanionLaunch(companionKey, panelRequest.companionLaunchId);
    setPanelRequest(undefined);
    if (approvalOwner && workspaceState?.panelOpen) useChatWorkspaceStore.getState().setPanel(conversationId, false);
    setFrame({ open: false });
    requestAnimationFrame(() => {
      const button = [...focusTargets, panelTrigger.current].find(candidate =>
        candidate?.isConnected && !candidate.closest('[inert], [hidden]'));
      button?.focus({ preventScroll: true });
    });
  };
  const expanded = frame.open && !narrow && frame.panelMode === 'expanded';
  const resourceMain = frame.open && !narrow && frame.panelMode === 'promoted';
  const focusChatComposer = () => {
    const editor = editorRef.current;
    if (editor && !editor.disabled) editor.focus({ preventScroll: true });
    else region.current?.querySelector<HTMLElement>('.chat-thread')?.focus({ preventScroll: true });
  };
  const searchScope = snapshot && history.phase !== 'denied' && !workspaceState?.revoked
    ? JSON.stringify([principal, conversationId, snapshot.session_key, snapshot.session_id]) : undefined;
  const search = useChatTranscriptSearch(searchScope, presented && !expanded, focusChatComposer);
  const canOpenSessionResource = () => {
    const { user, sessionGeneration } = useAuthStore.getState();
    return Boolean(scope && `${user?.id ?? ''}:${sessionGeneration}` === scope.principal &&
      !useChatWorkspaceStore.getState().byConversation[conversationId]?.revoked);
  };
  const workspace = workspaceFiles && scope && !workspaceState?.revoked ? {
    header: undefined,
    body: <ChatSidePanelHost onAttach={readOnly ? undefined : workspaceFiles.onAttach ?? (async (file, signal) => {
      const attached = await attachNativeWorkspaceFile(scope, file, signal);
      if (!attached && !signal.aborted) toast.error('No se pudo añadir el archivo al borrador.');
    })} scope={scope} instance={instance} presented={presented && frame.open && !(narrow && mobileInspector === key)} epoch={sideEpoch} close={closeSide}
      assistantName={composer.agentDisplayName}
      onBackToProcessDetails={(instanceId, lastPanel) => {
        if (!key || !canOpenSessionResource()) return;
        setPanelRequest(undefined);
        setProcessReturn({ key, instanceId });
        if (narrow) setMobileInspector(key);
        else {
          if (lastPanel) setFrame({ open: false });
          setDesktopInspector(scope.sessionId);
        }
      }}
      onTabClose={(slot, wasActive) => {
        if (wasActive && frame.panelMode) setFrame({ panelMode: undefined, expandedFrom: undefined });
        if (slot === 'companion' && companionKey && panelRequest?.companionLaunchId) {
          retireCompanionLaunch(companionKey, panelRequest.companionLaunchId);
        }
        if (panelRequest?.slot === slot) setPanelRequest(undefined);
        if (approvalOwner && revealResource && targetSlot === slot) {
          useChatWorkspaceStore.getState().setPanel(conversationId, false);
        }
        if ((slot === 'context' || slot === 'detail' && panelRequest?.toolOutput) && !narrow) {
          const trigger = attachmentReturn.current;
          attachmentReturn.current = null;
          if (trigger?.isConnected && !trigger.closest('[hidden], [inert]')) {
            requestAnimationFrame(() => {
              if (trigger.isConnected && !trigger.closest('[hidden], [inert]')) trigger.focus({ preventScroll: true });
            });
            return true;
          }
        }
      }}
      viewMode={expanded ? 'expanded' : resourceMain ? 'promoted' : 'split'}
      conversationInSide={resourceMain || expanded && frame.expandedFrom === 'promoted'}
      changeViewMode={panelMode => setFrame(panelMode === 'expanded'
        ? { panelMode, expandedFrom: resourceMain ? 'promoted' : undefined }
        : { panelMode: panelMode === 'promoted' || (expanded && frame.expandedFrom === 'promoted') ? 'promoted' : undefined,
          expandedFrom: undefined })}
      dock={frame.dock} changeDock={dock => setFrame({ dock })}
      narrow={narrow} readOnly={readOnly} legacySelection={legacy}
      contextRevision={snapshot?.history.activeLeafEntryId}
      boardDefault={boardDefault}
      canSaveBoardDefault={snapshot.access === 'owner' && !archived && !narrow}
      startAtBoard={Boolean(boardDefault && !legacy?.visible)}
      request={panelRequest?.sessionId === scope.sessionId && panelRequest.principal === scope.principal ? panelRequest : undefined} />,
    width: Math.min(Math.max(sidebarMinWidth, frame.width), Math.round(Math.max(sidebarMinWidth, dimensions.width * .6))),
  } : undefined;
  const sidePanel = side ?? workspace;
  const hasSide = Boolean(sidePanel);
  const hasObservedBoard = useChatBoardPresence(narrow && workspace && presented ? conversationId : null);
  const height = Math.min(Math.max(sidebarMinHeight, frame.height), Math.round(Math.max(sidebarMinHeight, dimensions.height * .6)));
  const width = sidePanel?.width ?? frame.width;
  const toggle = () => {
    if (narrow && mobileInspector === key && key) {
      setMobileInspector(undefined);
      setMobileDetails(undefined);
      if (!frame.open) setFrame({ open: true });
      return;
    }
    if (frame.open) { closeSide(); return; }
    setPanelRequest(undefined);
    setSideEpoch(value => value + 1);
    setFrame({ open: true });
    if (narrow) mobileReturn.current = panelTrigger.current;
  };
  const inspectorVisible = narrow && Boolean(key) && mobileInspector === key;
  const detailsHistory = inspectorVisible && mobileDetails?.key === key ? mobileDetails?.pages : undefined;
  const detailsRoute = detailsHistory?.at(-1);
  const backToDetails = () => {
    const source = detailsRoute?.source;
    setMobileDetails(previous => previous && previous.key === key && previous.pages.length > 1
      ? { ...previous, pages: previous.pages.slice(0, -1) } : undefined);
    requestAnimationFrame(() => {
      const target = source?.isConnected && !source.closest('[hidden], [inert]') ? source : mobileClose.current;
      target?.focus({ preventScroll: true });
    });
  };
  const openDetailsPage = (page: ChatDetailsMobilePage, source: HTMLButtonElement, title?: string) => {
    if (!key || !presented || !inspectorVisible || useChatWorkspaceStore.getState().byConversation[conversationId]?.revoked) return;
    setMobileDetails(previous => ({ key, pages: [...(previous?.key === key ? previous.pages : []), { page, source, title }] }));
    requestAnimationFrame(() => mobileClose.current?.focus({ preventScroll: true }));
  };
  const mobileVisible = narrow && hasSide && (inspectorVisible || frame.open);
  const companionWillFocus = Boolean(panelRequest?.companionLaunchId);
  useEffect(() => {
    if (!mobileVisible || companionWillFocus) return;
    const ticket = requestAnimationFrame(() => mobileClose.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(ticket);
  }, [companionWillFocus, mobileVisible]);
  const selectSide = (intent: SessionPanelIntent) => {
    if (!snapshot || !scope) return;
    setMobileInspector(undefined);
    setMobileDetails(undefined);
    setProcessReturn(undefined);
    setPanelRequest({ ...intent, sequence: ++panelSequence.current, sessionId: snapshot.session_id, principal: scope.principal });
    if (!frame.open) { setSideEpoch(value => value + 1); setFrame({ open: true }); }
  };
  const openCompanion = (launchId: string) => {
    attachmentReturn.current = editorRef.current;
    selectSide({ slot: 'companion', companionLaunchId: launchId });
  };
  const acceptDockLaunch = useEffectEvent((id: string) => openCompanion(id));
  const openedFromDock = useRef<string | undefined>(undefined);
  const hasCompanion = Boolean(workspace);
  useEffect(() => {
    if (!hasCompanion || !presented || !approvalOwner || readOnly || typeof dockLaunch !== 'string' ||
        dockLaunch !== companionLaunchId || openedFromDock.current === dockLaunch) return;
    const ticket = requestAnimationFrame(() => {
      openedFromDock.current = dockLaunch;
      acceptDockLaunch(dockLaunch);
    });
    return () => cancelAnimationFrame(ticket);
  }, [approvalOwner, companionLaunchId, dockLaunch, hasCompanion, presented, readOnly]);
  const openResourceFromChat = (intent: SessionPanelIntent, trigger: HTMLElement) => {
    if (!canOpenSessionResource()) return false;
    attachmentReturn.current = trigger;
    selectSide(intent);
    return true;
  };
  const detailProps = snapshot && {
    conversationId, sessionKey: snapshot.session_key, sessionId: snapshot.session_id, title, presented,
    outputLeaf: snapshot.history.activeLeafEntryId,
    opened: desktopInspector === snapshot.session_id,
    onPresentationChange: (open: boolean) => {
      setDesktopInspector(open ? snapshot.session_id : undefined);
      if (!open) setProcessReturn(undefined);
    },
    processScope: hasSide ? scope : undefined,
    processReadOnly: readOnly,
    processReturn: processReturn && processReturn.key === key ? processReturn.instanceId : undefined,
    openProcesses: hasSide ? (instanceId?: string) => {
      if (canOpenSessionResource()) selectSide({ slot: 'processes', processInstanceId: instanceId ?? null });
    } : undefined,
    versions,
    progress: !archived ? progress : undefined,
    progressRunning: progressRun,
    hasChildRuns: snapshot.session_has_child_runs,
    related: narrow && approvalOwner ? (onMembersChanged: () => void) =>
      <ConversationCollaboration key={snapshot.session_id} conversationId={conversationId} embedded onMembersChanged={onMembersChanged} /> : undefined,
    openPanel: hasSide ? (slot: SessionPanelSlot, file?: ChatFileEntry) => selectSide({ slot, file }) : undefined,
    openArtifact: hasSide ? (artifact: ChatArtifactReference) => {
      if (canOpenSessionResource()) selectSide({ slot: 'workspace', artifact });
    } : undefined,
    openWorkspaceCatalog: hasSide ? () => {
      if (canOpenSessionResource()) selectSide({ slot: 'workspace', workspaceCatalog: true });
    } : undefined,
    openResource: hasSide ? (resource: NonNullable<typeof selectedResource>) => {
      const current = useChatWorkspaceStore.getState().byConversation[conversationId];
      if (!current || current.revoked || current.resources[resource.id]?.sourceConversationId !== conversationId) return;
      selectSide({ slot: resource.kind === 'browser' ? 'browser' : 'dashboard', resourceId: resource.id });
    } : undefined,
  };
  const showMobileDetails = () => {
    setMobileInspector(key);
    setMobileDetails(undefined);
    setProcessReturn(undefined);
  };
  const openMobileDetailsAt = (trigger: HTMLButtonElement, page?: ChatDetailsMobilePage) => {
    attachmentReturn.current = null;
    mobileReturn.current = trigger;
    showMobileDetails();
    if (page && key) setMobileDetails({ key, pages: [{ page }] });
  };
  const openMobileDetails = narrow && hasSide && detailProps ? (trigger: HTMLButtonElement) => openMobileDetailsAt(trigger) : undefined;
  const openMobileProgress = narrow && hasSide && detailProps && key
    ? (trigger: HTMLButtonElement) => openMobileDetailsAt(trigger, 'progress') : undefined;
  const connection = history.phase === 'pending-connection'
    ? { kind: 'offline' as const, message: 'Esperando conexión con Core' } : undefined;
  const measureSidebarSplit = () => {
    const shell = region.current;
    const main = shell?.querySelector(':scope > [data-region="main"]')?.getBoundingClientRect();
    const panel = shell?.querySelector(':scope > .chat-mobile-host [data-region="side"]:not([hidden])')?.getBoundingClientRect();
    if (!shell || !main || !panel) return;
    const resized = resourceMain ? main : panel;
    const remaining = resourceMain ? panel : main;
    const horizontal = frame.dock === 'bottom';
    const dimension = horizontal ? 'height' : 'width';
    const resizedFirst = horizontal ? resized.top < remaining.top : resized.left < remaining.left;
    const total = resized[dimension] + remaining[dimension];
    if (total <= 0) return;
    const regionSize = horizontal ? shell.clientHeight : shell.clientWidth;
    return { total, resizedFirst, ratio: (resizedFirst ? resized[dimension] : remaining[dimension]) / total, regionSize };
  };
  const toggleMobileSize = () => {
    setMobileHeight(undefined);
    setMobileMode(mode => mode === 'dock' ? 'expanded' : 'dock');
  };
  return <PaneLayout layout={{
    dock: narrow ? 'right' : frame.dock, presented, open: frame.open && hasSide, conversationVisible: !expanded, narrow,
    expanded, expandedSide: expanded, resourceMain,
    mobile: narrow && hasSide ? {
      mode: mobileMode, area: inspectorVisible ? 'details' : 'panels', visible: mobileVisible,
      close: detailsRoute ? backToDetails : closeSide,
      height: mobileHeight,
      chrome: <>
      {mobileVisible && <ChatMobilePanelGrabber mode={mobileMode} onToggle={toggleMobileSize}
        onResize={(height, mode) => { setMobileHeight(height); setMobileMode(mode); }} />}
      <div className="chat-mobile-host__chrome" data-details-route={detailsRoute?.page}>
        <button type="button" ref={mobileClose} className="chat-mobile-host__action"
          aria-label={detailsRoute ? 'Atrás' : 'Volver a la conversación'} onClick={detailsRoute ? backToDetails : closeSide}>
          {detailsRoute ? <ChevronLeft size={16} aria-hidden="true" /> : <X size={16} aria-hidden="true" />}
        </button>
        {detailsRoute ? <h2 className="chat-mobile-host__subpage-title">{detailsRoute.title ?? detailsMobileTitles[detailsRoute.page]}</h2>
          : <div className="chat-mobile-host__segments" role="group" aria-label="Vistas de la sesión">
          <button type="button" aria-pressed={inspectorVisible} onClick={showMobileDetails}>Detalles</button>
          <button type="button" aria-pressed={!inspectorVisible} onClick={() => {
            setMobileInspector(undefined);
            if (!frame.open) setFrame({ open: true });
          }}>Paneles</button>
        </div>}
        <button type="button" className="chat-mobile-host__action" aria-label={mobileMode === 'dock' ? 'Ampliar panel' : 'Restaurar división'}
          onClick={toggleMobileSize}>
          {mobileMode === 'dock' ? <Maximize2 size={16} aria-hidden="true" /> : <Minimize2 size={16} aria-hidden="true" />}
        </button>
        {detailsRoute && <button type="button" className="chat-mobile-host__action" aria-label="Cerrar" onClick={closeSide}>
          <X size={16} aria-hidden="true" />
        </button>}
      </div></>,
      details: inspectorVisible && presented && detailProps && <section className="chat-details chat-details--mobile" aria-label="Detalles">
        <ChatDetailsContents key={key} {...detailProps}
          mobile={{ pages: detailsHistory?.map(entry => entry.page) ?? [], open: openDetailsPage, back: backToDetails }} />
      </section>,
      detailsFooter: detailsRoute?.page === 'progress' && <ChatProgressControls model={progress} running={progressRun} />,
    } : undefined,
    regionRef: region,
    onKeyDown: event => {
      if (!presented || narrow || !workspace || !scope || !region.current?.contains(event.target as Node) ||
          (event.target instanceof Element && event.target.closest('[role="dialog"],[role="menu"],[inert]'))) return;
      const slot = matchChatPanelShortcut(event.nativeEvent);
      if (slot) { event.preventDefault(); selectSide({ slot, toggle: frame.open }); }
    },
    sideWidth: sidePanel?.width,
    sideHeight: height,
    resize: hasSide && !narrow ? {
      ratio: frame.dock === 'bottom' ? 1 - height / dimensions.height :
        frame.dock === 'left' ? width / dimensions.width : 1 - width / dimensions.width,
      measureRatio: () => measureSidebarSplit()?.ratio,
      measureSize: () => measureSidebarSplit()?.total ?? 0,
      change: ratio => {
        const measured = measureSidebarSplit();
        if (!measured) return;
        const bottom = frame.dock === 'bottom';
        const minimum = bottom ? sidebarMinHeight : sidebarMinWidth;
        const size = measured.total * (measured.resizedFirst ? ratio : 1 - ratio);
        const limit = Math.min(bottom ? 720 : 900, measured.regionSize * .6);
        const next = Math.round(Math.max(minimum, Math.min(size, limit)));
        const patch = bottom ? { height: next } : { width: next };
        pendingResize.current = { key, layout: { ...frame, ...patch } };
        setFrame(patch, false);
      },
      commit: () => {
        const pending = pendingResize.current;
        pendingResize.current = undefined;
        if (pending && pending.key === key) setFrame(pending.layout);
      },
    } : undefined,
    sideHeader: sidePanel?.header,
    side: sidePanel?.body,
    header: <ChatPaneHeader title={title} presented={presented} narrow={narrow} mergedChrome={narrow}
      navDrawer={navDrawer} identityCrumbs={<>
        {sessionAppearance && <SessionAppearanceMark {...sessionAppearance} />}
        <span className="chat-pane__title">{title}</span>
      </>}
      sessionMenu={presented && scope && <ChatHeaderSessionMenu key={`${scope.sessionKey}:${scope.sessionId}`} scope={scope} readOnly={readOnly || archived} archived={archived} trigger={sessionMenuTrigger} archiveItem={archive.menu} unreadItem={unreadItem} onSplit={narrow ? undefined : onSplit}
        canClearCompanion={narrow && Boolean(workspace)} openDetails={openMobileDetails} compact={narrow}
        openSharing={narrow && hasSide && key && detailProps?.related && !readOnly && !archived
          ? trigger => openMobileDetailsAt(trigger, 'sharing') : undefined}
        renameRequest={renameRequest} onRenameHandled={onRenameHandled} onPinObserved={onPinObserved} pinnedInRail={pinnedInRail}
        onPlacement={value => onPlacementObserved?.(conversationId, value)} onCollections={onCollectionsObserved}
        onInvolvement={onInvolvementObserved}
        onAppearance={value => {
          setObservedAppearance({ sessionId: scope.sessionId, value });
          onAppearanceObserved?.(conversationId, { ...value, sessionId: scope.sessionId });
        }} />}
      closePane={onClosePane} sessionObserved={Boolean(snapshot)} connection={connection}
      versionsMenu={<ChatVersionsMenu model={versions} />}
      sharing={snapshot && presented && approvalOwner && !narrow && <ConversationCollaboration
        key={snapshot.session_id} conversationId={conversationId} anchored />}
      details={details ?? (!narrow && detailProps && <ChatDetails {...detailProps} />)} openDetails={openMobileDetails}
      openDashboard={hasObservedBoard
        ? trigger => openResourceFromChat({ slot: 'dashboard', resourceId: `board:${conversationId}` }, trigger) : undefined}
      panelActions={headerActions}
      panels={hasSide ? { open: frame.open && !inspectorVisible, toggle } : undefined} panelTriggerRef={panelTrigger} />,
    primary: <ChatView sessionKey={snapshot?.session_key ?? conversationId}
      taskSuggestions={!archived && (narrow || progressRun) && progress.card && progress.showInline ? <ChatProgressPill key={key} model={progress}
        running={progressRun} open={openMobileProgress} /> : undefined}
      topbarNotices={presented && !archived && <>
        <ChatSessionNotices session={snapshot?.session_attention} child={childAttention} />
        {scope && <CompanionResetNotice scope={scope} />}
      </>}
      onFocusComposer={focusChatComposer}
      search={search.bar} onKeyDown={search.onKeyDown}
      showNewMessages={Boolean(snapshot && awayFromTail === snapshot.session_id && !expanded && !search.query?.trim())}
      onScrollToBottom={snapshot ? ({ smooth }) => tailJumpRef.current?.(smooth) : undefined}
      transcript={<ChatReaderLinks scope={workspace ? scope : undefined}
        open={(url, trigger) => openResourceFromChat({ slot: 'link-reader', linkReaderUrl: url }, trigger)}>
        <ChatPaneTranscript key={key ?? conversationId} history={history} presented={presented && !expanded} conversationId={conversationId} readOnly={readOnly}
        searchQuery={search.query}
        tailJumpRef={tailJumpRef} onTailVisibility={atTail => setAwayFromTail(atTail ? undefined : snapshot?.session_id)}
        openToolOutput={workspace && scope ? (toolOutput, trigger) => {
          openResourceFromChat({ slot: 'detail', toolOutput }, trigger);
        } : undefined}
        openAttachment={workspace && scope ? (attachment, trigger) => {
          if (!attachment.artifactId) return;
          openResourceFromChat({ slot: 'workspace', artifact: { id: attachment.artifactId, name: attachment.name,
            playback: attachment.playback, voiceNote: attachment.voiceNote } }, trigger);
        } : undefined}
        openFileLink={workspace && scope ? (target, trigger) => openResourceFromChat({
          slot: 'workspace', fileLine: target.line,
          file: { kind: 'file', path: target.path, name: target.path.split('/').at(-1)! },
        }, trigger) : undefined}
        onReply={!readOnly && scope ? message => {
          const { user, sessionGeneration } = useAuthStore.getState();
          if (!user || `${user.id}:${sessionGeneration}` !== scope.principal || !message.sourceMessageId ||
            useChatWorkspaceStore.getState().byConversation[conversationId]?.revoked) return;
          const key = chatDraftKey(user.id, conversationId, '');
          const draft = readAvailableChatDraft(key);
          if (draft?.submission) return;
          if (!draft || !writeChatDraft(key, { ...draft, reply: { messageId: message.sourceMessageId, sessionId: scope.sessionId,
            senderLabel: message.senderLabel.replace(/[\r\n]+/gu, ' ').trim().slice(0, 120), text: message.text } })) {
            toast.error('No se pudo guardar la cita. El borrador anterior se conserva.');
            return;
          }
          editorRef.current?.focus();
        } : undefined} /></ChatReaderLinks>}
      composer={<>
        {archive.dialog}
        {showAppApprovals && <div ref={approvalsRef}><Suspense fallback={null}>
          <MCPAppApprovalList key={key} conversationId={conversationId} />
        </Suspense></div>}
        {archived || archive.pending ? archive.composer : <>
          {archive.notice && <p role="status" className="px-3">{archive.notice}</p>}
          <ChatPaneComposer {...composer} commands={snapshot?.commands} composerSettings={snapshot?.session_composer} nativeHistory={snapshot}
            historyReady={history.phase === 'committed'} scope={scope} readOnly={readOnly}
            openCompanion={workspace ? openCompanion : undefined}
            openContextDetails={workspace ? trigger => { openResourceFromChat({ slot: 'context' }, trigger); } : undefined}
            presented={presented && !expanded} editorRef={editorRef} mobile={narrow} />
        </>}
      </>} />,
  }} />;
}

export function ChatSessionView(props: Props) {
  return <ChatPane conversationId={props.conversationId} presented={props.presented}
    render={({ history }) => <SessionFrame {...props} history={history} />} />;
}
