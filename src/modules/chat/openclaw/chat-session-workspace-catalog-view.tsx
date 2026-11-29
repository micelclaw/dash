/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · components/chat-session-workspace-catalog.ts and chat-session-workspace-desktop.tsx.
 */
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, FileText, Folder, Image, Paperclip, Search, X } from 'lucide-react';
import { formatFileSize } from '@/lib/file-utils';
import { ApiError } from '@/services/api';
import { listChatArtifacts, listChatFiles, type ChatFileActivity, type ChatFileEntry, type ChatFileList, type ChatFileScope,
  type ChatSessionArtifact, type ChatSessionArtifacts } from '@/services/openclaw-chat-files.service';
import { useChatStore } from '@/stores/chat.store';
import { WorkspaceBreadcrumb } from './chat-session-workspace-breadcrumb';
import './chat-session-workspace.css';

type ReadState = { key: string; list?: ChatFileList; error?: 'denied' | 'failed' };
export type WorkspaceCatalogView = { text: string; searchOpen: boolean; filter: 'modified' | 'read' | 'all' | 'artifact'; scrollTop: number };
export const defaultWorkspaceCatalog: WorkspaceCatalogView = { text: '', searchOpen: false, filter: 'all', scrollTop: 0 };
const matchesActivity = (activity: ChatFileActivity, filter: WorkspaceCatalogView['filter']) =>
  (filter === 'modified' || filter === 'read') && (activity === filter || activity === 'mixed');

async function readCatalog(scope: ChatFileScope, path: string, search: string, reveal: string | undefined, signal: AbortSignal) {
  const list = await listChatFiles(scope, path, search, signal);
  if (!reveal || search || !list.truncated || list.entries.some(entry => entry.path === reveal)) return list;
  // The reveal action already chose a specific path. Recover that entry only
  // when the bounded folder list omitted it; similar names aren't substitutes.
  const name = reveal.split('/').at(-1)?.trim().slice(0, 120).replace(/[\uD800-\uDBFF]$/u, '');
  if (!name) return list;
  const matches = await listChatFiles(scope, path, name, signal);
  const exact = matches.entries.find(entry => entry.kind === 'file' && entry.path === reveal);
  return exact ? { ...list, entries: [exact, ...list.entries] } : list;
}
type Props = {
  scope: ChatFileScope;
  presented: boolean;
  accessEpoch?: number;
  path: string;
  onBrowsePath: (path: string) => void;
  openFile: (entry: ChatFileEntry) => void;
  openArtifact: (artifact: ChatSessionArtifact) => void;
  selected?: string;
  reveal?: string;
  revealArtifact?: string;
  narrow?: boolean;
  searchRequest?: number;
  view: WorkspaceCatalogView;
  onViewChange: (view: WorkspaceCatalogView) => void;
  onScrollChange: (top: number) => void;
};

