/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-sidebar-file-view.tsx, chat-sidebar-file-chrome.tsx,
 * chat-file-reader-controls.ts and chat-sidebar-attachment.tsx.
 */
import { ArrowDown, ArrowUp, Check, ChevronDown, Code, Copy, Download, Eye, FileText, FolderSearch, MoreHorizontal, PanelLeft, Paperclip, Pencil, Search, WrapText, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { toast } from 'sonner';
import MarkdownRenderer from '@/components/markdown/MarkdownRenderer';
import { ApiError } from '@/services/api';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { chatFileImageSource, downloadChatArtifact, downloadChatFile, readChatArtifact, readChatFile, saveChatFile, saveChatFileDownload,
  type ChatArtifactReference, type ChatFilePreview, type ChatFileScope } from '@/services/openclaw-chat-files.service';
import { useAuthStore } from '@/stores/auth.store';
import { WorkspaceBreadcrumb } from './chat-session-workspace-breadcrumb';
import { chatFileDraftKey, readChatFileDraft, retainChatFileDraft, type ChatFileDraft, type ChatFileWriteState } from './chat-file-drafts';
import { computeChatFileMatches } from './chat-file-reader';
import type { WorkspaceFileLocation, WorkspaceFileTarget } from './chat-workspace-file-link';
import { WorkspaceMarkdownContext, documentMarkdownComponents } from './chat-workspace-markdown-link';
import { chatWorkspaceMarkdownPlugins, workspaceMarkdownHref } from './chat-workspace-file-link-markdown';
import './chat-session-workspace.css';

export type ChatFileCloseHandle = { busy(): boolean; canSave(): boolean; save(): Promise<boolean> };
export type ChatFileReaderMode = 'reading' | 'highlighted' | 'plain';

type FileViewProps = {
  scope: ChatFileScope;
  path: string;
  artifact?: ChatArtifactReference;
  location?: WorkspaceFileLocation;
  requestedMode?: { mode: ChatFileReaderMode };
  editRequest?: { identity: string };
  openLinkedFile?: (target: WorkspaceFileTarget) => void;
  principal?: string;
  instance?: string;
  presented: boolean;
  narrow?: boolean;
  workspaceNavigation?: { treeVisible: boolean; toggleTree(): void; findFiles(): void };
  mobileWrap?: boolean;
  onMobileWrapChange?: (value: boolean) => void;
  accessEpoch?: string;
  reveal: (path: string) => void;
  revealFile: (path: string) => void;
  attach?: (file: ChatFilePreview, signal: AbortSignal) => Promise<void>;
  dirtyChanged?: (dirty: boolean) => void;
  closeHandle?: Ref<ChatFileCloseHandle>;
};

type ReadResult = { key: string; file?: ChatFilePreview; error?: string };
type FileAction = 'mode' | 'find' | 'wrap' | 'highlight' | 'edit' | 'download' | 'attach' | 'reveal' | 'copy-path' | 'copy-content';
type FileActionEntry = { id: FileAction | ChatFileReaderMode; label: string; icon: typeof MoreHorizontal;
  pressed?: boolean; disabled?: boolean; radio?: boolean };
const fileReadingModes = [
  { id: 'reading', label: 'Vista previa', icon: Eye },
  { id: 'highlighted', label: 'Código fuente con resaltado', icon: Code },
  { id: 'plain', label: 'Código fuente sin resaltado', icon: FileText },
] as const;
const compactActionOrder: readonly FileAction[] =
  ['attach', 'mode', 'highlight', 'wrap', 'edit', 'find', 'copy-path', 'reveal', 'copy-content', 'download'];
const ChatWorkspaceSourceEditor = lazy(() => import('./chat-workspace-source-editor'));
const ChatHtmlPreview = lazy(() => import('./chat-html-preview'));
const ChatPdfPreview = lazy(() => import('./chat-sidebar-pdf-preview'));
const AttachmentPlayback = lazy(() => import('./chat-attachment-playback').then(module => ({ default: module.ChatAttachmentPlayback })));
const fileUnavailable = 'El archivo ya no está disponible para esta sesión.';
const fileAccessLost = (error: unknown) => error instanceof ApiError &&
  ([401, 403, 404, 410].includes(error.status ?? 0) ||
    error.code === 'NATIVE_FILE_SESSION_CHANGED' || error.code === 'NATIVE_FILE_TARGET_CHANGED');
const readAccessLost = (error: unknown) => fileAccessLost(error) || error instanceof ApiError && error.status === 409;
const matchesEdit = (file: ChatFilePreview | undefined, draft: ChatFileDraft) =>
  Boolean(file?.edit_revision && file.edit_identity && file.edit_identity === draft.identity);

export function ChatSidebarFileView(props: FileViewProps) {
  const key = chatFileDraftKey(props.scope, props.principal ?? '', props.instance, props.path);
  return <FileForPath key={key} draftKey={props.principal && !props.artifact ? key : undefined} {...props} />;
}

function FileForPath({ scope, path, artifact, location, requestedMode, editRequest, openLinkedFile, principal, presented, narrow = false, workspaceNavigation, mobileWrap = false,
  onMobileWrapChange, accessEpoch, reveal, revealFile, attach, dirtyChanged, closeHandle, draftKey }:
  FileViewProps & { draftKey?: string }) {
  const { conversationId, sessionId } = scope;
  const [readEpoch, setReadEpoch] = useState(0);
  const [read, setRead] = useState<ReadResult>();
  const [readerMode, setReaderMode] = useState<{ location?: WorkspaceFileLocation; request: typeof requestedMode; source: boolean; highlight: boolean }>();
  const [desktopWrap, setDesktopWrap] = useState<boolean>();
  const { source, highlight } = readerMode && readerMode.location === location && readerMode.request === requestedMode
    ? readerMode : { source: requestedMode ? requestedMode.mode !== 'reading' : Boolean(location), highlight: requestedMode?.mode !== 'plain' };
  const [find, setFind] = useState<{ request: typeof requestedMode }>();
  const findOpen = Boolean(find && find.request === requestedMode);
  const [query, setQuery] = useState('');
  const [matchIndex, setMatchIndex] = useState(0);
  const [draft, setDraft] = useState(() => draftKey ? readChatFileDraft(draftKey)?.draft : undefined);
  const [write, setWrite] = useState<ChatFileWriteState | undefined>(() => draftKey ? readChatFileDraft(draftKey)?.write : undefined);
  const [comparison, setComparison] = useState<{ key: string; file: ChatFilePreview } |
    { key: string; issue: 'unavailable' }>();
  const operation = useRef<AbortController | undefined>(undefined);
  const findField = useRef<HTMLInputElement>(null);
  const findRegion = useRef<HTMLDivElement>(null);
  const findAction = useRef<HTMLButtonElement>(null);
  const findReturn = useRef<HTMLElement | null>(null);
  const compactActions = useRef<HTMLButtonElement>(null);
  const findFromMenu = useRef(false);
  const readerBody = useRef<HTMLDivElement>(null);
  const activeMatch = useRef<HTMLElement>(null);
  const transfer = useRef<AbortController | undefined>(undefined);
  const pendingAttachment = useRef<AbortController | undefined>(undefined);
  const [attaching, setAttaching] = useState(false);
  const updateEditState = (next?: ChatFileDraft, state?: ChatFileWriteState) => {
    const { user, sessionGeneration } = useAuthStore.getState();
    if (draftKey && `${user?.id ?? ''}:${sessionGeneration}` === principal) retainChatFileDraft(draftKey, next, state);
    setDraft(next);
    setWrite(state);
    dirtyChanged?.(Boolean(next && next.content !== next.original));
  };
  const artifactId = artifact?.id;
  const key = JSON.stringify([conversationId, sessionId, path, readEpoch, accessEpoch]);
  const handledEdit = useRef<typeof editRequest>(undefined);
  const [editDenied, setEditDenied] = useState<typeof editRequest>();
  const enterRequestedEdit = useEffectEvent((file: ChatFilePreview, request: typeof editRequest) => {
    if (!presented || !request || request !== editRequest || handledEdit.current === request) return;
    handledEdit.current = request;
    if (!file.edit_revision || !file.edit_identity || file.edit_identity !== request.identity ||
        file.content_encoding !== 'utf8' || file.content === undefined) {
      setEditDenied(request);
      return;
    }
    if (!draft) updateEditState({ content: file.content, original: file.content,
      revision: file.edit_revision, identity: file.edit_identity });
  });

  useEffect(() => {
    if (!presented) return;
    const operation = new AbortController();
    queueMicrotask(() => {
      if (operation.signal.aborted) return;
      const read = artifactId ? readChatArtifact({ conversationId, sessionId }, artifactId, operation.signal)
        : readChatFile({ conversationId, sessionId }, path, operation.signal);
      void read.then(file => {
        if (!operation.signal.aborted) {
          setRead({ key, file });
          enterRequestedEdit(file, editRequest);
        }
      }).catch((error: unknown) => {
        if (operation.signal.aborted) return;
        setRead({ key, error: readAccessLost(error) ? fileUnavailable : 'No se pudo leer el archivo.' });
      });
    });
    return () => operation.abort();
  }, [artifactId, conversationId, editRequest, key, path, presented, sessionId]);
  useEffect(() => () => {
    operation.current?.abort();
  }, []);
  useEffect(() => () => {
    pendingAttachment.current?.abort();
    transfer.current?.abort();
  }, [key, presented]);
  const closeFind = useCallback((restoreFocus: boolean) => {
    const previous = findReturn.current;
    findReturn.current = null;
    setFind(undefined);
    setQuery('');
    setMatchIndex(0);
    if (restoreFocus) requestAnimationFrame(() => {
      const target = [previous, findAction.current, compactActions.current].find(element =>
        element?.getClientRects().length && !element.closest('[inert], [hidden]'));
      target?.focus({ preventScroll: true });
    });
  }, []);
  useEffect(() => {
    if (!findOpen || !presented) return;
    const focus = requestAnimationFrame(() => findField.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(focus);
  }, [findOpen, presented]);
  useEffect(() => {
    if (!narrow || !findOpen || !presented) return;
    const outside = (event: PointerEvent) => {
      if (findRegion.current?.getClientRects().length && !event.composedPath().includes(findRegion.current)) closeFind(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [closeFind, findOpen, narrow, presented]);

  const ready = presented && read?.key === key ? read : undefined;
  const file = ready?.file;
  const canEditDraft = draft && matchesEdit(file, draft);
  const draftBindingLost = draft && file && !canEditDraft;
  const markUnavailable = useCallback(() => {
    pendingAttachment.current?.abort();
    transfer.current?.abort();
    setComparison(undefined);
    setRead({ key, error: fileUnavailable });
  }, [key]);
  const attachmentKind = artifactId && file?.downloadable
    ? file.mime_type?.startsWith('audio/') ? 'audio' : file.mime_type?.startsWith('video/') ? 'video' : undefined
    : undefined;
  const image = chatFileImageSource(file);
  const text = file?.content_encoding === 'utf8' ? file.content : undefined;
  const fileLabel = artifact ? file?.name ?? artifact.name : path;
  const pdf = file && file.downloadable !== false && (file.mime_type === 'application/pdf' ||
    (!file.mime_type || file.mime_type === 'application/octet-stream') && /\.pdf$/iu.test(fileLabel));
  const markdown = text !== undefined && (file?.mime_type === 'text/markdown' || /\.(?:md|markdown|mkd)$/iu.test(fileLabel));
  const html = text !== undefined && (file?.mime_type === 'text/html' || /\.html?$/iu.test(fileLabel));
  const formatted = markdown || html;
  const wrap = narrow ? mobileWrap : desktopWrap ?? (!formatted && file?.mime_type !== 'image/svg+xml');
  const textSource = text !== undefined && (!formatted || source || findOpen);
  const searchableText = draft ? canEditDraft ? draft.content : undefined : text;
  const matches = useMemo(() => findOpen && searchableText !== undefined ? computeChatFileMatches(searchableText, query) : [],
    [findOpen, query, searchableText]);
  const activeIndex = Math.min(matchIndex, Math.max(0, matches.length - 1));
  const match = matches[activeIndex];
  const activeMatchStart = match?.start;
  useEffect(() => {
    const mark = activeMatch.current;
    const body = readerBody.current;
    if (activeMatchStart === undefined || !presented || !mark || !body) return;
    const markRect = mark.getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();
    if (markRect.top < bodyRect.top) body.scrollTop += markRect.top - bodyRect.top;
    else if (markRect.bottom > bodyRect.bottom) body.scrollTop += markRect.bottom - bodyRect.bottom;
  }, [activeMatchStart, presented]);

  const revisionChanged = Boolean(canEditDraft && file?.edit_revision !== draft?.revision &&
    write !== 'saving' && write !== 'uncertain');
  const writeStatus = revisionChanged ? 'conflict' : write;
  const currentComparison = comparison?.key === key ? comparison : undefined;
  const compared = currentComparison
    ? 'file' in currentComparison ? currentComparison.file : undefined
    : revisionChanged ? file : undefined;
  const comparisonMessage = compared ? compared.content === draft?.content
    ? 'La última lectura contiene tu edición. El recibo original sigue sin confirmarse.'
    : 'El contenido actual es distinto de tu edición.'
    : currentComparison ? 'No se pudo comprobar el archivo.' : undefined;
  const canOverwrite = Boolean(writeStatus === 'conflict' && compared?.edit_identity && compared.edit_identity === draft?.identity &&
    compared.edit_revision && compared.content !== draft?.content);
  const canSaveDraft = Boolean(draft && canEditDraft && presented && draft.content !== draft.original &&
    writeStatus !== 'saving' && writeStatus !== 'conflict' && writeStatus !== 'uncertain');
  const canSave = () => canSaveDraft && !operation.current;
  const save = async (overwrite = false) => {
    if (!draft || !canEditDraft || !presented ||
        write === 'uncertain' || operation.current ||
        (overwrite ? !canOverwrite : !canSave())) return false;
    const revision = overwrite ? compared?.edit_revision : draft.revision;
    if (!revision || overwrite && !window.confirm('¿Guardar tu edición sobre la versión que acabas de consultar?')) return false;
    const request = new AbortController();
    operation.current = request;
    updateEditState(draft, 'saving');
    setComparison(undefined);
    try {
      const saved = await saveChatFile(scope, { path, revision, content: draft.content }, request.signal);
      if (request.signal.aborted) return false;
      setRead(current => current?.key === key && current.file && current.file.edit_identity === draft.identity
        ? { key, file: { ...current.file, content: draft.content, edit_revision: saved.revision } } : current);
      updateEditState();
      return true;
    } catch (error) {
      if (request.signal.aborted) return false;
      if (fileAccessLost(error)) markUnavailable();
      updateEditState(draft, error instanceof ApiError && error.status === 409 ? 'conflict' :
        error instanceof ApiError && error.status && error.status < 500 ? 'failed' : 'uncertain');
      return false;
    } finally {
      if (operation.current === request) operation.current = undefined;
    }
  };
  useImperativeHandle(closeHandle, () => ({ busy: () => Boolean(operation.current), canSave, save: () => save() }));

  const download = async () => {
    if (!presented || transfer.current) return;
    const request = new AbortController();
    transfer.current = request;
    try {
      const { blob } = artifactId ? await downloadChatArtifact(scope, artifactId, request.signal) : await downloadChatFile(scope, path, request.signal);
      request.signal.throwIfAborted();
      saveChatFileDownload(blob, file?.name ?? path.split('/').at(-1) ?? 'archivo');
    } catch (error) {
      if (request.signal.aborted) return;
      if (readAccessLost(error)) markUnavailable();
      else toast.error('No se pudo descargar el archivo.');
    } finally {
      if (transfer.current === request) transfer.current = undefined;
    }
  };

  const reconcileWrite = async () => {
    if (!draft || !presented || operation.current) return;
    const request = new AbortController();
    operation.current = request;
    try {
      const fresh = await readChatFile(scope, path, request.signal);
      if (!request.signal.aborted) {
        if (matchesEdit(fresh, draft)) setComparison({ key, file: fresh });
        else {
          setComparison(undefined);
          setRead({ key, file: fresh });
        }
      }
    } catch (error) {
      if (!request.signal.aborted) {
        const denied = readAccessLost(error);
        if (denied) setRead({ key, error: fileUnavailable });
        setComparison(denied ? undefined : { key, issue: 'unavailable' });
      }
    } finally {
      if (operation.current === request) operation.current = undefined;
    }
  };

  const copy = (value: string) => void navigator.clipboard.writeText(value)
    .then(() => toast.success('Copiado.')).catch(() => toast.error('No se pudo copiar.'));
  const edit = () => {
    if (!file?.edit_revision || !file.edit_identity || text === undefined) return;
    updateEditState({ content: text, original: text, revision: file.edit_revision, identity: file.edit_identity });
    setComparison(undefined);
  };
  const attachFile = useCallback((file: ChatFilePreview) => {
    if (!attach || !presented || pendingAttachment.current) return;
    const request = new AbortController();
    pendingAttachment.current = request;
    setAttaching(true);
    void attach(file, request.signal).catch(error => {
      if (request.signal.aborted) return;
      if (readAccessLost(error)) markUnavailable();
      else toast.error('No se pudo adjuntar el archivo.');
    }).finally(() => {
      if (pendingAttachment.current === request) {
        pendingAttachment.current = undefined;
        setAttaching(false);
      }
    });
  }, [attach, markUnavailable, presented]);
  const readingMode = source || findOpen ? highlight ? 'highlighted' : 'plain' : 'reading';
  const currentReadingMode = fileReadingModes.find(mode => mode.id === readingMode)!;
  const modeOptions = fileReadingModes.map(mode => ({
    ...mode, radio: true, pressed: mode.id === readingMode, disabled: Boolean(draft),
  }));
  const actions: (FileActionEntry & { id: FileAction })[] = file ? [
    ...(formatted ? [{ id: 'mode' as const, label: source || findOpen ? 'Vista previa' : 'Fuente', icon: source || findOpen ? FileText : Code,
      pressed: source || findOpen, disabled: Boolean(draft) }] : []),
    ...(searchableText !== undefined ? [{ id: 'find' as const, label: 'Buscar', icon: Search, pressed: findOpen }] : []),
    ...(text !== undefined ? [{ id: 'wrap' as const, label: 'Ajustar líneas', icon: WrapText, pressed: wrap,
      disabled: !textSource && !canEditDraft }] : []),
    ...(textSource ? [{ id: 'highlight' as const, label: 'Resaltado de sintaxis', icon: Code, pressed: highlight,
      disabled: findOpen || Boolean(draft) }] : []),
    ...(file.edit_revision && file.edit_identity && !draft && text !== undefined ? [{ id: 'edit' as const, label: 'Editar', icon: Pencil }] : []),
    ...(file.downloadable !== false ? [{ id: 'download' as const, label: 'Descargar', icon: Download }] : []),
    ...(attach && file.downloadable !== false ? [{ id: 'attach' as const, label: 'Adjuntar', icon: Paperclip, disabled: attaching }] : []),
    { id: 'reveal', label: 'Mostrar en el explorador', icon: FolderSearch },
    ...(!artifact ? [{ id: 'copy-path' as const, label: 'Copiar ruta', icon: Copy }] : []),
    ...(text !== undefined ? [{ id: 'copy-content' as const, label: 'Copiar contenido', icon: Copy }] : []),
  ] : [];
  const mobileReadingActions = draft ? [] : (['mode', 'edit', 'find'] as const)
    .map(id => actions.find(action => action.id === id)).filter(action => action !== undefined);
  const compactMenuActions = compactActionOrder.flatMap<FileActionEntry>(id => {
    if (markdown && id === 'mode') return modeOptions;
    if (markdown && id === 'highlight' || !narrow && id === 'download') return [];
    const action = actions.find(entry => entry.id === id);
    return action ? [action] : [];
  });
  function run(id: FileActionEntry['id']) {
    switch (id) {
      case 'mode': setReaderMode({ location, request: requestedMode, source: !(source || findOpen), highlight }); closeFind(false); break;
      case 'reading':
      case 'highlighted':
      case 'plain':
        setReaderMode({ location, request: requestedMode, source: id !== 'reading', highlight: id === 'reading' ? highlight : id === 'highlighted' });
        closeFind(false);
        break;
      case 'find':
        if (findOpen) closeFind(true);
        else { setQuery(''); setMatchIndex(0); setFind({ request: requestedMode }); }
        break;
      case 'wrap':
        if (narrow) onMobileWrapChange?.(!wrap);
        else setDesktopWrap(!wrap);
        break;
      case 'highlight': setReaderMode({ location, request: requestedMode, source, highlight: !highlight }); break;
      case 'edit': edit(); break;
      case 'download': void download(); break;
      case 'attach': if (file) attachFile(file); break;
      case 'reveal': revealFile(path); break;
      case 'copy-path': copy(path); break;
      case 'copy-content': if (text !== undefined) copy(canEditDraft ? draft?.content ?? text : text); break;
    }
  }
  const menuAction = ({ id, label, icon: Icon, pressed, disabled, radio }: FileActionEntry) =>
    <DropdownMenuItem key={id} disabled={disabled} role={radio ? 'menuitemradio' : pressed !== undefined ? 'menuitemcheckbox' : 'menuitem'}
      aria-checked={pressed} onSelect={() => {
        if (id === 'find' && !findOpen) findFromMenu.current = true;
        run(id);
      }}>
      <Icon size={15} aria-hidden="true" />{label}{radio && pressed && <Check size={14} aria-hidden="true" className="ms-auto" />}
    </DropdownMenuItem>;
  return <section className="chat-workspace-file" aria-label={file?.name ?? artifact?.name ?? path.split('/').at(-1)}
    onKeyDownCapture={event => {
      if (!presented || searchableText === undefined || !event.currentTarget.contains(event.target as Node) ||
          event.defaultPrevented || event.nativeEvent.isComposing ||
          event.keyCode === 229 || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey ||
          event.key.toLowerCase() !== 'f') return;
      event.preventDefault();
      event.stopPropagation();
      if (findOpen) findField.current?.focus({ preventScroll: true });
      else {
        findReturn.current = event.target instanceof HTMLElement ? event.target : null;
        run('find');
      }
    }}>
    <header className="chat-workspace-file__chrome">
      {workspaceNavigation && <div className="chat-workspace-file__actions chat-workspace-file__navigation">
        <button type="button" aria-label="Explorador" title="Explorador" aria-pressed={workspaceNavigation.treeVisible}
          onClick={workspaceNavigation.toggleTree}><PanelLeft size={15} aria-hidden="true" /></button>
        <button type="button" aria-label="Buscar archivos del proyecto" title="Buscar archivos del proyecto"
          onClick={workspaceNavigation.findFiles}><Search size={15} aria-hidden="true" /></button>
      </div>}
      {artifact ? <div className="chat-workspace-breadcrumb"><button type="button" onClick={() => revealFile(path)}>Archivos de la sesión</button><span>{fileLabel}</span></div>
        : <WorkspaceBreadcrumb path={path} rootLabel={narrow ? 'Archivos' : 'Raíz'} onBrowsePath={reveal} />}
      {file && <div className="chat-workspace-file__actions chat-workspace-file__actions--compact">
        {!narrow && file.downloadable !== false && <button type="button" aria-label="Descargar" title="Descargar"
          onClick={() => run('download')}><Download size={15} aria-hidden="true" /></button>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button ref={compactActions} type="button" aria-label="Acciones del archivo"><MoreHorizontal size={16} aria-hidden="true" /></button></DropdownMenuTrigger>
          <DropdownMenuContent aria-label="Acciones del archivo" align="end" onCloseAutoFocus={event => {
            if (!findFromMenu.current) return;
            findFromMenu.current = false;
            event.preventDefault();
            requestAnimationFrame(() => findField.current?.focus({ preventScroll: true }));
          }}>
            {compactMenuActions.map(menuAction)}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>}
    </header>
    {!ready && <p role="status">Cargando archivo…</p>}
    {ready?.error && <p role="alert">{ready.error} <button type="button" className="btn" onClick={() => setReadEpoch(value => value + 1)}>Volver a intentar</button></p>}
    {file && !narrow && <div className="chat-workspace-file__actions chat-workspace-file__actions--wide" role="group" aria-label="Acciones del archivo">
      {markdown && <DropdownMenu>
        <DropdownMenuTrigger asChild><button type="button" disabled={Boolean(draft)} aria-label={`Modo de lectura: ${currentReadingMode.label}`}>
          <currentReadingMode.icon size={15} aria-hidden="true" />{currentReadingMode.label}<ChevronDown size={13} aria-hidden="true" />
        </button></DropdownMenuTrigger>
        <DropdownMenuContent aria-label="Modo de lectura" align="start">{modeOptions.map(menuAction)}</DropdownMenuContent>
      </DropdownMenu>}
      {actions.filter(({ id }) => !markdown || id !== 'mode' && id !== 'highlight').map(({ id, label, icon: Icon, pressed, disabled }) => <button type="button" key={id} aria-pressed={pressed}
        ref={id === 'find' ? findAction : undefined}
        disabled={disabled} onClick={() => run(id)}><Icon size={15} aria-hidden="true" />{label}</button>)}
    </div>}
    {findOpen && searchableText !== undefined && <div ref={findRegion} role="search" aria-label="Buscar en el archivo"
      className="chat-workspace-search" onKeyDown={event => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
          event.preventDefault(); event.stopPropagation(); closeFind(true);
        }
      }}>
      <input ref={findField} type="search" aria-label="Buscar en el archivo" value={query}
        onChange={event => { setQuery(event.currentTarget.value); setMatchIndex(0); }}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229 && matches.length) {
            event.preventDefault(); setMatchIndex((activeIndex + matches.length + (event.shiftKey ? -1 : 1)) % matches.length);
          }
        }} />
      <span role="status">{matches.length ? activeIndex + 1 : 0}/{matches.length}</span>
      <button type="button" aria-label="Coincidencia anterior" disabled={!matches.length} onClick={() => setMatchIndex((activeIndex + matches.length - 1) % matches.length)}><ArrowUp size={15} /></button>
      <button type="button" aria-label="Coincidencia siguiente" disabled={!matches.length} onClick={() => setMatchIndex((activeIndex + 1) % matches.length)}><ArrowDown size={15} /></button>
      <button type="button" aria-label="Cerrar búsqueda" onClick={() => closeFind(true)}><X size={15} /></button>
    </div>}
    {editRequest && editDenied === editRequest && <p role="alert">El archivo cambió o ya no permite editar. Se abrió en lectura.</p>}
    {draft && matchesEdit(read?.file, draft) && <div className="chat-workspace-file__editor" hidden={!canEditDraft} inert={!canEditDraft}>
      <Suspense fallback={<p role="status">Cargando editor…</p>}>
        <ChatWorkspaceSourceEditor path={path} content={draft.content} wrap={wrap} disabled={write === 'saving' || !canEditDraft}
          findLine={canEditDraft && findOpen ? match?.line : undefined}
          onChange={content => updateEditState({ ...draft, content }, write)} />
      </Suspense>
    </div>}
    {draftBindingLost && <div className="chat-workspace-file__actions">
      <p role="alert">{file.edit_identity && file.edit_identity !== draft.identity ? 'La ruta ahora apunta a otro archivo.'
        : 'El archivo ya no ofrece permiso de edición.'} Se conserva tu borrador.</p>
      <button type="button" onClick={() => {
        setComparison(undefined);
        setReadEpoch(value => value + 1);
      }}>Volver a comprobar</button>
      <button type="button" onClick={() => {
        if (window.confirm('¿Descartar el borrador de la edición anterior?')) updateEditState();
      }}>Descartar borrador</button>
    </div>}
    {draft && canEditDraft ? <>
      {writeStatus && writeStatus !== 'saving' && <p role="alert">{writeStatus === 'conflict' ? 'El archivo cambió. Se conserva tu edición.' :
        writeStatus === 'uncertain' ? 'El guardado no se pudo confirmar. Comprueba el archivo antes de volver a guardar.' : 'No se pudo guardar el archivo.'}</p>}
      {comparisonMessage && <p role="status">{comparisonMessage}</p>}
      <div className="chat-workspace-file__actions">
        <button type="button" disabled={!canSaveDraft}
          onClick={() => void save()}>{write === 'saving' ? 'Guardando…' : 'Guardar'}</button>
        {(writeStatus === 'conflict' || writeStatus === 'uncertain') && <button type="button" onClick={() => void reconcileWrite()}>Comprobar archivo</button>}
        {canOverwrite && <button type="button" onClick={() => void save(true)}>Guardar sobre la revisión comprobada</button>}
        {compared && <button type="button" onClick={() => {
          if (draft.content !== compared.content && !window.confirm('¿Descartar la edición y cargar la versión comprobada?')) return;
          setRead({ key, file: compared }); updateEditState(); setComparison(undefined);
        }}>Cargar la versión comprobada</button>}
        <button type="button" disabled={write === 'saving'} onClick={() => {
          updateEditState(); setComparison(undefined); setReadEpoch(value => value + 1);
        }}>Descartar edición</button>
      </div>
    </> : file && <div ref={readerBody} className="chat-workspace-file__body" data-markdown={markdown && !textSource || undefined}>
      {attachmentKind ? <div className="chat-message-attachment" data-voice-note={artifact?.voiceNote === true ? '' : undefined}>
        <Suspense fallback={<p role="status">Preparando reproductor…</p>}>
          <AttachmentPlayback key={key} scope={scope} knownFile={file} item={{ artifactId,
            kind: attachmentKind, name: file.name, size: file.size,
            playback: artifact?.playback === 'transcode' ? 'transcode' : undefined,
            voiceNote: artifact?.voiceNote === true ? true : undefined }}
          onUnavailable={markUnavailable} />
        </Suspense>
      </div> : pdf ? <Suspense fallback={<p role="status">Cargando PDF…</p>}>
        <ChatPdfPreview key={key} scope={scope} path={path} artifactId={artifactId} size={file.size} onUnavailable={markUnavailable} />
      </Suspense> : textSource && highlight ? <Suspense fallback={<p role="status">Cargando fuente…</p>}>
        <ChatWorkspaceSourceEditor path={fileLabel} content={text} wrap={wrap} disabled findLine={findOpen ? match?.line : location?.line} />
      </Suspense> : textSource ? <pre data-wrap={wrap || undefined}>{text.slice(0,match?.start)}{match &&
        <><mark ref={activeMatch}>{text.slice(match.start, match.end)}</mark>{text.slice(match.end)}</>}</pre>
        : html ? <Suspense fallback={<p role="status">Cargando vista previa…</p>}>
          <ChatHtmlPreview title={file.name} content={text} />
        </Suspense> : markdown ? <WorkspaceMarkdownContext.Provider value={{ documentPath: artifact ? undefined : path, open: openLinkedFile }}>
          <MarkdownRenderer content={text} resolveLink={!artifact ? href => workspaceMarkdownHref(href, path) : undefined}
            components={documentMarkdownComponents} rehypePlugins={!artifact && openLinkedFile ? chatWorkspaceMarkdownPlugins : undefined} />
        </WorkspaceMarkdownContext.Provider>
          : image
            ? <img alt={file.name} src={image} />
            : <p>{file.downloadable === false ? 'El adjunto no ofrece una vista previa ni una descarga.' : 'Vista previa no disponible. Puedes descargar el archivo.'}</p>}
    </div>}
    {narrow && !draft && !findOpen && mobileReadingActions.length > 0 &&
      <div className="chat-workspace-file__mobile-reading" role="group" aria-label="Controles de lectura">
        {mobileReadingActions.map(({ id, label, icon: Icon, disabled }) => {
          const name = id === 'find' ? 'Buscar en el archivo' : label;
          return <button className="btn btn--ghost btn--icon" key={id} type="button" disabled={disabled} aria-label={name} title={name}
            ref={id === 'find' ? findAction : undefined} onClick={() => run(id)}><Icon size={16} aria-hidden="true" /></button>;
        })}
      </div>}
  </section>;
}
