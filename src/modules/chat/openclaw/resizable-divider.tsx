/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/components/resizable-divider.ts
 */

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

type Props = {
  orientation: 'horizontal' | 'vertical';
  splitRatio: number;
  className?: string;
  measureSize?: () => number;
  onResize: (ratio: number) => void;
  onResizeEnd: () => void;
};

const MIN = 0.15;
const MAX = 0.85;
const clamp = (ratio: number) => Math.min(MAX, Math.max(MIN, ratio));

export function ResizableDivider({ orientation, splitRatio, className = '', measureSize, onResize, onResizeEnd }: Props) {
  const horizontal = orientation === 'horizontal';
  const dimension = horizontal ? 'height' : 'width';
  const position = (event: PointerEvent) => horizontal ? event.clientY : event.clientX;
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ pointerId: number; start: number; size: number; ratio: number; pending?: number; frame?: number }>(undefined);

  useEffect(() => () => {
    if (drag.current?.frame !== undefined) cancelAnimationFrame(drag.current.frame);
  }, []);

  const startDragging = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current) return;
    const node = event.currentTarget;
    const before = node.previousElementSibling?.getBoundingClientRect()[dimension] ?? 0;
    const after = node.nextElementSibling?.getBoundingClientRect()[dimension] ?? 0;
    const size = measureSize?.() || (before + after) || node.parentElement?.getBoundingClientRect()[dimension] || 0;
    if (!size) return;
    event.preventDefault();
    node.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, start: position(event), size, ratio: splitRatio };
    setDragging(true);
  };
  const flush = () => {
    const state = drag.current;
    if (!state || state.pending === undefined) return;
    onResize(clamp(state.ratio + (state.pending - state.start) / state.size));
    state.pending = undefined;
    state.frame = undefined;
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    state.pending = position(event);
    state.frame ??= requestAnimationFrame(flush);
  };
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    if (state.frame !== undefined) cancelAnimationFrame(state.frame);
    flush();
    drag.current = undefined;
    setDragging(false);
    onResizeEnd();
  };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.05 : 0.02;
    let ratio: number;
    switch (event.key) {
      case 'Home': ratio = MIN; break;
      case 'End': ratio = MAX; break;
      case horizontal ? 'ArrowUp' : 'ArrowLeft': ratio = splitRatio - step; break;
      case horizontal ? 'ArrowDown' : 'ArrowRight': ratio = splitRatio + step; break;
      default: return;
    }
    event.preventDefault();
    onResize(clamp(ratio));
    onResizeEnd();
  };

  return <div className={`chat-resizable-divider ${className}${dragging ? ' dragging' : ''}`} role="separator" tabIndex={0}
    aria-label="Cambiar tamaño" aria-orientation={orientation} aria-valuemin={15} aria-valuemax={85}
    aria-valuenow={Math.round(splitRatio * 100)} onKeyDown={keyDown} onPointerDown={startDragging}
    onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish} />;
}
