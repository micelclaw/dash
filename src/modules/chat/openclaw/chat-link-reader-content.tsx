/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · link-reader-content.tsx, link-reader-markdown.tsx.
 */
import { useEffect, useEffectEvent, useLayoutEffect, useRef, type JSX } from 'react';
import { Check, Circle, CircleX, Clock } from 'lucide-react';
import MarkdownRenderer from '@/components/markdown/MarkdownRenderer';

export const readerSections = { checks: 'Comprobaciones', files: 'Archivos', discussion: 'Conversación' } as const;
export type ReaderSection = keyof typeof readerSections;
export type ReaderDocument = {
  url: string;
  title: string;
  subtitle?: string;
  author?: string;
  createdAt?: string;
  revision?: string;
  badge?: { label: string; tone: string };
  metadata?: { label: string; value: string }[];
  body: string;
  partial?: boolean;
  bodyTruncated?: boolean;
  deferredSections?: ReaderSection[];
  checks?: { state?: string; summary: string; total: number; truncated?: boolean; items: { name: string; state: string; detail?: string }[] };
  files?: { path: string; status?: string; additions: number; deletions: number; patch?: string; patchTruncated?: boolean }[];
  filesTotal?: number;
  filesTruncated?: boolean;
  comments?: { id: string; author: string; createdAt?: string; body: string; bodyTruncated?: boolean }[];
  commentsTotal?: number;
  commentsTruncated?: boolean;
};

type NavigateReader = (href: string) => boolean;

function ReaderMarkdown({ body, base, onNavigate }: { body: string; base: string; onNavigate: NavigateReader }) {
  return <MarkdownRenderer content={body} highlight={false}
    resolveLink={href => {
      try {
        const url = new URL(href, base);
        return url.protocol === 'https:' && !url.username && !url.password ? url.href : '#';
      } catch { return '#'; }
    }}
    components={{
      a: ({ href, children }) => href && href !== '#'
        ? <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={event => {
          if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (onNavigate(href)) event.preventDefault();
        }}>{children}</a> : <span>{children}</span>,
      img: ({ alt }) => alt ? <span>{alt}</span> : null,
    }} />;
}

function ReaderDate({ value }: { value?: string }) {
  if (!value) return null;
  const date = new Date(value);
  return <time dateTime={value} title={value}>{Number.isNaN(date.getTime()) ? value : date.toLocaleString('es')}</time>;
}

const checkState = {
  success: { icon: Check, label: 'Correcta' },
  failure: { icon: CircleX, label: 'Fallida' },
  pending: { icon: Clock, label: 'Pendiente' },
  neutral: { icon: Circle, label: 'Neutra' },
} as const;

function ReaderChecks({ checks }: { checks: NonNullable<ReaderDocument['checks']> }) {
  const totals = { failure: 0, pending: 0, success: 0, neutral: 0 };
  for (const check of checks.items) {
    if (Object.hasOwn(totals, check.state)) totals[check.state as keyof typeof totals]++;
  }
  const state = checks.state ?? (totals.failure ? 'failure' : totals.pending ? 'pending'
    : checks.total > 0 && checks.total === totals.success && !checks.truncated ? 'success' : 'neutral');
  const { icon: StatusIcon } = checkState[state as keyof typeof checkState] ?? checkState.neutral;
  const heading = state === 'failure' ? 'Comprobaciones fallidas' : state === 'pending' ? 'Comprobaciones en curso'
    : state === 'success' ? 'Comprobaciones correctas' : 'Comprobaciones';
  const measured = Math.max(checks.total, checks.items.length);
  return <details className="lr-checks" data-state={state} open={state === 'failure'}>
    <summary>
      <span className="lr-checks__icon"><StatusIcon size={15} aria-hidden="true" /></span>
      <span className="lr-checks__heading"><strong>{heading}</strong><small>{checks.summary}</small>
        {measured > 0 && <span className="lr-checks__meter" aria-hidden="true">
          {Object.entries(totals).map(([status, count]) => count > 0 &&
            <span key={status} data-state={status} style={{ width: `${count / measured * 100}%` }} />)}
        </span>}
      </span>
    </summary>
    <ul>{checks.items.map((item, index) => {
      const { icon: Icon, label } = checkState[item.state as keyof typeof checkState] ?? checkState.neutral;
      return <li key={index}><Icon size={14} aria-label={label} role="img" /> <span>{item.name}</span> {item.detail && <small>{item.detail}</small>}</li>;
    })}</ul>
    {checks.truncated && <p className="lr-note">Se muestra una parte de las comprobaciones.</p>}
  </details>;
}

function ReaderFiles({ document }: { document: ReaderDocument }) {
  return <>
    {document.files?.length === 0 && <p className="lr-note">No hay archivos.</p>}
    {document.files?.map(file => <details key={file.path} className="lr-file">
      <summary><span>{file.path}</span><span className="lr-file__stats"><span data-kind="add">+{file.additions}</span>{' '}
        <span data-kind="delete">−{file.deletions}</span></span></summary>
      {file.patch ? <pre className="lr-diff" tabIndex={0} aria-label={`Cambios en ${file.path}`}><code>
        {file.patch.split('\n').map((line, index) => <span key={index}
          data-kind={line.startsWith('+') ? 'add' : line.startsWith('-') ? 'delete' : line.startsWith('@@') ? 'hunk' : undefined}>
          {line || ' '}
        </span>)}
      </code></pre> : <p className="lr-note">El diff no está disponible.</p>}
      {file.patchTruncated && <p className="lr-note">Se muestra una parte del diff.</p>}
    </details>)}
    {document.filesTruncated && <p className="lr-note">Se muestra una parte de los archivos.</p>}
  </>;
}

