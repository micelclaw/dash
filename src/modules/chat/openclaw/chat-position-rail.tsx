/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-position-projection, chat-position-rail-view and message-layout.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import MarkdownRenderer from '@/components/markdown/MarkdownRenderer';
import type { ThreadGroup } from './chat-thread-grouping';
import { ChatSpeakerAvatar, type ChatSpeaker } from './chat-speaker-avatar';

type PositionMark = { id: string; anchor: string; role: ThreadGroup['role']; text: string; author: string; speaker?: ChatSpeaker; final?: true };
const markerHeight = 12;
const markerHint = 'Intro para ir al mensaje. Usa las flechas para recorrer el historial.';
// An inert preview must not fetch media from the text it is previewing.
const previewComponents = { img: ({ alt }: { alt?: string }) => alt ? <span>{alt}</span> : null };

function previewMarkdown(text: string) {
  const excerpt = text.trim().slice(0, 140);
  return excerpt.replace(/[\uD800-\uDBFF]$/u, '');
}

function projectPositions(groups: readonly ThreadGroup[]) {
  const marks = new Map<string, PositionMark>();
  for (const group of groups) {
    for (const row of group.messages) {
      if (!row.text.trim() && !row.attachments?.length && !row.inlineApps?.length && !row.error) continue;
      const id = group.role === 'user' ? row.key : row.runId ? `run:${row.runId}` : group.key;
      const existing = marks.get(id);
      if (existing?.final && !row.completesTurn) continue;
      marks.set(id, { id, anchor: existing?.anchor ?? row.key, role: group.role, text: row.text || row.error || '',
        author: group.senderLabel || (group.role === 'user' ? 'Usuario' : 'Agente'), speaker: group.speaker, final: row.completesTurn });
    }
  }
  return [...marks.values()];
}

