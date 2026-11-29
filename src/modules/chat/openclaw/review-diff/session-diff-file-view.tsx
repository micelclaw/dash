/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · session-diff-file-view.tsx, session-diff-render.tsx and chat-diff-render.solid.tsx.
 */
import { Check, ChevronDown, ChevronRight, ChevronUp, ChevronsDownUp, ChevronsUpDown, CodeXml, Copy, Eye, FileText, Folder, ListTree, MoreHorizontal, Pencil, X } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { reviewFileStatus, type SessionDiffFile } from '../chat-review-tree';
import type { ReviewFileAction } from '../chat-files-panel';
import type { DiffHighlightToken } from './chat-diff-highlight.runtime';
import { projectDiffCodeFolds, type DiffCodeFold } from './session-diff-folds';
import { expandSessionDiffGap, sessionDiffGapRevealCount, splitSessionDiffFileText, type SessionDiffGapDirection } from './session-diff-gaps';
import { parseSessionDiffPatch } from './session-diff';
import { diffLineChangeRanges, pairSessionDiffLines, type DiffChangeRange, type SessionSplitDiffRow } from './session-diff-split';
import type { DiffLine } from './tool-call-diff';
import './session-diff-file-view.css';

const gapLabel = (count: number) => count === 1 ? '1 línea sin cambios' : `${count} líneas sin cambios`;
const maxVisibleLines = 1200;
type Syntax = Awaited<ReturnType<typeof import('./chat-diff-highlight.runtime').analyzeDiffSyntax>>;
type GapExpansion = { base: string; lines: DiffLine[]; inserted: Map<DiffLine, ReadonlySet<DiffLine>> };

function styleLine(line: DiffLine, tokens: DiffHighlightToken[] | undefined, ranges: DiffChangeRange[] | undefined) {
  if (!ranges?.length) return tokens?.map((token, index) => <span key={index} className={token.classes}>{token.text}</span>) ?? line.text;
  const parts: DiffHighlightToken[] = [];
  let offset = 0;
  let rangeIndex = 0;
  for (const token of tokens ?? [{ text: line.text, classes: '' }]) {
    const end = offset + token.text.length;
    let start = offset;
    while (start < end) {
      const range = ranges[rangeIndex];
      if (range && range.to <= start) { rangeIndex++; continue; }
      const changed = range && range.from <= start;
      const next = Math.min(end, range ? (changed ? range.to : range.from) : end);
      parts.push({ text: token.text.slice(start - offset, next - offset),
        classes: changed ? `${token.classes} chat-review-diff__word--${line.kind}` : token.classes });
      start = next;
    }
    offset = end;
  }
  return parts.map((part, index) => <span key={index} className={part.classes}>{part.text}</span>);
}

function foldVisibility(lines: readonly DiffLine[], rows: readonly SessionSplitDiffRow[], folds: readonly DiffCodeFold[], closed: ReadonlySet<DiffLine>) {
  const indices = new Map(lines.map((line, index) => [line, index]));
  const starts = new Map<DiffLine, DiffCodeFold>();
  const hidden = new Set<DiffLine>();
  const placeholders = new Map<DiffLine, DiffCodeFold>();
  const rowPlaceholders = new Map<SessionSplitDiffRow, DiffCodeFold>();
  const visibleRows: SessionSplitDiffRow[] = [];
  let end = -1;
  let cursor = 0;
  rows.forEach((row, index) => {
    const sources = row.kind === 'span' ? [row.line] : [row.left, row.right].filter((line): line is DiffLine => Boolean(line));
    while (cursor < folds.length && folds[cursor]!.from < index) cursor++;
    const fold = folds[cursor]?.from === index ? folds[cursor] : undefined;
    if (index <= end) { sources.forEach(line => hidden.add(line)); return; }
    visibleRows.push(row);
    if (!fold) return;
    sources.forEach(line => starts.set(line, fold));
    if (closed.has(fold.key)) {
      end = fold.to;
      const last = sources.reduce((a, b) => indices.get(a)! > indices.get(b)! ? a : b);
      placeholders.set(last, fold);
      rowPlaceholders.set(row, fold);
    }
  });
  return { lines: lines.filter(line => !hidden.has(line)), rows: visibleRows, starts, placeholders, rowPlaceholders };
}

