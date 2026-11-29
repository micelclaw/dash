/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · components/chat-files-panel.tsx and chat-session-workspace-desktop.tsx.
 */
import { useEffect, useEffectEvent, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { FileText, Folder, PanelLeft, Paperclip } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { ChatArtifactReference, ChatFileEntry, ChatFilePreview, ChatFileScope } from '@/services/openclaw-chat-files.service';
import { isChatArtifactId } from '@/lib/openclaw-chat-artifact';
import { ChatSidebarFileView, type ChatFileCloseHandle, type ChatFileReaderMode } from './chat-sidebar-file-view';
import { defaultWorkspaceCatalog, WorkspaceCatalog, type WorkspaceCatalogView } from './chat-session-workspace-catalog-view';
import type { HostedPanelHeader } from './panel-tab-strip';
import { chatFileDraftKey, readChatFileDraft, retainChatFileDraft } from './chat-file-drafts';
import { loadChatFileWrap, saveChatFileWrap } from './chat-file-reader';
import { isWorkspaceFileLine, isWorkspaceRelativePath as relativePath, type WorkspaceFileLocation, type WorkspaceFileTarget } from './chat-workspace-file-link';

export type ReviewFileAction = 'open' | ChatFileReaderMode | 'reveal' | { editIdentity: string };
export type WorkspaceCloseRequest = { signal: AbortSignal; complete: (stillEmpty: (() => boolean) | null) => void };
export const workspaceBrowseId = '';
export type WorkspaceHeaderActions = {
  select: (id: string) => void;
  close: (id: string) => Promise<boolean> | boolean;
  needsPresentation: (id: string) => boolean;
  empty: () => boolean;
  reorder: (source: string, target: string, side: 'before' | 'after') => void;
};

type Props = {
  principal: string;
  instance?: string;
  scope: ChatFileScope;
  presented: boolean;
  presentationEpoch?: number;
  narrow: boolean;
  requestedFile?: ChatFileEntry;
  requestedAction?: ReviewFileAction;
  requestedLine?: number;
  requestedArtifact?: ChatArtifactReference;
  requestedCatalog?: number;
  onAttach?: (file: ChatFilePreview, signal: AbortSignal) => Promise<void>;
  closeRequest?: WorkspaceCloseRequest;
  headerActions: Ref<WorkspaceHeaderActions>;
  onHeaderChange: (header: HostedPanelHeader | undefined) => void;
};

type FileTab = { id: string } & ({ entry: ChatFileEntry; location?: WorkspaceFileLocation;
  requestedMode?: { mode: ChatFileReaderMode } } | { artifact: ChatArtifactReference });
type WorkspaceNavigation = { folder: string; treeVisible: boolean; catalog: WorkspaceCatalogView };
type WorkspaceView = WorkspaceNavigation & { tabs: FileTab[]; activeId: string | null; previousNavigation: Record<string, WorkspaceNavigation> };
type CatalogScroll = { activeId: string | null; folder: string; top: number };
type CloseRequest = { tab: FileTab; resolve: (closed: boolean) => void; saving: boolean };
const empty: WorkspaceView = { folder: '', tabs: [], activeId: null, treeVisible: true,
  catalog: defaultWorkspaceCatalog, previousNavigation: {} };
const fileTabName = (tab: FileTab) => 'entry' in tab ? tab.entry.name : tab.artifact.name;

function focusCatalogToolbar(catalog: HTMLElement | null) {
  const target = catalog?.querySelector<HTMLElement>('.chat-workspace-browser__toolbar :is(input,button)');
  if (target && !target.closest('[hidden], [inert]')) target.focus({ preventScroll: true });
}

function openFileTab(tabs: FileTab[], next: FileTab) {
  if (!tabs.some(tab => tab.id === next.id)) return [...tabs, next];
  return tabs.map(tab => {
    if (tab.id !== next.id) return tab;
    if ('artifact' in tab && 'artifact' in next) return { ...tab, artifact: {
      ...tab.artifact, ...next.artifact,
      playback: next.artifact.playback ?? tab.artifact.playback,
      voiceNote: next.artifact.voiceNote ?? tab.artifact.voiceNote,
    } };
    return 'entry' in tab && 'entry' in next && (next.location || next.requestedMode)
      ? { ...tab, location: next.location, requestedMode: next.requestedMode } : tab;
  });
}

const navigationKey = (id: string | null) => JSON.stringify(id);

function readNavigation(value: Partial<WorkspaceNavigation> | undefined): WorkspaceNavigation {
  const candidate = value?.catalog;
  const filter = candidate?.filter;
  return {
    folder: relativePath(value?.folder, true) ? value.folder : '',
    treeVisible: value?.treeVisible === true,
    catalog: { text: typeof candidate?.text === 'string' ? candidate.text.slice(0, 120) : '',
      searchOpen: candidate?.searchOpen === true, filter: filter === 'modified' || filter === 'read' || filter === 'artifact' ? filter : 'all',
      scrollTop: typeof candidate?.scrollTop === 'number' && Number.isFinite(candidate.scrollTop) ? Math.max(0, candidate.scrollTop) : 0 },
  };
}

/** e31bbf0 · capture and restore catalog navigation when selecting a preview. */
function changeWorkspaceNavigation(current: WorkspaceView, next: WorkspaceView, restore: boolean): WorkspaceView {
  if (current.activeId === next.activeId) return next;
  const previousNavigation = Object.fromEntries([null, ...next.tabs.map(tab => tab.id)].flatMap(id => {
    const key = navigationKey(id);
    const saved = id === current.activeId
      ? { folder: current.folder, treeVisible: current.treeVisible, catalog: current.catalog }
      : current.previousNavigation[key];
    return saved ? [[key, saved]] : [];
  }));
  const saved = restore ? previousNavigation[navigationKey(next.activeId)] : undefined;
  return { ...next, ...saved, treeVisible: next.activeId === null || (saved?.treeVisible ?? next.treeVisible), previousNavigation };
}

function readWorkspace(key: string): WorkspaceView {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return empty;
    const value = JSON.parse(raw) as Partial<WorkspaceView>;
    const tabs = Array.isArray(value.tabs) ? value.tabs.filter(tab => {
      if (typeof tab?.id !== 'string') return false;
      if ('artifact' in tab) return isChatArtifactId(tab.artifact?.id) &&
        tab.id === `artifact:${tab.artifact.id}` && typeof tab.artifact.name === 'string';
      return tab.id === tab.entry?.path && relativePath(tab.entry.path) && typeof tab.entry.name === 'string' && tab.entry.kind === 'file';
    }) : [];
    const activeId = tabs.some(tab => tab.id === value.activeId) ? value.activeId! : null;
    const previousNavigation = Object.fromEntries([null, ...tabs.map(tab => tab.id)].flatMap(id => {
      const key = navigationKey(id);
      const saved = value.previousNavigation?.[key];
      return saved && typeof saved === 'object' ? [[key, readNavigation(saved)]] : [];
    }));
    return { ...readNavigation(value), tabs, activeId, previousNavigation, treeVisible: activeId === null || value.treeVisible === true };
  } catch { return empty; }
}

