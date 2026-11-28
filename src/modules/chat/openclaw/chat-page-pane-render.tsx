/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/pages/chat/chat-page-pane-render.tsx
 */

import { Fragment, useEffect, useRef, useState, type DragEvent, type ReactNode, type Ref } from 'react';
import { cn } from '@/lib/utils';
import { findPane, splitRatio, type ChatSplitColumn, type ChatSplitLayout, type ChatSplitPane } from './chat-split-layout';
import { ResizableDivider } from './resizable-divider';
import { resolveSplitDropZone, SESSION_DRAG_MIME, splitDropIndicatorRect, type SplitDropRect, type SplitDropZone } from './split-drop-zone';
import './chat-split-layout.css';

type PaneCell = {
  active: boolean;
  ownerKey: string;
  pane: ChatSplitPane;
  panePosition: { column: number; row: number };
  sessionSlots: readonly (string | undefined)[];
  unbound: boolean;
  weight: number;
};
export type SplitRenderOptions = {
  principal: string;
  presented: boolean;
  narrow: boolean;
  splitMode: boolean;
  retainedSessions: ReadonlyMap<string, readonly (string | undefined)[]>;
  unboundPaneIds?: ReadonlySet<string>;
  onResizePanes: (columnId: string, paneIndex: number, ratio: number) => void;
  onResizeColumns: (columnIndex: number, ratio: number) => void;
  onResizeEnd: () => void;
  onFocusPane: (paneId: string) => void;
  onClosePane?: (paneId: string) => void;
  renderSession: (view: ChatPageSessionView) => ReactNode;
};
export type ChatPageSessionView = {
  ownerKey: string;
  paneId: string;
  sessionKey: string;
  paneLabel: string;
  presented: boolean;
  active: boolean;
};

export function createChatPageSnapshot(layout: ChatSplitLayout, options: SplitRenderOptions) {
  const cells = new Map(layout.columns.flatMap((column, columnIndex) => column.panes.map((pane, paneIndex) => {
    const weight = column.paneWeights[paneIndex];
    if (weight === undefined) throw new Error('Missing rendered split pane weight');
    return [pane.id, {
      active: options.presented && pane.id === layout.activePaneId,
      ownerKey: JSON.stringify([options.principal, column.id, pane.id]),
      pane,
      panePosition: { column: columnIndex + 1, row: paneIndex + 1 },
      sessionSlots: options.retainedSessions.get(pane.id) ?? [],
      unbound: options.unboundPaneIds?.has(pane.id) ?? false,
      weight,
    } satisfies PaneCell] as const;
  })));
  return { layout, options, cells };
}
type ChatPageSnapshot = ReturnType<typeof createChatPageSnapshot>;

function ChatPageSession({ cell, options, sessionKey }: { cell: PaneCell; options: SplitRenderOptions; sessionKey: string }) {
  const visible = sessionKey === cell.pane.sessionKey;
  const presented = options.presented && visible && (!options.narrow || cell.active);
  const active = cell.active && visible;
  return <div className={cn('chat-pane-cache__pane', {
    'chat-pane-cache__pane--visible': visible,
    'chat-pane-cache__pane--active': active,
    'chat-split-view__pane': options.splitMode,
  })} data-chat-conversation={sessionKey} aria-hidden={!presented} inert={!presented}>
    {options.renderSession({ ownerKey: cell.ownerKey, paneId: cell.pane.id, sessionKey,
      paneLabel: `Columna ${cell.panePosition.column}, fila ${cell.panePosition.row}`, presented, active })}
  </div>;
}

function ChatPagePaneCell({ cell, options }: { cell: PaneCell; options: SplitRenderOptions }) {
  return <div className={cn('chat-split-view__cell', {
    'chat-split-view__cell--active': options.splitMode && cell.active,
    'chat-split-view__cell--narrow-hidden': options.narrow && !cell.active,
  })} data-chat-pane-id={cell.pane.id} aria-current={options.splitMode && cell.active ? 'true' : undefined}
    style={{ flex: `${options.narrow ? 1 : cell.weight} 1 0` }}
    onPointerDown={() => options.onFocusPane(cell.pane.id)} onFocus={() => options.onFocusPane(cell.pane.id)}>
    <div className="chat-pane-cache">
      {cell.unbound && <div className="chat-split-view__unbound" data-unbound-pane-id={cell.pane.id} tabIndex={0}
        role="region" aria-label="Elegir conversación">
        <strong>Elige una conversación</strong>
        <p>Esta división aún no tiene una conversación.</p>
        {options.onClosePane && <button type="button" className="btn" onClick={() => options.onClosePane?.(cell.pane.id)}>
          Cerrar división
        </button>}
      </div>}
      {!cell.unbound && cell.sessionSlots.map(sessionKey => sessionKey !== undefined
        ? <ChatPageSession key={JSON.stringify([cell.ownerKey, sessionKey])} cell={cell} options={options} sessionKey={sessionKey} />
        : null)}
    </div>
  </div>;
}

