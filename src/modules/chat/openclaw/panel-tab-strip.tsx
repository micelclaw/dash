/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/components/panel-tab-strip-solid.tsx and panel-tab-strip.css.
 */
import { Plus, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import './panel-tab-strip.css';

export type PanelTab = {
  id: string;
  domId: string;
  contentId: string;
  label: string;
  labelTooltip?: string;
  statusLabel?: string;
  badge?: string;
  icon?: ReactNode;
  closeLabel: string;
  closeDisabled?: boolean;
  closable?: boolean;
  draggable?: boolean;
  onActivate?: () => void;
};

export type HostedPanelHeader = { tabs: PanelTab[]; activeId: string | null; newDisabled?: boolean };

type Placement = 'before' | 'after';
type Props = {
  tabs: readonly PanelTab[];
  activeId: string | null;
  label: string;
  onSelect: (id: string) => void;
  onClose: (id: string) => boolean | Promise<boolean>;
  onReorder?: (id: string, target: string, placement: Placement) => void;
  canReorder?: (id: string, target: string) => boolean;
  onNew?: () => void;
  newLabel?: string;
  newDisabled?: boolean;
};

const dragType = 'application/x-openclaw-panel-tab';

function dropPlacement(event: DragEvent<HTMLDivElement>): Placement {
  const bounds = event.currentTarget.getBoundingClientRect();
  const pastMidpoint = event.clientX > bounds.left + bounds.width / 2;
  return pastMidpoint === (getComputedStyle(event.currentTarget).direction === 'rtl') ? 'before' : 'after';
}

export function PanelTabStrip({ tabs, activeId, label, onSelect, onClose, onReorder, canReorder, onNew, newLabel = 'Añadir pestaña', newDisabled }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const controls = useRef(new Map<string, HTMLButtonElement>());
  const drag = useRef<string | undefined>(undefined);
  const pendingFocus = useRef<string | null>(null);
  const pendingClose = useRef(new Set<string>());
  const [drop, setDrop] = useState<{ id: string; placement: Placement }>();
  const [closing, setClosing] = useState<ReadonlySet<string>>(() => new Set());
  const active = tabs.find(tab => tab.id === activeId);
  const focusable = active ?? tabs[0];

  function finishDrag() {
    drag.current = undefined;
    setDrop(undefined);
  }

  useLayoutEffect(() => {
    const selected = active && controls.current.get(active.id);
    const viewport = root.current;
    if (pendingFocus.current !== null && !controls.current.has(pendingFocus.current)) {
      pendingFocus.current = null;
      if (document.activeElement === document.body || document.activeElement === document.documentElement) {
        selected?.focus({ preventScroll: true });
      }
    }
    if (!selected || !viewport) return;
    const bounds = (selected.parentElement ?? selected).getBoundingClientRect();
    const visible = viewport.getBoundingClientRect();
    if (bounds.left < visible.left) viewport.scrollLeft += bounds.left - visible.left;
    else if (bounds.right > visible.right) viewport.scrollLeft += bounds.right - visible.right;
  }, [active, closing, tabs]);

  async function close(tab: PanelTab, restoreFocus: boolean) {
    if (tab.closable === false || tab.closeDisabled || pendingClose.current.has(tab.id)) return;
    pendingClose.current.add(tab.id);
    setClosing(new Set(pendingClose.current));
    try {
      // The owner can briefly expose a fallback tab before the slot itself closes.
      if (await onClose(tab.id) && restoreFocus) pendingFocus.current = tab.id;
    } catch {
      // The panel owner retains the resource and communicates its own failure.
    } finally {
      pendingClose.current.delete(tab.id);
      setClosing(new Set(pendingClose.current));
    }
  }

  function tabKey(event: KeyboardEvent<HTMLButtonElement>, tab: PanelTab, index: number) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || !tabs.length) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) activate(tab);
      return;
    }
    if (event.key === 'Delete' && tab.closable !== false && !tab.closeDisabled) {
      event.preventDefault();
      void close(tab, true);
      return;
    }
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 :
      event.key === 'ArrowRight' || event.key === 'ArrowLeft'
        ? (index + tabs.length + ((event.key === 'ArrowRight') !== rtl ? 1 : -1)) % tabs.length
        : undefined;
    if (nextIndex === undefined) return;
    const next = tabs[nextIndex];
    if (!next) return;
    event.preventDefault();
    onSelect(next.id);
    controls.current.get(next.id)?.focus({ preventScroll: true });
  }

  function activate(tab: PanelTab) {
    if (tab.onActivate) tab.onActivate();
    else if (tab.id !== activeId) onSelect(tab.id);
  }

  return <div className="panel-tab-strip">
    <div className="panel-tab-strip__group" ref={root} role="tablist" aria-label={label}>
      {tabs.map((tab, index) => <div key={tab.id} className="tabstrip-tab" data-active={active?.id === tab.id || undefined}
        data-drop-placement={drop?.id === tab.id ? drop.placement : undefined}
        onDragOver={event => {
          if (!onReorder || !drag.current || drag.current === tab.id || canReorder?.(drag.current, tab.id) === false ||
              !event.dataTransfer.types.includes(dragType)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          const placement = dropPlacement(event);
          setDrop(previous => previous?.id === tab.id && previous.placement === placement ? previous : { id: tab.id, placement });
        }} onDragLeave={event => {
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
          setDrop(previous => previous?.id === tab.id ? undefined : previous);
        }} onDrop={event => {
          const source = drag.current;
          if (!onReorder || !source || source === tab.id || canReorder?.(source, tab.id) === false ||
              event.dataTransfer.getData(dragType) !== source) return;
          event.preventDefault();
          onReorder(source, tab.id, dropPlacement(event));
          finishDrag();
        }}>
        <button type="button" id={tab.domId} role="tab" title={tab.labelTooltip ?? tab.label}
          aria-selected={active?.id === tab.id} aria-controls={tab.contentId} tabIndex={focusable?.id === tab.id ? 0 : -1}
          aria-description={tab.statusLabel} className="tabstrip-tab__button"
          ref={element => {
            if (element) controls.current.set(tab.id, element);
            else controls.current.delete(tab.id);
          }}
          draggable={Boolean(onReorder && tab.draggable !== false)}
          onDragStart={event => {
            if (!onReorder || tab.draggable === false) return;
            drag.current = tab.id;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData(dragType, tab.id);
          }} onDragEnd={finishDrag} onKeyDown={event => tabKey(event, tab, index)}
          onClick={() => activate(tab)}
          onAuxClick={event => {
            if (event.button !== 1 || tab.closable === false || tab.closeDisabled) return;
            event.preventDefault();
            void close(tab, false);
          }}>
          {tab.icon}
          <span className="tabstrip-tab__label">{tab.label}</span>
          {tab.badge && <span className="tabstrip-tab__badge">{tab.badge}</span>}
        </button>
        {tab.closable !== false && <button type="button" aria-label={tab.closeLabel} title={tab.closeLabel}
          className="tabstrip-tab__close" tabIndex={active?.id === tab.id ? 0 : -1}
          disabled={tab.closeDisabled || closing.has(tab.id)}
          onClick={event => {
            const focused = document.activeElement === event.currentTarget;
            // Disabling the focused close control during an async close would otherwise drop keyboard focus.
            if (focused) controls.current.get(tab.id)?.focus({ preventScroll: true });
            void close(tab, event.detail === 0 || focused);
          }}>
          <X size={14} aria-hidden="true" />
        </button>}
      </div>)}
    </div>
    {onNew && <button type="button" className="rail-header__action tabstrip-new" aria-label={newLabel}
      title={newLabel} disabled={newDisabled} onClick={onNew}><Plus size={16} aria-hidden="true" /></button>}
  </div>;
}
