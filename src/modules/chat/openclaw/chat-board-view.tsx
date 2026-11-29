/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · board-view.tsx, board-tabs.tsx, board-widget-menu.tsx and styles/board.css.
 */
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import { rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ChevronRight, GripVertical, MoreHorizontal, Trash2 } from 'lucide-react';
import { Tabs } from 'radix-ui';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { nativeCanvasService, type NativeCanvasBoard } from '@/services/native-canvas.service';
import { useAuthStore } from '@/stores/auth.store';
import { shouldFetchNativeCanvasBoard, useNativeCanvasBoardStore } from '@/stores/native-canvas-board.store';
import { NativeCanvasWidgetFrame } from '../NativeCanvasBoardPanel';
import { ChatBoardReport } from './chat-board-report';
import type { ChatSendScope } from './chat-send-contract';
import './chat-board-view.css';

type SnapshotEntry = Record<string, unknown>;
type BoardTab = { id: string; title: string; position: number };
type BoardWidget = { name: string; title: string; tab: string; position: number; columns: number; rows: number; frame: string;
  pluginKind: string; contentKind: string; heightMode: string; revision: number; props: unknown };
type BoardOp =
  | { kind: 'widget_move'; name: string; tabId?: string; position?: number }
  | { kind: 'widget_resize'; name: string; sizeW: number; sizeH: number; heightMode?: 'auto' | 'fixed' }
  | { kind: 'widget_remove'; name: string };
const sizes = [
  { label: 'SM', w: 3, h: 3 }, { label: 'MD', w: 6, h: 4 },
  { label: 'LG', w: 8, h: 6 }, { label: 'XL', w: 12, h: 8 },
];
const boardTabsLabel = 'Pestañas del dashboard';
const boardScopeError = 'El panel recibido no corresponde a esta sesión.';
const object = (value: unknown): SnapshotEntry | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as SnapshotEntry : undefined;
const finite = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const span = (value: unknown, maximum: number, fallback: number) => Math.min(maximum, Math.max(1, Math.round(finite(value, fallback))));

function readTabs(tabs: unknown[] = []): BoardTab[] {
  return tabs.flatMap((value, index) => {
    const tab = object(value);
    const id = tab?.tab_id;
    if (!tab || typeof id !== 'string' || !id) return [];
    return [{ id, title: typeof tab.title === 'string' ? tab.title : `Pestaña ${index + 1}`, position: finite(tab.position, index) }];
  }).sort((left, right) => left.position - right.position || left.id.localeCompare(right.id));
}

function readWidgets(entries: unknown[] = []): BoardWidget[] {
  return entries.flatMap((value, index) => {
    const widget = object(value);
    if (!widget || typeof widget.name !== 'string' || !widget.name) return [];
    const { name, title, presentation, props } = widget;
    const { tab_id: tab, plugin_kind: pluginKind, content_kind: contentKind, height_mode: heightMode } = widget;
    return [{ name, title: typeof title === 'string' ? title : name, tab: typeof tab === 'string' ? tab : '',
      position: finite(widget.position, index), columns: span(widget.size_w, 12, 12),
      rows: span(widget.size_h, 20, 5), frame: presentation === 'frameless' || presentation === 'full-bleed' ? presentation : 'card',
      pluginKind: typeof pluginKind === 'string' ? pluginKind : '', contentKind: typeof contentKind === 'string' ? contentKind : '',
      heightMode: typeof heightMode === 'string' ? heightMode : '', revision: finite(widget.revision, 0), props }];
  }).sort((left, right) => left.position - right.position || left.name.localeCompare(right.name));
}

function selectionKey(scope: ChatSendScope) {
  return `micelclaw.chat.board-tab:${JSON.stringify([scope.principal, scope.sessionKey, scope.sessionId])}`;
}