function SplitDivider({ index, column, snapshot }: { index: number; column?: ChatSplitColumn; snapshot: ChatPageSnapshot }) {
  const { layout, options } = snapshot;
  return <ResizableDivider orientation={column ? 'horizontal' : 'vertical'}
    splitRatio={splitRatio(column?.paneWeights ?? layout.columnWeights, index, column ? 'split pane weight' : 'split column weight')}
    onResize={ratio => column ? options.onResizePanes(column.id, index, ratio) : options.onResizeColumns(index, ratio)}
    onResizeEnd={options.onResizeEnd} />;
}

function SplitLayout({ snapshot }: { snapshot: ChatPageSnapshot }) {
  const { layout, options } = snapshot;
  return <div className={cn('chat-split-view', {
    'chat-split-view--narrow': options.narrow,
    'chat-split-view--active-cell': options.splitMode && options.presented && findPane(layout, layout.activePaneId) !== null,
  })}>
    {layout.columns.map((column, columnIndex) => <Fragment key={column.id}>
      <div className={cn('chat-split-view__column', {
        'chat-split-view__column--narrow-hidden': options.narrow && !column.panes.some(pane => pane.id === layout.activePaneId),
      })} style={{ flex: `${options.narrow ? 1 : layout.columnWeights[columnIndex]} 1 0` }}>
        {column.panes.map((pane, paneIndex) => <Fragment key={pane.id}>
          <ChatPagePaneCell cell={snapshot.cells.get(pane.id)!} options={options} />
          {!options.narrow && paneIndex < column.panes.length - 1 && <SplitDivider index={paneIndex} column={column} snapshot={snapshot} />}
        </Fragment>)}
      </div>
      {!options.narrow && columnIndex < layout.columns.length - 1 && <SplitDivider index={columnIndex} snapshot={snapshot} />}
    </Fragment>)}
  </div>;
}

export type DropIndicator = { paneId: string; zone: SplitDropZone; rect: SplitDropRect };
type SessionDrop = (conversationId: string, paneId: string, zone: SplitDropZone) => void;

function locateDrop(container: HTMLElement, target: EventTarget | null, x: number, y: number): DropIndicator | null {
  const pane = target instanceof Element ? target.closest<HTMLElement>('[data-chat-pane-id]') : null;
  const paneId = pane?.dataset.chatPaneId;
  if (!paneId || !pane || !container.contains(pane)) return null;
  const paneRect = pane.getBoundingClientRect();
  if (!paneRect.width || !paneRect.height) return null;
  const zone = resolveSplitDropZone(paneRect, x, y);
  const rect = splitDropIndicatorRect(paneRect, zone);
  const outer = container.getBoundingClientRect();
  return { paneId, zone, rect: { ...rect, left: rect.left - outer.left, top: rect.top - outer.top } };
}

export function ChatPageBody({ snapshot, containerRef, templateReview, onSessionDrop }: {
  snapshot: ChatPageSnapshot | null;
  containerRef?: Ref<HTMLDivElement>;
  templateReview?: ReactNode;
  onSessionDrop?: SessionDrop;
}) {
  const [indicator, setIndicator] = useState<DropIndicator | null>(null);
  const frame = useRef<number | undefined>(undefined);
  const pending = useRef<Parameters<typeof locateDrop> | undefined>(undefined);
  const canDrop = Boolean(snapshot?.options.presented && !snapshot?.options.narrow && onSessionDrop);
  useEffect(() => {
    const cancel = () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
      pending.current = undefined;
      setIndicator(null);
    };
    window.addEventListener('dragend', cancel);
    return () => { window.removeEventListener('dragend', cancel); if (frame.current !== undefined) cancelAnimationFrame(frame.current); };
  }, []);
  function handleOver(event: DragEvent<HTMLDivElement>) {
    if (!canDrop || !event.dataTransfer.types.includes(SESSION_DRAG_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    pending.current = [event.currentTarget, event.target, event.clientX, event.clientY];
    if (frame.current !== undefined) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      const point = pending.current;
      if (point && point[0].isConnected) setIndicator(locateDrop(...point));
    });
  }
  function clear() {
    pending.current = undefined;
    setIndicator(null);
  }
  if (!snapshot) return null;
  const center = indicator?.zone.kind === 'center';
  return <div className="chat-split-view__drop-container" data-openclaw-chat-port ref={containerRef}
    onDragOver={handleOver} onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) clear();
    }} onDrop={event => {
      if (!canDrop || !event.dataTransfer.types.includes(SESSION_DRAG_MIME)) return;
      event.preventDefault();
      const destination = locateDrop(event.currentTarget, event.target, event.clientX, event.clientY);
      const conversationId = event.dataTransfer.getData(SESSION_DRAG_MIME).trim();
      clear();
      if (destination && conversationId) onSessionDrop?.(conversationId, destination.paneId, destination.zone);
    }}>
    <SplitLayout snapshot={snapshot} />
    {templateReview}
    {canDrop && indicator && <div className={cn('chat-split-view__drop-indicator', center && 'chat-split-view__drop-indicator--center')}
      style={indicator.rect}>
      <span className="chat-split-view__drop-indicator-label">{center ? 'Soltar para abrir aquí' : 'Soltar para dividir'}</span>
    </div>}
  </div>;
}