function ReaderDiscussion({ document, onNavigate }: { document: ReaderDocument; onNavigate: NavigateReader }) {
  return <>
    {document.comments?.length === 0 && <p className="lr-note">No hay comentarios.</p>}
    {document.comments?.map((comment, index) => <article key={`${comment.id}:${index}`} className="lr-comment" data-reader-comment={comment.id}>
      <header className="lr-meta"><strong>{comment.author}</strong> <ReaderDate value={comment.createdAt} /></header>
      <ReaderMarkdown body={comment.body} base={document.url} onNavigate={onNavigate} />
      {comment.bodyTruncated && <p className="lr-note">Se muestra una parte del comentario.</p>}
    </article>)}
    {document.commentsTruncated && <p className="lr-note">Se muestra una parte de la conversación.</p>}
  </>;
}

export function ChatLinkReaderContent({ document, provider, anchor, pending, sectionErrors, filesOnDemand, onLoad, onNavigate }: {
  document: ReaderDocument; provider: string; pending?: ReaderSection;
  anchor?: string; sectionErrors: Partial<Record<ReaderSection, string>>; filesOnDemand: boolean;
  onLoad: (section: ReaderSection) => void; onNavigate: NavigateReader;
}) {
  const regions = useRef<Partial<Record<'overview' | ReaderSection, HTMLElement>>>({});
  const article = useRef<HTMLElement>(null);
  const loadVisibleFiles = useEffectEvent(() => onLoad('files'));
  useEffect(() => {
    const element = regions.current.files;
    const root = article.current?.closest('.lr-panels');
    if (!filesOnDemand || !element || !root) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) loadVisibleFiles();
    }, { root, rootMargin: '120px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [document.url, filesOnDemand]);
  useLayoutEffect(() => {
    if (!anchor) article.current?.closest('.lr-panels')?.scrollTo({ top: 0 });
  }, [anchor, document.url]);
  useLayoutEffect(() => {
    if (!anchor || !document.comments) return;
    const match = [...(regions.current.discussion?.querySelectorAll<HTMLElement>('[data-reader-comment]') ?? [])]
      .find(comment => comment.dataset.readerComment === anchor);
    match?.scrollIntoView({ block: 'start' });
  }, [anchor, document.comments]);
  const sectionList = (Object.keys(readerSections) as ReaderSection[]).filter(section =>
    document.deferredSections?.includes(section) || (section === 'discussion' ? document.comments : document[section]));
  const counts = { checks: document.checks?.total, files: document.filesTotal ?? document.files?.length,
    discussion: document.commentsTotal ?? document.comments?.length };
  const jump = (section: 'overview' | ReaderSection) => {
    const target = regions.current[section];
    if (!target) return;
    if (section === 'checks' && document.checks) {
      const details = target.querySelector('details');
      if (details) details.open = true;
    }
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest' });
    if (section !== 'overview' && section !== pending) onLoad(section);
  };
  const renderSection = (section: ReaderSection, content: JSX.Element | undefined) => (
    <section key={section} ref={element => { regions.current[section] = element ?? undefined; }} tabIndex={-1}
      className="lr-document-section" aria-label={readerSections[section]} aria-busy={pending === section}>
      {(section !== 'checks' || !content) && <h2>{section === 'files' ? 'Archivos modificados'
        : section === 'discussion' ? 'Comentarios' : readerSections[section]}
        {counts[section] !== undefined && ` · ${counts[section]}`}</h2>}
      {content}
      {pending === section && <p className="lr-note" role="status">Cargando {readerSections[section].toLowerCase()}…</p>}
      {sectionErrors[section] && <p className="lr-note" role="alert">{sectionErrors[section]}</p>}
      {!content && pending !== section && <button type="button" className="btn" onClick={() => onLoad(section)}>
        {sectionErrors[section] ? 'Volver a intentar' : `Cargar ${readerSections[section].toLowerCase()}`}
      </button>}
    </section>
  );
  return <article ref={article} className="lr-document">
    <header className="lr-document-header">
      <p className="lr-eyebrow">{document.subtitle || provider}</p>
      <h1>{document.title}</h1>
      <div className="lr-meta">
        {document.badge && <span className="lr-state" data-tone={document.badge.tone}>{document.badge.label}</span>}
        {document.author && <span>Por {document.author}</span>} <ReaderDate value={document.createdAt} />
      </div>
      {Boolean(document.metadata?.length) && <dl className="lr-metadata">
        {document.metadata?.map((item, index) => <div key={index}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
      </dl>}
    </header>
    {sectionList.length > 0 && <nav className="lr-section-nav" aria-label="Secciones del enlace">
      <button type="button" onClick={() => jump('overview')}>Resumen</button>
      {sectionList.map(section => <button key={section} type="button" onClick={() => jump(section)}>
        {readerSections[section]}{counts[section] !== undefined && <span> {counts[section]}</span>}
      </button>)}
    </nav>}
    {sectionList.includes('checks') && renderSection('checks', document.checks && <ReaderChecks checks={document.checks} />)}
    <section ref={element => { regions.current.overview = element ?? undefined; }} className="lr-document-section"
      tabIndex={-1} aria-label="Resumen">
      <ReaderMarkdown body={document.body} base={document.url} onNavigate={onNavigate} />
      {(document.partial || document.bodyTruncated) && <p className="lr-note">Se muestra una parte del contenido.</p>}
    </section>
    {sectionList.includes('files') && renderSection('files', document.files && <ReaderFiles document={document} />)}
    {sectionList.includes('discussion') && renderSection('discussion', document.comments && <ReaderDiscussion document={document} onNavigate={onNavigate} />)}
  </article>;
}