export function ChatPositionRail({ groups, streaming, viewport, presented, mountedRows, revealMessage }: {
  groups: readonly ThreadGroup[]; streaming?: ThreadGroup; viewport: RefObject<HTMLDivElement | null>; presented: boolean;
  mountedRows: string; revealMessage: (messageKey: string) => void;
}) {
  const savedMarkers = useMemo(() => projectPositions(groups), [groups]);
  const stream = streaming?.messages[0];
  const streamId = streaming?.runId && `run:${streaming.runId}`;
  const savedRun = streamId ? savedMarkers.find(mark => mark.id === streamId) : undefined;
  let markers = savedMarkers;
  if (streamId && stream?.text.trim() && !savedRun?.final) {
    const current: PositionMark = { id: streamId, anchor: savedRun?.anchor ?? stream.key, role: 'assistant',
      text: stream.text, author: savedRun?.author ?? streaming?.senderLabel ?? 'Agente', speaker: savedRun?.speaker ?? streaming?.speaker };
    markers = savedRun ? savedMarkers.map(mark => mark === savedRun ? current : mark) : [...savedMarkers, current];
  }
  const liveAnchor = !savedRun && stream?.text.trim() ? stream.key : undefined;
  // Stream preview text does not change the DOM targets the observer follows.
  const targets = useMemo(() => {
    const anchors = new Map(savedMarkers.map(mark => [mark.anchor, mark.id]));
    if (liveAnchor && streamId) anchors.set(liveAnchor, streamId);
    return anchors;
  }, [savedMarkers, liveAnchor, streamId]);
  const [regionHeight, setRegionHeight] = useState(0);
  const [observed, setObserved] = useState<ReadonlySet<string>>(() => new Set());
  const [roving, setRoving] = useState<string>();
  const [hovered, setHovered] = useState<string>();
  const [dismissed, setDismissed] = useState(false);
  const [railScroll, setRailScroll] = useState({ top: 0, height: 0 });
  const track = useRef<HTMLDivElement>(null);
  const focusPending = useRef<string | undefined>(undefined);
  const controls = useRef(new Map<string, HTMLButtonElement>());
  const activeIndex = markers.findLastIndex(mark => observed.has(mark.id));
  const active = markers[activeIndex]?.id;
  const tabStop = markers.find(mark => mark.id === roving)?.id ?? active ?? markers[0]?.id;
  const visible = regionHeight > 0 && markers.length > 0;
  const previewId = dismissed ? undefined : hovered ?? roving;
  const previewIndex = previewId ? markers.findIndex(mark => mark.id === previewId) : -1;
  const preview = markers[previewIndex];
  const excerpt = preview && previewMarkdown(preview.text);
  const previewCenter = (previewIndex + 0.5) * markerHeight - railScroll.top;

  useLayoutEffect(() => {
    const port = viewport.current;
    const content = port?.querySelector('.chat-thread-inner');
    if (!presented || !port || !content) return;
    const measure = () => {
      const bounds = port.getBoundingClientRect();
      // e31bbf0 · chat-transcript-geometry: measure the gutter of this pane,
      // including when a split or the chosen transcript width removes it.
      const gutter = content.getBoundingClientRect().left - (bounds.left + port.clientLeft);
      const overflow = bounds.height >= 360 && port.scrollHeight - port.clientHeight > 12;
      const canShow = gutter >= 68 && overflow;
      if (!canShow) {
        if (track.current?.contains(document.activeElement)) port.focus({ preventScroll: true });
        setRoving(undefined);
        setHovered(undefined);
        focusPending.current = undefined;
      }
      setRegionHeight(canShow ? (port.closest<HTMLElement>('.chat-main__conversation') ?? port).clientHeight : 0);
    };
    const layout = new ResizeObserver(measure);
    layout.observe(port);
    layout.observe(content);
    const next = new Set<string>();
    const intersect = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = targets.get((entry.target as HTMLElement).dataset.chatMessageKey ?? '');
        if (!id) continue;
        if (entry.isIntersecting) next.add(id); else next.delete(id);
      }
      setObserved(new Set(next));
    }, { root: port });
    port.querySelectorAll<HTMLElement>('[data-chat-message-key]').forEach(row => {
      if (targets.has(row.dataset.chatMessageKey ?? '')) intersect.observe(row);
    });
    return () => { layout.disconnect(); intersect.disconnect(); };
  }, [targets, mountedRows, presented, viewport]);

  useLayoutEffect(() => {
    const port = track.current;
    if (!port || !presented || !visible) return;
    const measure = () => setRailScroll({ top: port.scrollTop, height: port.clientHeight });
    measure();
    const layout = new ResizeObserver(measure);
    layout.observe(port);
    // Stop native scroll input here before the transcript's history listeners.
    const stopInput = (event: Event) => event.stopPropagation();
    const inputTypes = ['wheel', 'touchstart', 'touchmove'];
    for (const type of inputTypes) port.addEventListener(type, stopInput, { passive: true });
    return () => {
      layout.disconnect();
      for (const type of inputTypes) port.removeEventListener(type, stopInput);
    };
  }, [presented, visible]);

  const fitMarker = (index: number) => {
    const port = track.current;
    if (!port || index < 0) return;
    const top = index * markerHeight;
    const bottom = top + markerHeight;
    if (top < port.scrollTop) port.scrollTop = top;
    else if (bottom > port.scrollTop + port.clientHeight) port.scrollTop = bottom - port.clientHeight;
  };
  useLayoutEffect(() => {
    if (!visible || !active || track.current?.contains(document.activeElement)) return;
    fitMarker(activeIndex);
  }, [active, activeIndex, visible]);

  useLayoutEffect(() => {
    const id = focusPending.current;
    const target = id && controls.current.get(id);
    if (!target) return;
    focusPending.current = undefined;
    target.focus({ preventScroll: true });
  });

  useEffect(() => {
    if (!presented || !visible || !previewId) return;
    const dismissPreview = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setDismissed(true);
      setHovered(undefined);
      if (track.current?.contains(document.activeElement)) viewport.current?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', dismissPreview);
    return () => window.removeEventListener('keydown', dismissPreview);
  }, [presented, previewId, viewport, visible]);

  if (!presented || !visible) return null;
  const first = Math.max(0, Math.floor(railScroll.top / markerHeight) - 3);
  const end = Math.min(markers.length, first + Math.ceil(railScroll.height / markerHeight) + 7);
  const indexes = new Set(Array.from({ length: Math.max(0, end - first) }, (_, offset) => first + offset));
  const retained = markers.findIndex(mark => mark.id === tabStop);
  if (retained >= 0) indexes.add(retained);
  const hoveredIndex = hovered ? markers.findIndex(mark => mark.id === hovered) : -1;
  return <nav className="chat-position-rail" aria-label="Posición en el historial"
    style={{ '--chat-position-rail-count': markers.length, '--chat-position-rail-viewport-height': `${regionHeight}px` } as CSSProperties}
    onPointerLeave={() => setHovered(undefined)}>
    <div className="chat-position-rail__track">
      <div ref={track} className="chat-position-rail__marks" role="list" aria-label="Posición en el historial"
        data-overflow-top={railScroll.top > 0 || undefined}
        data-overflow-bottom={railScroll.top + railScroll.height < markers.length * markerHeight - 1 || undefined}
        onScroll={event => setRailScroll({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setRoving(undefined);
        }}>
        <div className="chat-position-rail__virtual-space">
          {[...indexes].sort((left, right) => left - right).map(index => {
            const mark = markers[index]!;
            const label = mark.role === 'user' ? 'Mensaje del usuario' : `Respuesta de ${mark.author}`;
            const hoverDistance = Math.abs(index - hoveredIndex);
            return <div key={mark.id} className="chat-position-rail__item" role="listitem"
              data-hovered={hovered === mark.id || undefined}
              data-hover-distance={hoveredIndex >= 0 && hoverDistance > 0 && hoverDistance <= 3 ? hoverDistance : undefined}
              aria-posinset={index + 1} aria-setsize={markers.length}>
              <button type="button" tabIndex={mark.id === tabStop ? 0 : -1}
                className="chat-position-rail__marker" data-visible={observed.has(mark.id) || undefined}
                style={{ top: index * markerHeight }}
                ref={element => { if (element) controls.current.set(mark.id, element); else controls.current.delete(mark.id); }}
                aria-current={mark.id === active} aria-label={`${label} ${index + 1} de ${markers.length}`}
                aria-description={previewId === mark.id && excerpt ? `${mark.author}. ${excerpt.replace(/\s+/gu, ' ')}. ${markerHint}` : markerHint}
                onPointerEnter={() => { setHovered(mark.id); setDismissed(false); }}
                onFocus={event => {
                  if (event.currentTarget.matches(':focus-visible')) fitMarker(index);
                  setRoving(mark.id);
                  setDismissed(false);
                }}
                onClick={() => revealMessage(mark.anchor)}
                onKeyDown={event => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === 'PageUp' || event.key === 'PageDown') event.stopPropagation();
                  const next = ['ArrowUp', 'ArrowLeft'].includes(event.key) ? index - 1
                    : ['ArrowDown', 'ArrowRight'].includes(event.key) ? index + 1
                      : event.key === 'Home' ? 0 : event.key === 'End' ? markers.length - 1 : undefined;
                  if (next === undefined) return;
                  event.preventDefault();
                  event.stopPropagation();
                  const target = Math.max(0, Math.min(markers.length - 1, next));
                  const id = markers[target]!.id;
                  fitMarker(target);
                  const control = controls.current.get(id);
                  if (control) control.focus({ preventScroll: true });
                  else {
                    focusPending.current = id;
                    setRoving(id);
                  }
                }}>
                <span className="chat-position-rail__tick" aria-hidden="true" />
              </button>
            </div>;
          })}
        </div>
      </div>
      {preview && previewCenter >= 0 && previewCenter <= railScroll.height &&
        <div className="chat-position-rail__preview" style={{ top: previewCenter }} aria-hidden="true">
          <div className="chat-position-rail__preview-header">
            <ChatSpeakerAvatar speaker={preview.speaker} role={preview.role} size={17} />
            <span className="chat-position-rail__preview-label">{preview.author}</span>
          </div>
          <div className="chat-position-rail__preview-copy" inert>
            {excerpt ? <MarkdownRenderer content={excerpt} components={previewComponents} highlight={false} /> : 'Vista previa no disponible'}
          </div>
        </div>}
    </div>
  </nav>;
}
