/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · components/chat-session-workspace-breadcrumb.tsx.
 */
import { ChevronRight, Folder, MoreHorizontal } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

const overflowWidth = 38;

function fitName(name: string, width: number, context: CanvasRenderingContext2D) {
  const suffix = name.match(/(?:\.d\.(?:ts|mts|cts)|\.tar\.(?:gz|bz2|xz|zst)|\.[^.]+)$/iu)?.[0];
  const extension = suffix && suffix.length < name.length ? suffix : '';
  const characters = Array.from(extension ? name.slice(0, -extension.length) : name);
  let low = 0;
  let high = characters.length - 1;
  let fitted = `…${extension}`;
  while (low <= high) {
    const count = Math.floor((low + high) / 2);
    const start = Math.ceil(count * 0.6);
    const end = count - start;
    const candidate = `${characters.slice(0, start).join('')}…${end ? characters.slice(-end).join('') : ''}${extension}`;
    if (context.measureText(candidate).width <= width) {
      fitted = candidate;
      low = count + 1;
    } else high = count - 1;
  }
  return fitted;
}

export function WorkspaceBreadcrumb({ path, rootLabel, onBrowsePath }: {
  path: string;
  rootLabel: string;
  onBrowsePath: (path: string) => void;
}) {
  const { parents, name } = useMemo(() => {
    const parts = path.split('/').filter(Boolean);
    const parents = parts.length ? [{ label: rootLabel, path: '' },
      ...parts.slice(0, -1).map((label, index) => ({ label, path: parts.slice(0, index + 1).join('/') }))] : [];
    return { parents, name: parts.at(-1) ?? rootLabel };
  }, [path, rootLabel]);
  const container = useRef<HTMLElement>(null);
  const measureName = useRef<HTMLSpanElement>(null);
  const [layout, setLayout] = useState<{ hidden: number[]; name: string }>();
  useLayoutEffect(() => {
    const nav = container.current;
    const sample = measureName.current;
    if (!nav || !sample) return;
    let frame = 0;
    let active = true;
    let textMeasure: CanvasRenderingContext2D | null | undefined;
    const measure = () => {
      const available = nav.clientWidth;
      if (!available) return;
      const widths = Array.from(nav.querySelectorAll<HTMLElement>('[data-breadcrumb-parent]'), node => node.offsetWidth);
      const currentWidth = sample.offsetWidth;
      let total = currentWidth + widths.reduce((sum, part) => sum + part, 0);
      const hidden: number[] = [];
      // Match e31bbf0's order: middle ancestors, root, then immediate parent.
      const middle = parents.slice(1, -1).map((_, index) => index + 1);
      const order = parents.length > 1 ? [...middle, 0, parents.length - 1] : parents.length ? [0] : [];
      for (const index of order) {
        if (total <= available) break;
        if (!hidden.length) total += overflowWidth;
        total -= widths[index] ?? 0;
        hidden.push(index);
      }
      const room = Math.max(0, available - (total - currentWidth));
      let displayName = name;
      if (currentWidth > room) {
        textMeasure ??= document.createElement('canvas').getContext('2d');
        if (textMeasure) {
          const style = getComputedStyle(sample);
          textMeasure.font = style.font;
          const padding = (parseFloat(style.paddingInlineStart) || 0) + (parseFloat(style.paddingInlineEnd) || 0);
          displayName = fitName(name, room - padding, textMeasure);
        }
      }
      setLayout(previous => previous?.name === displayName && previous.hidden.length === hidden.length &&
        hidden.every((value, index) => previous.hidden[index] === value) ? previous : { hidden, name: displayName });
    };
    const schedule = () => {
      if (!active) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(schedule);
    observer.observe(nav);
    void document.fonts?.ready.then(schedule);
    return () => {
      active = false;
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [name, parents]);
  const hiddenParents = layout?.hidden ?? [];
  return <nav ref={container} className="chat-workspace-breadcrumb" aria-label="Ruta del espacio de trabajo">
    {parents.map((parent, index) => <span key={parent.path} data-breadcrumb-parent=""
      data-overflowed={hiddenParents.includes(index) || undefined} aria-hidden={hiddenParents.includes(index) || undefined}
      style={{ order: index * 2 }}>
      <button type="button" title={parent.label} tabIndex={hiddenParents.includes(index) ? -1 : undefined}
        onClick={() => onBrowsePath(parent.path)}>{parent.label}</button>
      <ChevronRight size={14} aria-hidden="true" />
    </span>)}
    {hiddenParents.length > 0 && <span className="chat-workspace-breadcrumb__overflow"
      style={{ order: Math.min(...hiddenParents) * 2, width: overflowWidth }}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><button type="button" aria-label="Carpetas ocultas" title="Carpetas ocultas">
          <MoreHorizontal size={16} aria-hidden="true" /><ChevronRight size={14} aria-hidden="true" />
        </button></DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto">
          {parents.map((parent, index) => hiddenParents.includes(index) && <DropdownMenuItem key={parent.path}
            onSelect={() => onBrowsePath(parent.path)}><Folder size={15} aria-hidden="true" />{parent.label}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>}
    <span ref={measureName} className="chat-workspace-breadcrumb__name chat-workspace-breadcrumb__measure" aria-hidden="true">{name}</span>
    <span className="chat-workspace-breadcrumb__name" aria-current="location" aria-label={name} title={path || name}
      style={{ order: parents.length * 2 }}>{layout?.name ?? name}</span>
  </nav>;
}