function readSelection(key: string): string | null {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function writeSelection(key: string, tabId: string) {
  try { sessionStorage.setItem(key, tabId); } catch { /* The board still works in this pane. */ }
}

export function ChatBoardView({ scope, presented, readOnly, sendWidgetPrompt, controls }: {
  scope: ChatSendScope; presented: boolean; readOnly?: boolean; sendWidgetPrompt: (prompt: string) => boolean;
  controls: () => ReactNode;
}) {
  const { conversationId, principal, sessionKey } = scope;
  const storeState = useNativeCanvasBoardStore(state => state.byConversation.get(conversationId));
  const actor = useAuthStore(state => `${state.user?.id ?? ''}:${state.sessionGeneration}`);
  const selection = selectionKey(scope);
  const contentId = useId();
  const [selected, setSelected] = useState(() => readSelection(selection));
  const [retained, setRetained] = useState<{ snapshot?: NativeCanvasBoard; tab?: string; widgets: ReadonlySet<string> }>(
    () => ({ widgets: new Set() }));
  const [mutation, setMutation] = useState(false);
  const inFlight = useRef(false);
  const [actionError, setActionError] = useState<string>();
  const tabFocus = useRef<HTMLButtonElement>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const isCurrentActor = useCallback(() => {
    const auth = useAuthStore.getState();
    return !!auth.user && `${auth.user.id}:${auth.sessionGeneration}` === principal;
  }, [principal]);
  const load = useCallback(async () => {
    const store = useNativeCanvasBoardStore.getState();
    const cached = store.byConversation.get(conversationId);
    if (!isCurrentActor() || cached?.loading) return;
    if (cached?.board && cached.board.session_key !== sessionKey) store.clear(conversationId);
    const epoch = store.setLoading(conversationId);
    const current = () => isCurrentActor() && useNativeCanvasBoardStore.getState().byConversation.get(conversationId)?.epoch === epoch;
    try {
      const board = await nativeCanvasService.board(conversationId);
      if (!current()) return;
      if (board.session_key !== sessionKey) store.setError(conversationId, boardScopeError, epoch);
      else store.setBoard(conversationId, board, epoch, 'load');
    } catch (error) {
      if (!current()) return;
      if (object(error)?.status === 403) store.revoke(conversationId);
      else store.setError(conversationId, 'No se pudo cargar el panel.', epoch);
    }
  }, [conversationId, isCurrentActor, sessionKey]);

  useEffect(() => {
    const board = storeState?.board;
    const cachedMismatch = board && board.session_key !== sessionKey && !storeState?.loading && !storeState?.error;
    if (presented && (shouldFetchNativeCanvasBoard(storeState) || cachedMismatch)) void load();
  }, [storeState, load, presented, sessionKey]);

  const fresh = actor === principal && !storeState?.error && !storeState?.loading && storeState?.board?.session_key === sessionKey
    ? storeState.board : undefined;
  const snapshot = fresh ?? (actor === principal && storeState && !storeState.error ? retained.snapshot : undefined);
  const canEdit = !readOnly && fresh?.can_edit === true;
  const tabs = readTabs(snapshot?.tabs);
  const active = tabs.some(tab => tab.id === selected) ? selected! : tabs[0]?.id ?? '';
  const widgets = readWidgets(snapshot?.widgets);
  const visibleWidgets = active ? widgets.filter(widget => widget.tab === active) : widgets;
  const visibleNames = new Set(visibleWidgets.map(widget => widget.name));
  // Revalidation keeps existing frame nodes mounted, without publishing or
  // enabling them until the conversation-authorized reader returns.
  if (fresh && (retained.snapshot !== fresh || retained.tab !== active)) {
    setRetained({ snapshot: fresh, tab: active, widgets: new Set(widgets
      .filter(widget => visibleNames.has(widget.name) || retained.widgets.has(widget.name)).map(widget => widget.name)) });
  }
  const primary = visibleWidgets.length === 1 ? visibleWidgets[0] : undefined;
  const page = primary?.columns === 12 && (primary.pluginKind === 'session:website' || primary.pluginKind === 'browser:dashboard');
  const selectTab = (id: string) => {
    setSelected(id);
    writeSelection(selection, id);
  };

  async function apply(op: BoardOp) {
    const store = useNativeCanvasBoardStore.getState();
    const current = store.byConversation.get(conversationId);
    if (!presented || !canEdit || !isCurrentActor() || !current?.board?.can_edit || current.board.session_key !== sessionKey || current.loading ||
      current.revision === null || inFlight.current) return false;
    inFlight.current = true;
    setMutation(true);
    setActionError(undefined);
    try {
      const board = await nativeCanvasService.updateBoard(conversationId, current.revision, [op]);
      if (!isCurrentActor()) return false;
      if (board.session_key !== sessionKey) {
        store.setError(conversationId, boardScopeError, current.epoch);
        return false;
      }
      // The socket may invalidate before the PATCH response arrives. Its
      // epoch is authoritative for refreshing, never for replaying a write.
      if (useNativeCanvasBoardStore.getState().byConversation.get(conversationId)?.epoch === current.epoch) {
        store.setBoard(conversationId, board, current.epoch);
      }
      return true;
    } catch (error) {
      if (!isCurrentActor()) return false;
      const status = object(error)?.status;
      if (status === 403) store.revoke(conversationId);
      else {
        setActionError(status === 409 ? 'El panel cambió en otra pantalla. Se ha vuelto a consultar antes de guardar.'
          : 'No se pudo confirmar el cambio. Comprueba el panel antes de repetirlo.');
        await load();
      }
      return false;
    } finally {
      inFlight.current = false;
      setMutation(false);
    }
  }

  function moveWidget(event: DragEndEvent) {
    const name = String(event.active.id);
    const position = visibleWidgets.findIndex(widget => widget.name === event.over?.id);
    if (position < 0 || name === event.over?.id) return;
    void apply({ kind: 'widget_move', name, ...(active ? { tabId: active } : {}), position });
  }

  function prompt(text: string) {
    return !readOnly && presented && isCurrentActor() && window.confirm(`El widget quiere enviar este mensaje a la conversación:\n\n${text}`) && sendWidgetPrompt(text);
  }

  if (!snapshot) {
    const error = storeState?.error;
    return <>{controls()}<div className="chat-board-view__state" role={error ? 'alert' : 'status'}>
      {error ?? 'Cargando panel…'}
      {error && error !== 'Ya no tienes acceso a este Canvas.' &&
        <button className="btn btn--ghost btn--sm" type="button" onClick={() => void load()}>Reintentar</button>}
    </div></>;
  }

  return <>
    {controls()}
    {!fresh && <div className="chat-board-view__state" role="status">Consultando panel…</div>}
    <section className="chat-board-view" aria-label="Panel de la conversación" data-board-revision={fresh?.revision ?? ''}
      hidden={!fresh} inert={!fresh}>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={moveWidget}>
        {tabs.length > 1 && <BoardTabs tabs={tabs} active={active} contentId={contentId} selectTab={selectTab} tabFocus={tabFocus} />}
        <div id={contentId} role={tabs.length > 1 ? 'tabpanel' : undefined}
          aria-labelledby={tabs.length > 1 ? `${contentId}-tab-${active}` : undefined}>
          <SortableContext items={visibleWidgets.map(widget => widget.name)} strategy={rectSortingStrategy}>
            <div className="chat-board-view__grid" data-page={page || undefined} role="list" aria-label="Widgets del panel" hidden={!visibleWidgets.length}>
              {widgets.filter(widget => visibleNames.has(widget.name) || retained.widgets.has(widget.name))
                .map(widget => <WidgetCell key={widget.name} widget={widget} tabs={tabs} conversationId={conversationId}
                  hidden={!visibleNames.has(widget.name)} presented={presented && !!fresh && visibleNames.has(widget.name)}
                  canEdit={canEdit} busy={mutation} prompt={prompt} apply={apply} />)}
            </div>
          </SortableContext>
          {visibleWidgets.length === 0 && <div className="chat-board-view__empty" data-test-id="board-empty">
            <span aria-hidden="true">＋</span>
            <strong>Un panel despejado, listo para trabajar</strong>
            <span>Tu agente puede fijar widgets aquí. Prueba a pedirle una tarjeta de estado.</span>
          </div>}
        </div>
      </DndContext>
      {actionError && <p className="chat-board-view__error" role="alert">{actionError}</p>}
    </section>
  </>;
}

function BoardTabs({ tabs, active, contentId, selectTab, tabFocus }: {
  tabs: BoardTab[]; active: string; contentId: string; selectTab: (id: string) => void;
  tabFocus: React.RefObject<HTMLButtonElement | null>;
}) {
  const current = tabs.find(tab => tab.id === active);
  const visible = tabs.slice(0, 6);
  if (current && !visible.includes(current)) visible[5] = current;
  const overflow = tabs.filter(tab => !visible.includes(tab));
  useEffect(() => {
    const tab = tabFocus.current;
    if (!tab || !tab.parentElement) return;
    const viewport = tab.parentElement;
    const reveal = () => {
      const { left, right } = tab.getBoundingClientRect();
      const parent = viewport.getBoundingClientRect();
      if (left < parent.left) viewport.scrollBy({ left: left - parent.left });
      else if (right > parent.right) viewport.scrollBy({ left: right - parent.right });
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(viewport);
    observer.observe(tab);
    return () => observer.disconnect();
  }, [active, tabFocus]);
  return <nav className="chat-board-view__tabs" aria-label={boardTabsLabel}>
    <Tabs.Root value={active} activationMode="manual" onValueChange={selectTab}>
      <Tabs.List className="chat-board-view__track" aria-label={boardTabsLabel}>
        {visible.map(tab => <Tabs.Trigger key={tab.id} value={tab.id} className="chat-board-view__tab"
          id={`${contentId}-tab-${tab.id}`} aria-controls={contentId}
          ref={tab.id === active ? tabFocus : undefined}>{tab.title}</Tabs.Trigger>)}
      </Tabs.List>
    </Tabs.Root>
    {overflow.length > 0 && <DropdownMenu>
      <DropdownMenuTrigger asChild><button className="btn btn--ghost btn--icon" type="button" aria-label="Más pestañas">
        <MoreHorizontal size={15} aria-hidden />
      </button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {overflow.map(tab => <DropdownMenuItem key={tab.id} onSelect={() => selectTab(tab.id)}>{tab.title}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>}
  </nav>;
}

function WidgetCell({ widget, tabs, conversationId, hidden, presented, canEdit, busy, prompt, apply }: {
  widget: BoardWidget; tabs: BoardTab[]; conversationId: string; hidden: boolean; presented: boolean; canEdit: boolean; busy: boolean;
  prompt: (prompt: string) => boolean; apply: (op: BoardOp) => Promise<boolean>;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: widget.name, disabled: !canEdit || busy || hidden });
  const targetTabs = tabs.filter(tab => tab.id !== widget.tab);
  const style = { '--board-widget-columns': widget.columns, '--board-widget-rows': widget.rows,
    transform: CSS.Transform.toString(transform), transition } as CSSProperties;
  const resize = (sizeW: number, sizeH: number, heightMode: 'auto' | 'fixed') =>
    void apply({ kind: 'widget_resize', name: widget.name, sizeW, sizeH, heightMode });

  return <div className="chat-board-view__widget" ref={setNodeRef} role="listitem" aria-label={widget.title}
    tabIndex={canEdit ? 0 : undefined} data-frame={widget.frame} data-report={widget.pluginKind === 'session:report' || undefined}
    hidden={hidden} inert={hidden} style={style} data-dragging={isDragging || undefined}>
    <header className="chat-board-view__widget-bar">
      {canEdit && <button type="button" className="btn btn--ghost btn--icon" aria-label={`Arrastrar ${widget.title}`}
        ref={setActivatorNodeRef} {...attributes} {...listeners} disabled={busy}>
        <GripVertical size={15} aria-hidden />
      </button>}
      <span>{widget.title}</span>
      {canEdit && <DropdownMenu>
        <DropdownMenuTrigger asChild><button className="btn btn--ghost btn--icon" type="button" aria-label={`Opciones de ${widget.title}`} disabled={busy}>
          <MoreHorizontal size={15} aria-hidden />
        </button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {targetTabs.length > 0 && <DropdownMenuSub>
            <DropdownMenuSubTrigger>Mover a pestaña <ChevronRight size={14} aria-hidden /></DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {targetTabs.map(tab => <DropdownMenuItem key={tab.id} onSelect={() => void apply({ kind: 'widget_move', name: widget.name, tabId: tab.id })}>
                {tab.title}
              </DropdownMenuItem>)}
            </DropdownMenuSubContent>
          </DropdownMenuSub>}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Tamaño <ChevronRight size={14} aria-hidden /></DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {sizes.map(size => <DropdownMenuItem key={size.label} role="menuitemradio"
                aria-checked={size.w === widget.columns && size.h === widget.rows}
                onSelect={() => resize(size.w, size.h, 'fixed')}>{size.label} · {size.w} × {size.h}</DropdownMenuItem>)}
              {widget.contentKind === 'html' && <DropdownMenuItem role="menuitemcheckbox" aria-checked={widget.heightMode !== 'fixed'}
                onSelect={() => resize(widget.columns, widget.rows, widget.heightMode === 'fixed' ? 'auto' : 'fixed')}>Altura automática</DropdownMenuItem>}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void apply({ kind: 'widget_remove', name: widget.name })}>
            <Trash2 size={14} aria-hidden /> Quitar widget
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>}
    </header>
    {widget.pluginKind === 'session:report' ? <ChatBoardReport title={widget.title} props={widget.props} />
      : <NativeCanvasWidgetFrame key={widget.revision} conversationId={conversationId} name={widget.name} title={widget.title}
        onPrompt={prompt} presented={presented} />}
  </div>;
}
