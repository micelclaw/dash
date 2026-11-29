/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · link-reader-panel.tsx, link-reader-panel-owner.ts and link-reader-target.ts.
 */
import { useCallback, useEffect, useEffectEvent, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, Copy, Globe, Link, MoreHorizontal, Plus, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ApiError, api } from '@/services/api';
import type { ChatSendScope } from './chat-send-contract';
import type { HostedPanelHeader } from './panel-tab-strip';
import { ChatLinkReaderContent, type ReaderDocument, type ReaderSection } from './chat-link-reader-content';
import './chat-link-reader.css';

type Reader = { label: string; hosts: string[]; path_pattern: string };
type Result = { url: string; policy: string; document?: ReaderDocument; pending?: ReaderSection[]; error?: string };
type LinkIntent = { url: string; sequence: number };
type ReaderTab = { id: number; label: string; policy?: string; location?: string };
const tabLimit = 10;
const historyLimit = 50;

export async function readSessionLinkReaders(scope: Pick<ChatSendScope, 'conversationId' | 'sessionId'>, signal: AbortSignal) {
  const { data } = await api.get<{ data: { session_id: string; readers: Reader[] } }>(
    `/conversations/threads/${encodeURIComponent(scope.conversationId)}/link-readers`, {}, { signal });
  signal.throwIfAborted();
  if (data.session_id !== scope.sessionId || !Array.isArray(data.readers) || !data.readers.every(reader =>
    typeof reader?.label === 'string' && Array.isArray(reader.hosts) && reader.hosts.every(host => typeof host === 'string') &&
    typeof reader.path_pattern === 'string' && reader.path_pattern.startsWith('^') && reader.path_pattern.endsWith('$'))) {
    throw new Error('El catálogo de lectores no coincide.');
  }
  return data.readers;
}

export function resolveReaderTarget(value: string, readers: readonly Reader[]) {
  if (value.length > 8192 || Array.from(value).some(char => char <= ' ' || char === '\u007f' || char === '\\')) return;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
    const reader = readers.find(item => {
      if (!item.hosts.includes(url.hostname)) return false;
      try { return new RegExp(item.path_pattern, 'u').test(url.pathname); } catch { return false; }
    });
    if (!reader) return;
    const href = url.href;
    let anchor: string | undefined;
    try { anchor = decodeURIComponent(url.hash.slice(1)) || undefined; } catch { /* an invalid fragment never identifies a comment */ }
    url.hash = '';
    return { url: url.href, href, anchor, label: reader.label };
  } catch { return undefined; }
}

export type ReaderHeaderActions = { select: (id: string) => void; close: (id: string) => Promise<boolean> | boolean; add: () => void };