function storeWorkspace(key: string, state: WorkspaceView) {
  try { sessionStorage.setItem(key, JSON.stringify(state)); } catch { /* layout remains usable in memory */ }
}

function captureCatalogScroll(current: WorkspaceView, observed: CatalogScroll | undefined) {
  return observed && observed.activeId === current.activeId && observed.folder === current.folder
    ? { ...current, catalog: { ...current.catalog, scrollTop: observed.top } } : current;
}

export function ChatFilesPanel(props: Props) {
  const { principal, scope, instance } = props;
  const key = `micelclaw.chat.files:${JSON.stringify([principal, scope.conversationId, scope.sessionId])}${instance ? `:${instance}` : ''}`;
  return <FilesForScope key={key} layoutKey={key} {...props} />;
}

function FilesForScope({ layoutKey, scope, principal, instance, presented, presentationEpoch = 0, narrow, onAttach,
  requestedFile, requestedAction, requestedLine, requestedArtifact, requestedCatalog, closeRequest,
  headerActions, onHeaderChange }: Props & { layoutKey: string }) {
  const dom = useId();
  const [workspace, setWorkspace] = useState(() => readWorkspace(layoutKey));
  const catalogScroll = useRef<CatalogScroll | undefined>(undefined);
  const [mobileWrap, setMobileWrap] = useState(() => loadChatFileWrap(principal));
  const liveWorkspace = useRef(workspace);
  const tree = workspace.treeVisible;
  const [searchRequest, setSearchRequest] = useState(0);
  const [revealed, setRevealed] = useState<{ path?: string; artifactId?: string; version: number }>({ version: 0 });
  const [dirty, setDirty] = useState<ReadonlySet<string>>(() => new Set(workspace.tabs.flatMap(tab =>
    readChatFileDraft(chatFileDraftKey(scope, principal, instance, tab.id)) ? [tab.id] : [])));
  const editors = useRef(new Map<string, ChatFileCloseHandle>());
  const pendingClose = useRef<CloseRequest | undefined>(undefined);
  const [closeTarget, setCloseTarget] = useState<FileTab>();
  const [closeCanSave, setCloseCanSave] = useState(false);
  const [closingSave, setClosingSave] = useState(false);
  const cancelClose = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { liveWorkspace.current = workspace; }, [workspace]);
  useEffect(() => {
    const save = () => storeWorkspace(layoutKey, captureCatalogScroll(liveWorkspace.current, catalogScroll.current));
    window.addEventListener('pagehide', save);
    return () => {
      window.removeEventListener('pagehide', save);
      save();
    };
  }, [layoutKey]);
  useLayoutEffect(() => () => {
    const request = pendingClose.current;
    pendingClose.current = undefined;
    request?.resolve(false);
    if (request) queueMicrotask(() => {
      setCloseTarget(current => current === request.tab ? undefined : current);
      setClosingSave(false);
    });
  }, [presented]);
  const [selectionEpoch, setSelectionEpoch] = useState(0);
  const [editRequest, setEditRequest] = useState<{ path: string; identity: string }>();
  const [handledRequest, setHandledRequest] = useState<ChatFileEntry | ChatArtifactReference | number>();
  const incomingFile = requestedFile?.kind === 'file' && relativePath(requestedFile.path) ? requestedFile : undefined;
  const incomingArtifact = requestedArtifact && isChatArtifactId(requestedArtifact.id) ? requestedArtifact : undefined;
  const incomingRequest = incomingArtifact ?? incomingFile ?? requestedCatalog;
  const applyingRequest = incomingRequest !== undefined && handledRequest !== incomingRequest;
  const focusRequestedFile = useRef<string | undefined>(undefined);
  const focusCatalog = useRef(false);
  const catalog = useRef<HTMLDivElement>(null);
  const browsing = workspace.activeId === null || narrow && tree;
  const header = useMemo<HostedPanelHeader>(() => {
    const tabs = workspace.tabs.map(tab => {
      const prefix = `${dom}-${encodeURIComponent(tab.id)}`;
      return { id: tab.id, label: fileTabName(tab), domId: `${prefix}-tab`, contentId: `${prefix}-file`, draggable: true,
        labelTooltip: 'entry' in tab ? tab.entry.path : tab.artifact.name,
        icon: 'artifact' in tab ? <Paperclip size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />,
        closeLabel: `Cerrar ${fileTabName(tab)}` };
    });
    if (browsing && tabs.length) tabs.unshift({
      id: workspaceBrowseId, label: 'Archivos', domId: `${dom}-browse-tab`, contentId: `${dom}-browse`, draggable: false,
      labelTooltip: 'Explorar archivos', icon: <Folder size={14} aria-hidden="true" />, closeLabel: 'Cerrar explorador de archivos',
    });
    return { tabs, activeId: tabs.length ? browsing ? workspaceBrowseId : workspace.activeId : null };
  }, [browsing, dom, workspace.activeId, workspace.tabs]);
  useLayoutEffect(() => { onHeaderChange(header); }, [header, onHeaderChange]);
  useLayoutEffect(() => () => onHeaderChange(undefined), [onHeaderChange]);
  useLayoutEffect(() => {
    if (presented && tree && focusCatalog.current) {
      focusCatalog.current = false;
      focusCatalogToolbar(catalog.current);
    }
    const path = focusRequestedFile.current;
    if (!presented || !path || workspace.activeId !== path) return;
    const tab = document.getElementById(`${dom}-${encodeURIComponent(path)}-tab`);
    if (tab?.getAttribute('aria-selected') !== 'true' || tab.closest('[hidden], [inert]')) return;
    focusRequestedFile.current = undefined;
    tab.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (!presented || !applyingRequest) return;
    const reveal = requestedAction === 'reveal' ? incomingFile?.path : undefined;
    const mode = requestedAction === 'reading' || requestedAction === 'highlighted' || requestedAction === 'plain'
      ? requestedAction : undefined;
    const tab: FileTab | undefined = incomingArtifact
      ? { id: `artifact:${incomingArtifact.id}`, artifact: incomingArtifact }
      : incomingFile && !reveal
        ? { id: incomingFile.path, entry: incomingFile, ...(isWorkspaceFileLine(requestedLine) && { location: { line: requestedLine } }),
          ...(mode && { requestedMode: { mode } }) }
        : undefined;
    const frame = requestAnimationFrame(() => {
      setHandledRequest(incomingRequest);
      setEditRequest(tab && typeof requestedAction === 'object' ? { path: tab.id, identity: requestedAction.editIdentity } : undefined);
      const current = captureCatalogScroll(liveWorkspace.current, catalogScroll.current);
      const target = reveal ? { ...current, folder: reveal.split('/').slice(0, -1).join('/'), activeId: null, treeVisible: true,
        catalog: defaultWorkspaceCatalog }
        : tab ? { ...current, tabs: openFileTab(current.tabs, tab), activeId: tab.id,
          treeVisible: !narrow && current.activeId !== null && current.treeVisible }
        : { ...current, folder: '', activeId: null, treeVisible: true, catalog: defaultWorkspaceCatalog };
      const restored = changeWorkspaceNavigation(current, target, Boolean(tab));
      const next = narrow && tab ? { ...restored, treeVisible: false } : restored;
      if (tab) focusRequestedFile.current = tab.id;
      else if (!reveal) focusCatalog.current = true;
      catalogScroll.current = undefined;
      liveWorkspace.current = next;
      setWorkspace(next);
      storeWorkspace(layoutKey, next);
      setSelectionEpoch(value => value + 1);
      if (reveal) setRevealed(previous => ({ path: reveal, version: previous.version + 1 }));
    });
    return () => cancelAnimationFrame(frame);
  }, [applyingRequest, incomingArtifact, incomingFile, incomingRequest, layoutKey, narrow, presented, requestedAction, requestedLine]);
  const domId = (tab: FileTab) => `${dom}-${encodeURIComponent(tab.id)}`;
  const update = (target: WorkspaceView, restore = true) => {
    const current = captureCatalogScroll(liveWorkspace.current, catalogScroll.current);
    const restored = changeWorkspaceNavigation(current, target, restore);
    let next = narrow && target.activeId !== null && target.activeId !== current.activeId
      ? { ...restored, treeVisible: false } : restored;
    if (next.activeId !== current.activeId) {
      catalogScroll.current = undefined;
      setSelectionEpoch(value => value + 1);
    } else if (next.folder !== current.folder || next.catalog.text !== current.catalog.text || next.catalog.filter !== current.catalog.filter) {
      catalogScroll.current = undefined;
      next = { ...next, catalog: { ...next.catalog, scrollTop: 0 } };
    }
    liveWorkspace.current = next;
    setWorkspace(next);
    storeWorkspace(layoutKey, next);
  };

  function browse(path: string) {
    update({ ...workspace, folder: path, treeVisible: true, catalog: defaultWorkspaceCatalog });
  }
  function revealFile(path: string) {
    if (!relativePath(path)) return;
    update({ ...workspace, folder: path.split('/').slice(0, -1).join('/'), activeId: null, treeVisible: true,
      catalog: defaultWorkspaceCatalog }, false);
    setRevealed(previous => ({ path, version: previous.version + 1 }));
  }
  function openFile(entry: ChatFileEntry) {
    const id = entry.path;
    const tabs = workspace.tabs.some(tab => tab.id === id) ? workspace.tabs : [...workspace.tabs, { id, entry }];
    const treeVisible = !narrow && workspace.activeId !== null && tree;
    if (!treeVisible) focusRequestedFile.current = id;
    update({ ...workspace, tabs, activeId: id, treeVisible });
  }
  function openLinkedFile(target: WorkspaceFileTarget) {
    if (!presented || !relativePath(target.path)) return;
    const location = isWorkspaceFileLine(target.line) ? { line: target.line } : undefined;
    const tabs = openFileTab(workspace.tabs, { id: target.path, location,
      entry: { path: target.path, name: target.path.split('/').at(-1)!, kind: 'file' } });
    focusRequestedFile.current = target.path;
    update({ ...workspace, tabs, activeId: target.path, treeVisible: !narrow && workspace.activeId !== null && tree });
  }
  function openArtifact(artifact: ChatArtifactReference) {
    const id = `artifact:${artifact.id}`;
    const tabs = workspace.tabs.some(tab => tab.id === id) ? workspace.tabs : [...workspace.tabs, { id, artifact }];
    const treeVisible = !narrow && workspace.activeId !== null && tree;
    if (!treeVisible) focusRequestedFile.current = id;
    update({ ...workspace, tabs, activeId: id, treeVisible });
  }
  function revealArtifact(artifactId: string) {
    update({ ...workspace, folder: '', activeId: null, treeVisible: true,
      catalog: { ...defaultWorkspaceCatalog, filter: 'artifact' } }, false);
    setRevealed(previous => ({ artifactId, version: previous.version + 1 }));
  }
  function removeFile(id: string, keepDraft = false) {
    const current = liveWorkspace.current;
    const index = current.tabs.findIndex(tab => tab.id === id);
    if (index < 0) return false;
    const tabs = current.tabs.filter(tab => tab.id !== id);
    const activeId = current.activeId === id ? (tabs[index] ?? tabs[index - 1])?.id ?? null : current.activeId;
    if (activeId === null && tabs.length) focusCatalog.current = true;
    update({ ...current, tabs, activeId, treeVisible: activeId === null || current.treeVisible });
    setEditRequest(previous => previous?.path === id ? undefined : previous);
    if (!keepDraft) retainChatFileDraft(chatFileDraftKey(scope, principal, instance, id));
    setDirty(previous => new Set([...previous].filter(path => path !== id)));
    return true;
  }
  function needsPresentation(id: string) {
    return dirty.has(id) || Boolean(readChatFileDraft(chatFileDraftKey(scope, principal, instance, id)));
  }
  function closeFile(id: string) {
    const current = liveWorkspace.current;
    const tab = current.tabs.find(tab => tab.id === id);
    if (!tab || pendingClose.current || editors.current.get(id)?.busy()) return false;
    if (!needsPresentation(id)) return removeFile(id);
    if (!presented) return false;
    if (current.activeId !== id || narrow && current.treeVisible) {
      update({ ...current, activeId: id, treeVisible: !narrow && current.treeVisible });
    }
    return new Promise<boolean>(resolve => {
      pendingClose.current = { tab, resolve, saving: false };
      setCloseCanSave(Boolean(editors.current.get(tab.id)?.canSave()));
      setCloseTarget(tab);
    });
  }
  function selectHostedTab(id: string) {
    const current = liveWorkspace.current;
    if (id === workspaceBrowseId) {
      focusCatalog.current = true;
      update({ ...current, activeId: null, treeVisible: true });
    } else if (current.tabs.some(tab => tab.id === id)) {
      update({ ...current, activeId: id, treeVisible: !narrow && current.activeId !== null && current.treeVisible });
    }
  }
  useImperativeHandle(headerActions, () => ({
    select: selectHostedTab,
    close: id => {
      if (id !== workspaceBrowseId) return closeFile(id);
      const last = liveWorkspace.current.tabs.at(-1);
      if (!last) return false;
      selectHostedTab(last.id);
      return true;
    },
    needsPresentation,
    empty: () => !liveWorkspace.current.tabs.length,
    reorder: (source, target, side) => {
      const current = liveWorkspace.current;
      const selected = current.tabs.find(tab => tab.id === source);
      const remaining = current.tabs.filter(tab => tab.id !== source);
      const index = remaining.findIndex(tab => tab.id === target);
      if (!selected || index < 0) return;
      remaining.splice(index + (side === 'after' ? 1 : 0), 0, selected);
      update({ ...current, tabs: remaining });
    },
  }));
  async function decideClose(choice: 'save' | 'keep' | 'discard' | 'cancel') {
    const request = pendingClose.current;
    if (!request || request.saving) return;
    const editor = editors.current.get(request.tab.id);
    if (choice !== 'cancel' && editor?.busy()) return;
    let close = choice === 'discard' || choice === 'keep';
    if (choice === 'save') {
      if (!editor?.canSave()) { setCloseCanSave(false); return; }
      request.saving = true;
      setClosingSave(true);
      close = await editor.save();
      if (pendingClose.current !== request) return;
      if (!close) toast.info('El archivo sigue abierto. Comprueba el estado de la edición.');
    }
    pendingClose.current = undefined;
    const removed = close && removeFile(request.tab.id, choice === 'keep');
    setClosingSave(false);
    setCloseTarget(undefined);
    request.resolve(removed);
  }

  const closeHostedTabs = useEffectEvent(async (request: WorkspaceCloseRequest, interrupted: AbortSignal) => {
    const original = [...liveWorkspace.current.tabs];
    for (const tab of original) {
      if (request.signal.aborted || interrupted.aborted) return request.complete(null);
      const current = liveWorkspace.current.tabs.find(row => row.id === tab.id);
      if (current && (current !== tab || !await closeFile(tab.id))) return request.complete(null);
    }
    const stillEmpty = () => !request.signal.aborted && !interrupted.aborted && !liveWorkspace.current.tabs.length;
    request.complete(stillEmpty() ? stillEmpty : null);
  });
  useEffect(() => {
    if (!presented || !closeRequest || closeRequest.signal.aborted) return;
    const run = new AbortController();
    queueMicrotask(() => {
      if (!run.signal.aborted && !closeRequest.signal.aborted) {
        void closeHostedTabs(closeRequest, run.signal).catch(() => closeRequest.complete(null));
      }
    });
    return () => run.abort();
  }, [closeRequest, presented]);

  return <div className="chat-session-workspace">
    {narrow && workspace.tabs.length > 0 && <div className="chat-session-workspace__tabs">
      <button type="button" className="btn" aria-pressed={tree} aria-label="Explorador"
        onClick={() => tree ? selectHostedTab(workspace.tabs.at(-1)!.id) : selectHostedTab(workspaceBrowseId)}>
        <PanelLeft size={16} aria-hidden="true" />
      </button>
    </div>}
    <div className="chat-session-workspace__content">
      <div ref={catalog} hidden={!tree} className="chat-session-workspace__catalog" id={`${dom}-browse`}
        role={header.activeId === workspaceBrowseId ? 'tabpanel' : undefined}
        aria-labelledby={header.activeId === workspaceBrowseId ? `${dom}-browse-tab` : undefined}>
        <WorkspaceCatalog narrow={narrow} key={JSON.stringify([revealed.version, workspace.activeId])}
          scope={scope} presented={presented && tree && !applyingRequest} accessEpoch={presentationEpoch}
          path={workspace.folder} reveal={revealed.path} revealArtifact={revealed.artifactId} onBrowsePath={browse}
          view={workspace.catalog} onViewChange={catalog => update({ ...liveWorkspace.current, catalog })}
          onScrollChange={top => { catalogScroll.current = { activeId: workspace.activeId, folder: workspace.folder, top }; }}
          openFile={openFile} openArtifact={openArtifact} selected={workspace.activeId ?? revealed.path} searchRequest={searchRequest} />
      </div>
      {workspace.tabs.map(tab => {
        const visible = workspace.activeId === tab.id && (!narrow || !tree);
        return <div className="chat-session-workspace__reader" key={tab.id} hidden={!visible} inert={!visible || !presented || applyingRequest}
          role="tabpanel" id={`${domId(tab)}-file`} aria-labelledby={`${domId(tab)}-tab`}>
          <ChatSidebarFileView scope={scope} path={'entry' in tab ? tab.entry.path : tab.id} artifact={'artifact' in tab ? tab.artifact : undefined}
            location={'entry' in tab && isWorkspaceFileLine(tab.location?.line) ? tab.location : undefined} openLinkedFile={openLinkedFile}
            requestedMode={'entry' in tab ? tab.requestedMode : undefined}
            editRequest={editRequest?.path === tab.id ? editRequest : undefined}
            principal={principal} instance={instance} presented={presented && visible && !applyingRequest} narrow={narrow}
            workspaceNavigation={!narrow ? {
              treeVisible: tree,
              toggleTree: () => update({ ...workspace, treeVisible: !tree }),
              findFiles: () => { update({ ...workspace, treeVisible: true }); setSearchRequest(value => value + 1); },
            } : undefined}
            mobileWrap={mobileWrap} onMobileWrapChange={next => {
              saveChatFileWrap(principal, next);
              setMobileWrap(next);
            }}
            accessEpoch={`${presentationEpoch}:${selectionEpoch}`} reveal={browse}
            revealFile={'artifact' in tab ? () => revealArtifact(tab.artifact.id) : revealFile} attach={onAttach}
            closeHandle={editor => {
              if (editor) {
                editors.current.set(tab.id, editor);
                if (pendingClose.current?.tab.id === tab.id) setCloseCanSave(editor.canSave());
              } else editors.current.delete(tab.id);
            }}
            dirtyChanged={value => setDirty(previous => {
              const next = new Set(previous);
              if (value) next.add(tab.id);
              else next.delete(tab.id);
              return next;
            })} />
        </div>;
      })}
    </div>
    <Dialog open={Boolean(presented && closeTarget)} onOpenChange={open => { if (!open) void decideClose('cancel'); }}>
      <DialogContent onEscapeKeyDown={event => { if (closingSave) event.preventDefault(); }}
        onOpenAutoFocus={event => { event.preventDefault(); cancelClose.current?.focus(); }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (!presented) return;
          const target = liveWorkspace.current.tabs.find(tab => tab.id === liveWorkspace.current.activeId);
          if (target) document.getElementById(`${domId(target)}-tab`)?.focus({ preventScroll: true });
          else focusCatalogToolbar(catalog.current);
        }}>
        <DialogTitle>Cerrar archivo con cambios</DialogTitle>
        <DialogDescription>«{closeTarget ? fileTabName(closeTarget) : ''}» tiene cambios sin guardar.
          {!closeCanSave && !closingSave && ' Puedes conservar el borrador o volver al archivo para revisar el estado.'}
        </DialogDescription>
        <div className="flex flex-wrap justify-end gap-2">
          <Button ref={cancelClose} type="button" variant="outline" disabled={closingSave} onClick={() => void decideClose('cancel')}>Cancelar</Button>
          <Button type="button" variant="outline" disabled={closingSave} onClick={() => void decideClose('keep')}>Conservar borrador</Button>
          <Button type="button" variant="ghost" disabled={closingSave} onClick={() => void decideClose('discard')}>Descartar</Button>
          <Button type="button" disabled={closingSave || !closeCanSave} onClick={() => void decideClose('save')}>{closingSave ? 'Guardando…' : 'Guardar'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}