export function WorkspaceCatalog({ scope, presented, accessEpoch, path, onBrowsePath, openFile, openArtifact,
  selected, reveal, revealArtifact, narrow, searchRequest, view, onViewChange, onScrollChange }: Props) {
  const { conversationId, sessionId } = scope;
  const fileToReveal = reveal?.split('/').slice(0, -1).join('/') === path ? reveal : undefined;
  const { text, searchOpen, filter } = view;
  const setText = (next: string) => onViewChange({ ...view, text: next });
  const setFilter = (next: WorkspaceCatalogView['filter']) => onViewChange({ ...view, filter: next });
  const searchVisible = searchOpen || narrow;
  const [search, setSearch] = useState(() => text.trim());
  const [revision, setRevision] = useState(0);
  const [artifactRevision, setArtifactRevision] = useState(0);
  const [data, setData] = useState<ReadState>();
  const [attachments, setAttachments] = useState<{ key: string; list?: ChatSessionArtifacts; failed?: boolean }>();
  const target = useRef<HTMLButtonElement>(null);
  const missingTarget = useRef<HTMLParagraphElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const restoredScroll = useRef<string | undefined>(undefined);
  const previousSearchRequest = useRef(searchRequest);
  const focusSearchOnMount = useRef(false);
  const revealed = useRef(false);
  const key = JSON.stringify([conversationId, sessionId, path, search, revision, accessEpoch]);
  const catalogKey = JSON.stringify([conversationId, sessionId, revision, accessEpoch, artifactRevision]);
  const showArtifactCatalog = presented && !path;
  const showSearchFromReader = useEffectEvent(() => onViewChange({ ...view, searchOpen: true }));
  useEffect(() => {
    if (!searchVisible || !presented) return;
    const schedule = window.setTimeout(() => setSearch(text.trim()), 220);
    return () => window.clearTimeout(schedule);
  }, [presented, searchVisible, text]);
  useEffect(() => {
    if (!presented || searchRequest === previousSearchRequest.current) return;
    const open = requestAnimationFrame(() => {
      previousSearchRequest.current = searchRequest;
      if (searchInput.current) searchInput.current.focus({ preventScroll: true });
      else {
        focusSearchOnMount.current = true;
        showSearchFromReader();
      }
    });
    return () => cancelAnimationFrame(open);
  }, [presented, searchRequest]);
  useLayoutEffect(() => {
    if (!presented || !searchVisible || !focusSearchOnMount.current || !searchInput.current) return;
    focusSearchOnMount.current = false;
    searchInput.current.focus({ preventScroll: true });
  }, [presented, searchVisible]);

  useEffect(() => {
    if (!presented) return;
    const abort = new AbortController();
    queueMicrotask(() => {
      if (abort.signal.aborted) return;
      void readCatalog({ conversationId, sessionId }, path, search, fileToReveal, abort.signal).then(list => {
        if (!abort.signal.aborted) setData({ key, list });
      }).catch((error: unknown) => {
        if (abort.signal.aborted) return;
        const denied = error instanceof ApiError && (error.status === 403 || error.status === 404);
        setData({ key, error: denied ? 'denied' : 'failed' });
      });
    });
    return () => abort.abort();
  }, [conversationId, fileToReveal, key, path, presented, search, sessionId]);

  useEffect(() => {
    if (!showArtifactCatalog) return;
    return useChatStore.subscribe((current, previous) => {
      if (previous.streams.get(conversationId)?.runId && !current.streams.has(conversationId)) {
        setArtifactRevision(value => value + 1);
      }
    });
  }, [conversationId, showArtifactCatalog]);

  useEffect(() => {
    if (!showArtifactCatalog) return;
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      void listChatArtifacts({ conversationId, sessionId }, controller.signal).then(list => {
        if (!controller.signal.aborted) setAttachments({ key: catalogKey, list });
      }).catch(() => { if (!controller.signal.aborted) setAttachments({ key: catalogKey, failed: true }); });
    });
    return () => controller.abort();
  }, [catalogKey, conversationId, sessionId, showArtifactCatalog]);

  const current = presented && data?.key === key ? data : undefined;
  const activity = current?.list?.activity ?? [];
  const attachmentCatalog = showArtifactCatalog && attachments?.key === catalogKey ? attachments : undefined;
  const artifacts = attachmentCatalog?.list?.artifacts ?? [];
  const visibleArtifacts = artifacts.filter(artifact => !search || artifact.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const filters = [
    { value: 'modified', label: 'Modificados' }, { value: 'read', label: 'Leídos' }, { value: 'artifact', label: 'Archivos de la sesión' },
  ] as const;
  const availableFilters = filters.filter(choice => choice.value === 'artifact' ? artifacts.length :
    activity.some(file => matchesActivity(file.activity, choice.value)));
  const effectiveFilter = availableFilters.some(choice => choice.value === filter) ? filter : 'all';
  const visibleEntries = effectiveFilter === 'all' ? current?.list?.entries ?? [] : activity.filter(file =>
    matchesActivity(file.activity, effectiveFilter) && (!search || `${file.name} ${file.path}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())));
  const revealMissing = Boolean(fileToReveal && !search && current?.list && effectiveFilter === 'all' &&
    !current.list.entries.some(entry => entry.kind === 'file' && entry.path === fileToReveal));
  useEffect(() => {
    const destination = target.current ?? missingTarget.current;
    if ((current?.list && fileToReveal || attachmentCatalog?.list && revealArtifact) && destination && !revealed.current) {
      revealed.current = true;
      destination.focus();
    }
  }, [attachmentCatalog, current, fileToReveal, revealArtifact, revealMissing]);
  const scrollKey = JSON.stringify([path, search, effectiveFilter]);
  const scrollReady = Boolean(search === text.trim() && current?.list && (effectiveFilter !== 'artifact' || attachmentCatalog?.list));
  useLayoutEffect(() => {
    if (!presented || !scrollReady || !viewport.current || restoredScroll.current === scrollKey) return;
    const hadPosition = restoredScroll.current !== undefined;
    restoredScroll.current = scrollKey;
    // Opening another query in this catalog starts at the first entry. A new
    // mount restores the saved offset of the tab it belongs to.
    if (!fileToReveal) viewport.current.scrollTop = hadPosition ? 0 : view.scrollTop;
  }, [fileToReveal, presented, scrollKey, scrollReady, view.scrollTop]);
  const browse = (folder: string) => {
    setSearch('');
    onBrowsePath(folder);
  };
  const closeSearch = () => {
    onViewChange({ ...view, searchOpen: false, text: '' });
    setSearch('');
    requestAnimationFrame(() => (narrow ? searchInput.current : searchButton.current)?.focus({ preventScroll: true }));
  };

  return <section className="chat-workspace-browser" data-narrow={narrow || undefined} aria-label="Explorador de archivos">
    <div className="chat-workspace-browser__toolbar">
      {!searchVisible ? <>
        <button ref={searchButton} type="button" className="btn" aria-label="Buscar archivos" title="Buscar archivos"
          onClick={() => {
            focusSearchOnMount.current = true;
            onViewChange({ ...view, searchOpen: true });
          }}><Search aria-hidden="true" size={16} /></button>
        {path && <WorkspaceBreadcrumb path={path} rootLabel="Archivos" onBrowsePath={browse} />}
      </> : <form role="search" className="chat-workspace-search" onSubmit={event => { event.preventDefault(); setSearch(text.trim()); }}
        onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); closeSearch(); } }}>
      <label><Search aria-hidden="true" size={14} /><input ref={searchInput} type="search" value={text} maxLength={120}
        placeholder="Buscar archivos…" aria-label="Buscar archivos" onChange={event => {
          setText(event.currentTarget.value);
          if (!event.currentTarget.value) setSearch('');
        }} /></label>
      {(!narrow || text) && <button type="button" className="btn" aria-label={narrow ? 'Limpiar búsqueda' : 'Cerrar búsqueda'} onClick={closeSearch}><X aria-hidden="true" size={15} /></button>}
      </form>}
    </div>
    {narrow && path && <WorkspaceBreadcrumb path={path} rootLabel="Espacio de trabajo" onBrowsePath={browse} />}
    {availableFilters.length > 0 && <div className="chat-workspace-browser__filters" role="group" aria-label="Archivos usados en esta sesión">
      <button type="button" aria-pressed={effectiveFilter === 'all'} onClick={() => setFilter('all')}>Todos</button>
      {availableFilters.map(choice => <button type="button" key={choice.value} aria-pressed={effectiveFilter === choice.value}
        onClick={() => setFilter(choice.value)}>{choice.label}</button>)}
    </div>}
    <div ref={viewport} className="chat-workspace-browser__viewport" onScroll={event => {
      if (presented && scrollReady) onScrollChange(event.currentTarget.scrollTop);
    }}>
    {attachmentCatalog?.failed && <p role="status">No se pudieron consultar los adjuntos de esta sesión.
      <button type="button" className="btn" onClick={() => setRevision(value => value + 1)}>Volver a consultar adjuntos</button></p>}
    {(effectiveFilter === 'all' || effectiveFilter === 'artifact') && visibleArtifacts.length > 0 && <details className="chat-workspace-browser__artifacts"
      open={Boolean(search) || effectiveFilter === 'artifact'}>
      <summary className="chat-workspace-browser__heading">Archivos de la sesión <span>{visibleArtifacts.length}{attachmentCatalog?.list?.truncated ? '+' : ''}</span></summary>
      <ul className="chat-workspace-browser__entries">{visibleArtifacts.map(artifact => {
        const Icon = artifact.mime_type?.startsWith('image/') ? Image : Paperclip;
        const metadata = [artifact.mime_type, artifact.size === undefined ? undefined : formatFileSize(artifact.size)].filter(Boolean).join(' / ');
        return <li key={artifact.id}><button type="button" ref={revealArtifact === artifact.id ? target : undefined}
          aria-label={artifact.name}
          aria-current={selected === `artifact:${artifact.id}` || undefined} onClick={() => openArtifact(artifact)}>
          <Icon size={15} className="chat-workspace-browser__file-icon" aria-hidden="true" />
          <span className="chat-workspace-browser__artifact-label"><span>{artifact.name}</span>
            {metadata && <small>{metadata}</small>}</span>
        </button></li>;
      })}</ul>
    </details>}
    {effectiveFilter === 'artifact' && !visibleArtifacts.length && <p role="status">No hay adjuntos que coincidan.</p>}
    {!current && <p role="status">Cargando archivos…</p>}
    {current?.error === 'denied' && <p role="alert">Estos archivos ya no están disponibles para tu sesión.</p>}
    {current?.error === 'failed' && <div role="alert">No se pudieron cargar los archivos.
      <button type="button" className="btn" onClick={() => setRevision(value => value + 1)}>Volver a intentar</button>
    </div>}
    {current?.list && effectiveFilter !== 'artifact' && <>
      {revealMissing && <p ref={missingTarget} role="status" tabIndex={-1}>No se encontró el archivo en esta carpeta.</p>}
      {!search && !path && <h3 className="chat-workspace-browser__heading">{effectiveFilter !== 'all'
        ? filters.find(choice => choice.value === effectiveFilter)?.label : narrow ? 'Espacio de trabajo' : 'Archivos del proyecto'}
        {narrow && <span>{visibleEntries.length}{current.list.truncated ? '+' : ''}</span>}</h3>}
      {visibleEntries.length === 0 && <p role="status">{search ? 'No hay archivos que coincidan.' : 'La carpeta está vacía.'}</p>}
      <ul className="chat-workspace-browser__entries" onKeyDown={event => {
        const buttons = [...event.currentTarget.querySelectorAll('button')];
        const current = buttons.indexOf(event.target as HTMLButtonElement);
        if (current < 0) return;
        const next = event.key === 'ArrowUp' ? current - 1 : event.key === 'ArrowDown' ? current + 1
          : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : undefined;
        if (next === undefined) return;
        event.preventDefault();
        buttons[Math.max(0, Math.min(buttons.length - 1, next))]?.focus();
      }}>
        {visibleEntries.map(entry => {
          const EntryIcon = entry.kind === 'directory' ? Folder : FileText;
          return <li key={entry.path}><button type="button" ref={entry.kind === 'file' && fileToReveal === entry.path ? target : undefined}
            title={entry.path} aria-current={selected === entry.path || undefined}
            onClick={() => entry.kind === 'directory' ? browse(entry.path) : openFile(entry)}>
            <EntryIcon size={15} className={entry.kind === 'file' ? 'chat-workspace-browser__file-icon' : undefined}
              aria-hidden="true" /><span>{entry.name}</span>
            {narrow && entry.kind === 'directory' && <ChevronRight size={14} aria-hidden="true" />}
          </button></li>;
        })}
      </ul>
      {current.list.truncated && <p role="status">Hay más resultados. Acota la búsqueda o abre una carpeta.</p>}
    </>}
    </div>
  </section>;
}