export function ChatLinkReader({ scope, presented, accessEpoch, intent, headerActions, onHeaderChange, onClose, onDismiss }: {
  scope: ChatSendScope; presented: boolean; accessEpoch: string; intent?: LinkIntent;
  headerActions: Ref<ReaderHeaderActions>; onHeaderChange: (header: HostedPanelHeader | undefined) => void;
  onClose: () => Promise<boolean>; onDismiss: () => void;
}) {
  const { conversationId, sessionId } = scope;
  const id = useId();
  const [revision, setRevision] = useState(0);
  const key = `${accessEpoch}:${revision}`;
  const [catalog, setCatalog] = useState<{ key: string; readers: Reader[]; failed: boolean }>();
  const knownCatalog = catalog?.key === key ? catalog : undefined;
  const current = presented ? knownCatalog : undefined;
  const [tabs, setTabs] = useState<ReaderTab[]>([{ id: 0, label: 'Nuevo enlace' }]);
  const [{ id: activeId, activation }, setActiveTab] = useState({ id: 0, activation: 0 });
  const selectTab = useCallback((id: number) => {
    setActiveTab(current => current.id === id ? current : { id, activation: current.activation + 1 });
  }, []);
  const nextId = useRef(0);
  const [focusAddress, setFocusAddress] = useState<number | null>(null);
  const consumed = useRef<number | undefined>(undefined);
  const [queued, setQueued] = useState<{ sequence: number; target?: { tabId: number; intent: LinkIntent } }>();
  const [limitReached, setLimitReached] = useState(false);
  const intentUrl = intent?.url;
  const intentSequence = intent?.sequence;
  const resolvingLink = intentSequence !== undefined && queued?.sequence !== intentSequence;

  useEffect(() => {
    if (!current || current.failed || !intentUrl || intentSequence === undefined || consumed.current === intentSequence) return;
    const frame = requestAnimationFrame(() => {
      consumed.current = intentSequence;
      const target = resolveReaderTarget(intentUrl, current.readers);
      if (!target) {
        setQueued({ sequence: intentSequence });
        return;
      }
      const existing = tabs.find(tab => tab.location === target.url) ?? tabs.find(tab => tab.id === activeId && !tab.location);
      if (!existing && tabs.length >= tabLimit) {
        setLimitReached(true);
        setQueued({ sequence: intentSequence });
        return;
      }
      const tabId = existing?.id ?? ++nextId.current;
      if (!existing) setTabs(previous => [...previous, { id: tabId, label: 'Nuevo enlace' }]);
      selectTab(tabId);
      setLimitReached(false);
      setQueued({ sequence: intentSequence, target: { tabId, intent: { url: target.href, sequence: intentSequence } } });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeId, current, intentSequence, intentUrl, selectTab, tabs]);

  useEffect(() => {
    if (!presented) return;
    const request = new AbortController();
    void Promise.resolve().then(() => {
      request.signal.throwIfAborted();
      return readSessionLinkReaders({ conversationId, sessionId }, request.signal);
    }).then(readers => {
      if (!request.signal.aborted) setCatalog({ key, readers, failed: false });
    }).catch(() => {
      if (!request.signal.aborted) setCatalog({ key, readers: [], failed: true });
    });
    return () => request.abort();
  }, [conversationId, key, presented, sessionId]);

  const addTab = () => {
    if (tabs.length >= tabLimit) return;
    const id = ++nextId.current;
    setFocusAddress(id);
    setTabs([...tabs, { id, label: 'Nuevo enlace' }]);
    selectTab(id);
  };
  const closeTab = (id: number) => {
    if (tabs.length === 1) return onClose();
    const index = tabs.findIndex(tab => tab.id === id);
    if (index < 0) return false;
    const remaining = tabs.filter(tab => tab.id !== id);
    setTabs(remaining);
    setLimitReached(false);
    if (activeId === id) selectTab(remaining[Math.min(index, remaining.length - 1)]!.id);
    return true;
  };

  const header = useMemo<HostedPanelHeader>(() => ({
    activeId: String(activeId),
    newDisabled: !knownCatalog?.readers.length || tabs.length >= tabLimit,
    tabs: tabs.map(tab => {
      const label = tab.policy === key && knownCatalog?.readers.length ? tab.label : 'Nuevo enlace';
      return { id: String(tab.id), domId: `${id}-tab-${tab.id}`, contentId: `${id}-page-${tab.id}`, draggable: false,
        label, closeLabel: `Cerrar ${label}`, icon: <Link size={14} aria-hidden="true" /> };
    }),
  }), [activeId, id, key, knownCatalog, tabs]);
  useLayoutEffect(() => { onHeaderChange(header); }, [header, onHeaderChange]);
  useLayoutEffect(() => () => onHeaderChange(undefined), [onHeaderChange]);
  useImperativeHandle(headerActions, () => ({
    select: value => selectTab(Number(value)), close: value => closeTab(Number(value)), add: addTab,
  }));
  return <section className="chat-link-reader link-reader-panel" aria-label="Lector de enlaces" onKeyDown={event => {
    if (!presented || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    onDismiss();
  }}>
    {presented && !current && <p className="lr-status" role="status">Consultando lectores…</p>}
    {current?.failed && <div className="lr-status" role="alert">No se pudo comprobar qué lectores están disponibles. <button type="button"
      className="btn" onClick={() => setRevision(value => value + 1)}>Volver a intentar</button></div>}
    {current && !current.failed && current.readers.length === 0 && <p className="lr-status">Esta sesión no anuncia lectores de enlaces.</p>}
    {limitReached && <p className="lr-status" role="alert">Cierra una pestaña del lector para abrir otro enlace.</p>}
    {tabs.map(tab => {
      const active = tab.id === activeId;
      const show = active && !resolvingLink && Boolean(current?.readers.length);
      return <div key={tab.id} className="lr-panels" id={`${id}-page-${tab.id}`} role="tabpanel"
        aria-labelledby={`${id}-tab-${tab.id}`} hidden={!show} inert={!show}>
        <ReaderPage scope={scope} readers={show ? current?.readers : undefined} policy={`${key}:${activation}`}
          intent={queued?.target?.tabId === tab.id ? queued.target.intent : undefined}
          focusAddress={focusAddress === tab.id}
          onAddressFocus={() => setFocusAddress(null)}
          onLabel={label => setTabs(previous => previous.map(item => item.id === tab.id ? { ...item, label, policy: key } : item))}
          onLocation={location => setTabs(previous => previous.map(item => item.id === tab.id ? { ...item, location } : item))}
          onNew={addTab} newDisabled={tabs.length >= tabLimit} />
      </div>;
    })}
  </section>;
}

type DocumentReceipt = { session_id: string; document: ReaderDocument };
const readerTargetMismatch = 'NATIVE_CHAT_TARGET_MISMATCH';
function confirmReaderDocument(data: DocumentReceipt, sessionId: string, url: string) {
  if (data?.session_id !== sessionId || data.document?.url !== url) {
    throw new ApiError(readerTargetMismatch, 'La respuesta del lector no corresponde a esta sesión y enlace.');
  }
  return data.document;
}

function readerAccessIssue(error: unknown) {
  if (!(error instanceof ApiError)) return;
  if (error.code === readerTargetMismatch) return error.message;
  if ([401, 403, 404, 409, 410].includes(error.status ?? 0)) return 'El lector ya no está autorizado para esta sesión.';
}

// e31bbf0 · createReaderReadyView; only retain deferred data of the same source revision.
function retainDeferredDocument(next: ReaderDocument, previous?: ReaderDocument): ReaderDocument {
  if (!previous || !next.revision || next.revision !== previous.revision || next.url !== previous.url) return next;
  const pending = next.deferredSections;
  return {
    ...next,
    ...(pending?.includes('checks') && !next.checks && { checks: previous.checks }),
    ...(pending?.includes('files') && !next.files && {
      files: previous.files, filesTotal: previous.filesTotal, filesTruncated: previous.filesTruncated,
    }),
    ...(pending?.includes('discussion') && !next.comments && {
      comments: previous.comments, commentsTotal: previous.commentsTotal, commentsTruncated: previous.commentsTruncated,
    }),
  };
}

function ReaderPage({ scope, readers, policy, intent, focusAddress, onAddressFocus, onLabel, onLocation, onNew, newDisabled }: {
  scope: ChatSendScope; readers?: readonly Reader[]; policy: string; focusAddress: boolean; onAddressFocus: () => void;
  onLabel: (label: string) => void; onLocation: (url: string) => void; onNew: () => void; newDisabled: boolean; intent?: LinkIntent;
}) {
  const { conversationId, sessionId } = scope;
  const base = `/conversations/threads/${encodeURIComponent(conversationId)}/link-readers/read`;
  const [navigation, setNavigation] = useState<{ history: string[]; index: number }>({ history: [], index: -1 });
  const url = navigation.history[navigation.index];
  const target = url && readers ? resolveReaderTarget(url, readers) : undefined;
  const [entry, setEntry] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [reload, setReload] = useState<{ id: number; url?: string }>({ id: 0 });
  const [result, setResult] = useState<Result>();
  const [loading, setLoading] = useState<{ policy: string; url: string }>();
  const [sectionPending, setSectionPending] = useState<ReaderSection>();
  const [sectionErrors, setSectionErrors] = useState<Partial<Record<ReaderSection, string>>>({});
  const reading = useRef<AbortController | undefined>(undefined);
  const sectionRequest = useRef<AbortController | undefined>(undefined);
  const refreshed = useRef(0);
  const address = useRef<HTMLInputElement>(null);
  const labelOwner = useRef(onLabel);
  const current = target && result?.url === target.url && result.policy === policy ? result : undefined;
  const document = current?.document;
  const fetching = Boolean(target && (loading?.policy === policy && loading.url === target.url || !current));
  const targetUrl = target?.url;

  useEffect(() => { labelOwner.current = onLabel; }, [onLabel]);
  useEffect(() => {
    if (!readers || !focusAddress) return;
    address.current?.focus({ preventScroll: true });
    onAddressFocus();
  }, [focusAddress, onAddressFocus, readers]);

  useEffect(() => {
    if (!targetUrl) return;
    const request = new AbortController();
    reading.current = request;
    const start = async () => {
      request.signal.throwIfAborted();
      setLoading({ policy, url: targetUrl });
      setSectionPending(undefined);
      const refresh = reload.url === targetUrl && reload.id > refreshed.current;
      if (!refresh) setSectionErrors({});
      if (refresh) refreshed.current = reload.id;
      const { data } = await api.post<{ data: DocumentReceipt }>(base,
        { session_id: sessionId, url: targetUrl, refresh }, { signal: request.signal });
      request.signal.throwIfAborted();
      const document = confirmReaderDocument(data, sessionId, targetUrl);
      setSectionErrors({});
      setResult(previous => ({
        policy, url: targetUrl, pending: document.deferredSections,
        document: retainDeferredDocument(document, previous?.policy === policy ? previous.document : undefined),
      }));
      labelOwner.current(document.title || new URL(targetUrl).hostname);
    };
    void Promise.resolve().then(start).catch(error => {
      if (request.signal.aborted) return;
      const accessIssue = readerAccessIssue(error);
      if (accessIssue) labelOwner.current('Nuevo enlace');
      setResult(previous => {
        const retained = !accessIssue && previous?.url === targetUrl && previous.policy === policy ? previous : undefined;
        return {
          policy, url: targetUrl,
          document: retained?.document,
          pending: retained?.pending,
          error: accessIssue ?? 'No se pudo leer el enlace.',
        };
      });
    }).finally(() => {
      if (reading.current === request) reading.current = undefined;
      if (!request.signal.aborted) setLoading(undefined);
    });
    return () => { request.abort(); sectionRequest.current?.abort(); sectionRequest.current = undefined; };
  }, [base, policy, reload, sessionId, targetUrl]);

  const refresh = () => {
    if (!target || fetching) return;
    setReload(previous => ({ id: previous.id + 1, url: target.url }));
  };
  const visit = (value: string) => {
    const draft = value.trim();
    const address = /^[a-z][a-z0-9+.-]*:/iu.test(draft) ? draft : `https://${draft}`;
    const next = readers && resolveReaderTarget(address, readers);
    setInvalid(!next);
    if (!next) return false;
    setEntry(next.href);
    if (next.href === url) return true;
    const history = [...navigation.history.slice(0, navigation.index + 1), next.href].slice(-historyLimit);
    setNavigation({ history, index: history.length - 1 });
    if (next.url !== targetUrl) {
      setReload(previous => ({ id: previous.id + 1 }));
      onLocation(next.url);
      onLabel(new URL(next.url).hostname);
    }
    return true;
  };
  const applied = useRef<number | undefined>(undefined);
  const acceptLink = useEffectEvent((url: string) => visit(url));
  useEffect(() => {
    if (!readers || !intent || applied.current === intent.sequence) return;
    const frame = requestAnimationFrame(() => {
      applied.current = intent.sequence;
      acceptLink(intent.url);
    });
    return () => cancelAnimationFrame(frame);
  }, [intent, readers]);
  const move = (delta: number) => {
    const index = navigation.index + delta;
    const destination = navigation.history[index];
    if (!destination) return;
    setInvalid(false);
    setEntry(destination);
    setNavigation({ ...navigation, index });
    // Like the native history owner, re-open through Core even for a fragment
    // on the same document. A cached view is not a fresh authorization.
    setResult(undefined);
    setReload(previous => ({ id: previous.id + 1 }));
    const next = readers && resolveReaderTarget(destination, readers);
    if (next && next.url !== targetUrl) {
      onLocation(next.url);
      onLabel(new URL(next.url).hostname);
    }
  };
  const loadSection = async (section: ReaderSection) => {
    if (!document || !target || !current?.pending?.includes(section) || reading.current || sectionRequest.current) return;
    const refresh = !!sectionErrors[section];
    const request = new AbortController();
    sectionRequest.current = request;
    setSectionPending(section);
    setSectionErrors(previous => ({ ...previous, [section]: undefined }));
    try {
      const { data } = await api.post<{ data: DocumentReceipt }>(base,
        { session_id: sessionId, url: target.url, section, ...(refresh && { refresh: true }) }, { signal: request.signal });
      request.signal.throwIfAborted();
      const next = confirmReaderDocument(data, sessionId, target.url);
      if (!document.revision || next.revision !== document.revision) {
        setSectionErrors(previous => ({ ...previous, [section]: 'El documento cambió. Actualiza el resumen antes de volver a consultar.' }));
        return;
      }
      const patch = section === 'checks' ? next.checks && { checks: next.checks }
        : section === 'files' ? next.files && { files: next.files, filesTotal: next.filesTotal, filesTruncated: next.filesTruncated }
          : next.comments && { comments: next.comments, commentsTotal: next.commentsTotal, commentsTruncated: next.commentsTruncated };
      const incomplete = section === 'checks' ? next.checks?.truncated && !next.checks.items.length && Boolean(document.checks)
        : section === 'files' ? next.filesTruncated && !next.files?.length && Boolean(document.files?.length)
          : next.commentsTruncated && !next.comments?.length && Boolean(document.comments?.length);
      if (!patch || incomplete) throw new Error();
      setResult(previous => previous?.document === document
        ? { ...previous, pending: previous.pending?.filter(value => value !== section), document: { ...document, ...patch } }
        : previous);
    } catch (error) {
      if (!request.signal.aborted) {
        const accessIssue = readerAccessIssue(error);
        if (accessIssue) {
          labelOwner.current('Nuevo enlace');
          setResult({ policy, url: target.url, error: accessIssue });
        }
        else setSectionErrors(previous => ({ ...previous, [section]: 'No se pudo cargar esta sección.' }));
      }
    } finally {
      if (sectionRequest.current === request) sectionRequest.current = undefined;
      if (!request.signal.aborted) setSectionPending(undefined);
    }
  };
  const autoSection = useEffectEvent((section: ReaderSection) => { void loadSection(section); });
  const deferred = current?.pending;
  const nextSection = (['checks', 'discussion', ...(document?.files ? ['files'] as const : [])] as const)
    .find(section => deferred?.includes(section) && !sectionErrors[section]);
  useEffect(() => {
    if (!nextSection || fetching || sectionPending) return;
    const frame = requestAnimationFrame(() => autoSection(nextSection));
    return () => cancelAnimationFrame(frame);
  }, [fetching, nextSection, sectionPending]);

  if (!readers) return null;
  const edited = entry.trim() !== url;
  const input = <input ref={address} className="lr-url" aria-label="Enlace HTTPS" type="text" inputMode="url" value={entry}
    autoCapitalize="off" autoComplete="off" spellCheck={false} aria-invalid={invalid || undefined}
    placeholder="Pega un enlace" maxLength={8192} onChange={event => { setEntry(event.currentTarget.value); setInvalid(false); }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setEntry(url ?? '');
      setInvalid(false);
    }} required />;
  if (!url) return <div className="lr-initial">
    <Link size={24} aria-hidden="true" />
    <h2>Lector de enlaces</h2>
    <p>Abre un enlace HTTPS de {readers.map(reader => reader.label).join(', ')}.</p>
    <form className="lr-initial-form" onSubmit={event => { event.preventDefault(); visit(entry); }}>
      {input}<button type="submit" className="btn">Abrir enlace</button>
    </form>
    {invalid && <p role="alert">Este enlace no pertenece a un lector disponible.</p>}
  </div>;

  return <>
    <form className="lr-toolbar" onSubmit={event => { event.preventDefault(); visit(entry); }}>
      <span className="lr-history">
        <button type="button" className="btn btn--ghost btn--icon" aria-label="Atrás en el lector" title="Atrás"
          disabled={navigation.index <= 0} onClick={() => move(-1)}><ChevronLeft size={16} /></button>
        <button type="button" className="btn btn--ghost btn--icon" aria-label="Adelante en el lector" title="Adelante"
          disabled={navigation.index >= navigation.history.length - 1} onClick={() => move(1)}><ChevronRight size={16} /></button>
      </span>
      <div className="lr-address"><Globe size={16} aria-hidden="true" />{input}</div>
      <span className="lr-actions">
        <button type="button" className="btn btn--ghost btn--icon lr-new" aria-label="Nueva pestaña de enlace"
          disabled={newDisabled} onClick={onNew}><Plus size={16} /></button>
        {edited ? <button type="submit" className="btn btn--ghost btn--icon" aria-label="Abrir enlace"><ChevronRight size={16} /></button>
          : <button type="button" className="btn btn--ghost btn--icon" aria-label="Actualizar enlace" title="Actualizar"
              disabled={!target || fetching} onClick={refresh}><RefreshCw size={15} /></button>}
        {target && <>
          <a className="lr-external" href={target.href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
            aria-label={`Abrir original en ${target.label}`}><span>{target.label}</span><ArrowUpRight size={15} aria-hidden="true" /></a>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><button type="button" className="btn btn--ghost btn--icon" aria-label="Más acciones del enlace">
              <MoreHorizontal size={16} /></button></DropdownMenuTrigger>
            <DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => {
              void navigator.clipboard.writeText(target.href).then(() => toast.success('Enlace copiado'), () => toast.error('No se pudo copiar el enlace'));
            }}><Copy size={14} aria-hidden="true" />Copiar enlace</DropdownMenuItem></DropdownMenuContent>
          </DropdownMenu>
        </>}
      </span>
    </form>
    {invalid && <p className="lr-note" role="alert">Este enlace no pertenece a un lector disponible.</p>}
    {!target && <p className="lr-status" role="alert">Este enlace ya no tiene un lector autorizado.</p>}
    {fetching && <p className="lr-status" role="status">{document ? 'Actualizando contenido…' : 'Leyendo el enlace…'}</p>}
    {current?.error && <div className="lr-status" role="alert">{current.error} <button type="button" className="btn"
      disabled={fetching} onClick={refresh}>Volver a intentar</button></div>}
    {document && target && <ChatLinkReaderContent key={document.url} document={document} provider={target.label}
      anchor={target.anchor} onNavigate={href => Boolean(readers && resolveReaderTarget(href, readers) && visit(href))}
      filesOnDemand={Boolean(deferred?.includes('files') && !sectionErrors.files && !fetching && !sectionPending && !nextSection)}
      pending={sectionPending} sectionErrors={sectionErrors} onLoad={section => void loadSection(section)} />}
  </>;
}