type Props = {
  file: SessionDiffFile;
  expanded: boolean;
  onToggle: () => void;
  split: boolean;
  words: boolean;
  wrap: boolean;
  narrow: boolean;
  readContext?: (signal: AbortSignal) => Promise<string | undefined>;
  editIdentity?: (signal: AbortSignal) => Promise<string | undefined>;
  openFile?: (action: ReviewFileAction) => void;
};

export function SessionDiffFileView({ file, expanded: disclosed, onToggle, split, words, wrap, narrow, readContext, editIdentity, openFile }: Props) {
  const patch = file.patch ?? '';
  const parsed = useMemo(() => parseSessionDiffPatch(patch, gapLabel), [patch]);
  const [gaps, setGaps] = useState<GapExpansion>();
  const expanded = gaps?.base === patch ? gaps : undefined;
  const lines = expanded?.lines ?? parsed.lines;
  const [closed, setClosed] = useState<ReadonlySet<DiffLine>>(() => new Set());
  const [syntax, setSyntax] = useState<{ lines: DiffLine[]; value: Syntax }>();
  const [contextRead, setContextRead] = useState<{ patch: string; gap: DiffLine; phase: 'loading' | 'failed' }>();
  const gapState = contextRead?.patch === patch ? contextRead : undefined;
  const inFlight = useRef<AbortController | undefined>(undefined);
  const fileToggle = useRef<HTMLButtonElement>(null);
  const editCheck = useRef<AbortController | undefined>(undefined);
  const [editable, setEditable] = useState<string>();
  const [copyState, setCopyState] = useState<'copying' | 'copied' | 'failed'>();
  const copyAttempt = useRef(0);
  const copyTimer = useRef<number | undefined>(undefined);
  const copyButton = useRef<HTMLButtonElement>(null);
  const copyFocus = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    copyAttempt.current++;
    clearTimeout(copyTimer.current);
    if (copyFocus.current !== undefined) cancelAnimationFrame(copyFocus.current);
  }, []);
  const canCheckEdit = Boolean(editIdentity);
  useEffect(() => () => editCheck.current?.abort(), [canCheckEdit]);
  const menuVisibilityChanged = (open: boolean) => {
    copyAttempt.current++;
    clearTimeout(copyTimer.current);
    setCopyState(undefined);
    if (copyFocus.current !== undefined) cancelAnimationFrame(copyFocus.current);
    if (open && narrow) copyFocus.current = requestAnimationFrame(() => copyButton.current?.focus({ preventScroll: true }));
    editCheck.current?.abort();
    setEditable(undefined);
    if (!open || !editIdentity) return;
    const check = new AbortController();
    editCheck.current = check;
    void editIdentity(check.signal).then(identity => {
      if (!check.signal.aborted) setEditable(identity);
    }, () => { /* The other file actions remain available. */ });
  };
  const restoreGapFocus = useRef(false);
  useLayoutEffect(() => {
    if (!restoreGapFocus.current) return;
    restoreGapFocus.current = false;
    fileToggle.current?.focus({ preventScroll: true });
  }, [lines]);
  useEffect(() => {
    if (!disclosed || !lines.length) return;
    let current = true;
    void import('./chat-diff-highlight.runtime').then(module => module.analyzeDiffSyntax(lines, file.path, file.oldPath)).then(value => {
      if (current) setSyntax({ lines, value });
    }, () => { /* A plain diff remains readable. */ });
    return () => { current = false; };
  }, [disclosed, file.oldPath, file.path, lines]);
  useEffect(() => () => {
    inFlight.current?.abort();
    inFlight.current = undefined;
  }, [disclosed, file.path, patch]);
  const analysis = syntax?.lines === lines ? syntax.value : undefined;
  const paired = useMemo(() => pairSessionDiffLines(lines), [lines]);
  const changes = useMemo(() => words ? diffLineChangeRanges(paired) : undefined, [paired, words]);
  const folds = useMemo(() => projectDiffCodeFolds(paired, analysis?.folds ?? []), [analysis, paired]);
  const visible = useMemo(() => foldVisibility(lines, paired, folds, closed), [closed, folds, lines, paired]);
  const toggleFold = (key: DiffLine) => setClosed(previous => {
    const next = new Set(previous);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  async function revealGap(line: DiffLine, direction: SessionDiffGapDirection, trigger?: HTMLButtonElement) {
    if (!line.gap || !readContext || inFlight.current ||
        sessionDiffGapRevealCount(line.gap.count, direction) > maxVisibleLines - lines.length) return;
    const request = new AbortController();
    inFlight.current = request;
    setContextRead({ patch, gap: line, phase: 'loading' });
    try {
      const text = await readContext(request.signal);
      if (request.signal.aborted) return;
      const next = text === undefined ? null : expandSessionDiffGap(lines, line.gap, splitSessionDiffFileText(text), direction, gapLabel);
      if (!next) { setContextRead({ patch, gap: line, phase: 'failed' }); return; }
      const inserted = new Map(expanded?.inserted);
      if (!narrow && direction === 'all') {
        const previous = new Set(lines);
        inserted.set(line, new Set(next.filter(entry => !previous.has(entry))));
        next.splice(lines.indexOf(line), 0, line);
      }
      restoreGapFocus.current = Boolean(trigger && document.activeElement === trigger);
      setGaps({ base: patch, lines: next, inserted });
      setContextRead(undefined);
    } catch {
      if (!request.signal.aborted) setContextRead({ patch, gap: line, phase: 'failed' });
    } finally {
      if (inFlight.current === request) inFlight.current = undefined;
    }
  }
  function gap(line: DiffLine) {
    const inserted = expanded?.inserted.get(line);
    const collapse = () => {
      if (!inserted || inFlight.current) return;
      const byGap = new Map(expanded?.inserted);
      byGap.delete(line);
      setGaps({ base: patch, lines: lines.filter(entry => !inserted.has(entry)), inserted: byGap });
    };
    if (!line.gap || !readContext || parsed.truncated || file.truncated) return line.text;
    const count = line.gap.count;
    const loading = gapState?.phase === 'loading';
    const fits = (direction: SessionDiffGapDirection) => sessionDiffGapRevealCount(count, direction) <= maxVisibleLines - lines.length;
    if (!inserted && !fits('up')) return line.text;
    const chunk = sessionDiffGapRevealCount(count, 'up');
    const allLabel = count === 1 ? 'Mostrar la línea sin cambios' : `Mostrar las ${count} líneas sin cambios`;
    const sideLabel = (position: 'anteriores' | 'siguientes') => chunk === 1
      ? `Mostrar la línea ${position === 'anteriores' ? 'anterior' : 'siguiente'} sin cambios`
      : `Mostrar las ${chunk} líneas ${position} sin cambios`;
    return <span className="chat-review-diff__gap">
      {!inserted && (narrow || !fits('all')) ? <span className="chat-review-diff__gap-controls">
        <button type="button" aria-label={sideLabel('anteriores')} aria-disabled={loading}
          onClick={event => void revealGap(line, 'up', event.currentTarget)}><ChevronUp size={13} aria-hidden /></button>
        <button type="button" className="chat-review-diff__gap-count" aria-label={allLabel} aria-disabled={loading || !fits('all')}
          onClick={event => void revealGap(line, 'all', event.currentTarget)}>{line.text}</button>
        <button type="button" aria-label={sideLabel('siguientes')} aria-disabled={loading}
          onClick={event => void revealGap(line, 'down', event.currentTarget)}><ChevronDown size={13} aria-hidden /></button>
      </span> : <button type="button" aria-expanded={Boolean(inserted)} aria-disabled={loading}
        onClick={inserted ? collapse : () => void revealGap(line, 'all')}>
        {inserted ? 'Ocultar' : 'Mostrar'} {line.text}</button>}
      {gapState?.gap === line && <span role={gapState.phase === 'failed' ? 'alert' : 'status'}>
        {gapState.phase === 'failed' ? 'No se pudo comprobar el contexto de esta diferencia.' : 'Leyendo contexto…'}</span>}
    </span>;
  }
  const placeholder = (fold: DiffCodeFold) => <button type="button" className="chat-review-diff__placeholder" onClick={() => toggleFold(fold.key)}>
    <ChevronRight size={12} aria-hidden="true" />{fold.count} líneas plegadas · +{fold.added} −{fold.removed}
  </button>;
  const cell = (line?: DiffLine) => {
    if (line?.kind === 'skip') return <div className="chat-review-diff__skip">{gap(line)}</div>;
    const fold = line && visible.starts.get(line);
    const expandedCode = fold && !closed.has(fold.key);
    return <div className="chat-review-diff__line" data-kind={line?.kind}>
      <span className="chat-review-diff__gutter">
        {fold && <button type="button" aria-expanded={expandedCode} onClick={() => toggleFold(fold.key)}
          aria-label={`${expandedCode ? 'Plegar' : 'Desplegar'} código en la línea ${line?.lineNo ?? ''}`}>
          {expandedCode ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
        </button>}{line?.lineNo}
      </span>
      <span aria-hidden="true">{line?.kind === 'add' ? '+' : line?.kind === 'del' ? '−' : ''}</span>
      <span className="chat-review-diff__text">{line && styleLine(line, analysis?.highlighted.get(line), changes?.get(line))}</span>
    </div>;
  };
  const usable = Boolean(patch && parsed.lines.length && !file.binary);
  const status = reviewFileStatus[file.status];
  const copy = async () => {
    if (copyState === 'copying') return;
    const attempt = ++copyAttempt.current;
    clearTimeout(copyTimer.current);
    setCopyState('copying');
    let copied = false;
    try {
      await navigator.clipboard.writeText(file.path);
      copied = true;
    } catch { /* Show the clipboard failure in the same menu. */ }
    if (copyAttempt.current !== attempt) return;
    setCopyState(copied ? 'copied' : 'failed');
    copyTimer.current = window.setTimeout(() => {
      if (copyAttempt.current === attempt) setCopyState(undefined);
    }, copied ? 1500 : 2000);
  };
  const copyFeedback = copyState === 'copied' ? 'Copiado' : copyState === 'failed' ? 'No se pudo copiar' : '';
  const copyLabel = copyFeedback || 'Copiar ruta';
  const CopyIcon = copyState === 'copied' ? Check : copyState === 'failed' ? X : Copy;
  const copyAction = <DropdownMenuItem asChild aria-busy={copyState === 'copying'} onSelect={event => {
    event.preventDefault();
    void copy();
  }}>
    <button type="button" ref={copyButton} aria-label={copyLabel}>
      <CopyIcon size={14} aria-hidden="true" />{!narrow && copyLabel}
    </button>
  </DropdownMenuItem>;
  const copyStatus = <span className="sr-only" role="status">{copyFeedback}</span>;
  const copyPathRow = <div role="presentation" className="chat-review-diff__path">
    <span>Copiar ruta</span>
    <code title={file.path}>{file.path}</code>
    {copyAction}{copyStatus}
  </div>;
  const open = <DropdownMenuItem disabled={!openFile} onSelect={() => openFile?.('open')}>
    <Eye size={14} aria-hidden="true" />Abrir archivo
  </DropdownMenuItem>;
  const reveal = openFile && <DropdownMenuItem onSelect={() => openFile('reveal')}>
    <Folder size={14} aria-hidden="true" />Mostrar en el árbol de archivos
  </DropdownMenuItem>;
  const toggleFile = () => {
    if (disclosed) {
      inFlight.current?.abort();
      inFlight.current = undefined;
      setContextRead(undefined);
    }
    onToggle();
  };
  return <section aria-label="Diferencia del archivo" className="chat-review-diff">
    <header className="chat-review-diff__header">
      <button ref={fileToggle} type="button" aria-label={file.path} title={file.path} aria-expanded={disclosed} onClick={toggleFile}>
        {disclosed ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
        <FileText size={14} aria-hidden="true" />
        <span className="chat-review-diff__name">
          {file.oldPath && file.oldPath !== file.path && <span className="chat-review-diff__old-name" title={file.oldPath}>
            {file.oldPath.split('/').at(-1)} →{' '}
          </span>}
          {file.path.split('/').at(-1)}
          {narrow && status && <small>{status}</small>}
        </span>
      </button>
      <span className="chat-review-diff__header-actions">
        {!narrow && status && <small className="chat-review-diff__status">{status}</small>}
        <span className="chat-review__counts"><b>+{file.additions}</b> <em>−{file.deletions}</em></span>
        {openFile && !narrow && <button type="button" aria-label="Abrir el archivo en Archivos" onClick={() => openFile('open')}><FileText size={14} aria-hidden="true" /></button>}
        <DropdownMenu onOpenChange={menuVisibilityChanged}>
          <DropdownMenuTrigger asChild><button type="button" aria-label={`Acciones de ${file.path}`}>
            <MoreHorizontal size={15} aria-hidden="true" />
          </button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="chat-review-diff__menu" data-narrow={narrow || undefined}>
            {!narrow && <>
              {copyAction}{copyStatus}
              {open}
              {editable && canCheckEdit && <DropdownMenuItem onSelect={() => openFile?.({ editIdentity: editable })}>
                <Pencil size={14} aria-hidden="true" />Editar archivo
              </DropdownMenuItem>}
              <DropdownMenuItem onSelect={toggleFile}>
                {disclosed ? <ChevronsDownUp size={14} aria-hidden="true" /> : <ChevronsUpDown size={14} aria-hidden="true" />}
                {disclosed ? 'Contraer archivo' : 'Expandir archivo'}
              </DropdownMenuItem>
              {openFile && !file.binary && <>
                <DropdownMenuSeparator />
                {/\.(?:md|markdown)$/iu.test(file.path) && <DropdownMenuItem onSelect={() => openFile('reading')}>
                  <Eye size={14} aria-hidden="true" />Abrir Markdown con formato
                </DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => openFile('highlighted')}>
                  <CodeXml size={14} aria-hidden="true" />Abrir código fuente con resaltado
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openFile('plain')}>
                  <FileText size={14} aria-hidden="true" />Abrir código fuente sin formato
                </DropdownMenuItem>
              </>}
              {reveal && <><DropdownMenuSeparator />{reveal}</>}
              <DropdownMenuSeparator />
            </>}
            <DropdownMenuItem onSelect={() => setClosed(new Set(folds.map(fold => fold.key)))}>
              <ChevronsDownUp size={14} aria-hidden="true" />Contraer código
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setClosed(new Set(folds.filter(fold => fold.function).map(fold => fold.key)))}>
              <ListTree size={14} aria-hidden="true" />Contraer funciones y clases
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setClosed(new Set())}>
              <ChevronsUpDown size={14} aria-hidden="true" />Expandir código
            </DropdownMenuItem>
            {narrow && <><DropdownMenuSeparator />{copyPathRow}{open}{reveal}</>}
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </header>
    {disclosed && <>
      {usable ? (
        <div className="chat-review-diff__body" role="figure" aria-label="Cambios del archivo" data-split={split || undefined}
          data-wrap={wrap || undefined}
          style={{ '--review-code-width': `${(lines.reduce((width, line) => Math.max(width, line.text.length), 0) + 7) * (split ? 2 : 1)}ch` } as CSSProperties}>
          {split ? visible.rows.map((row, index) => <Fragment key={index}>
            {row.kind === 'span' ? cell(row.line) : <div className="chat-review-diff__pair">{cell(row.left)}{cell(row.right)}</div>}
            {visible.rowPlaceholders.has(row) && placeholder(visible.rowPlaceholders.get(row)!)}
          </Fragment>) : visible.lines.map((line, index) => <Fragment key={index}>
            {cell(line)}{visible.placeholders.has(line) && placeholder(visible.placeholders.get(line)!)}
          </Fragment>)}
        </div>
      ) : patch && !file.binary ? <pre>{patch}</pre> : <p>{file.binary ? 'Archivo binario' : 'Comparación sin vista previa'}</p>}
      {(file.truncated || parsed.truncated) && <p>Sólo se muestra una parte de la diferencia.</p>}
    </>}
  </section>;
}
