/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/components/resizable-divider.ts
 */

import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

type Props = {
  orientation: 'horizontal' | 'vertical';
  splitRatio: number;
  className?: string;
  label?: string;
  minRatio?: number;
  maxRatio?: number;
  measureRatio?: () => number | undefined;
  measureSize?: () => number;
  onResize: (ratio: number) => void;
  onResizeEnd: () => void;
};

export function ResizableDivider({ orientation, splitRatio, className = '', label = 'Cambiar tamaño',
  minRatio = .15, maxRatio = .85, measureRatio, measureSize, onResize, onResizeEnd }: Props) {
  const horizontal = orientation === 'horizontal';
  const dimension = horizontal ? 'height' : 'width';
  const position = (event: PointerEvent) => horizontal ? event.clientY : event.clientX;
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ target: HTMLDivElement; pointerId: number; start: number; size: number; ratio: number;
    pending?: number; frame?: number }>(undefined);
  const clamp = (ratio: number) => Math.min(maxRatio, Math.max(minRatio, ratio));
  const currentRatio = () => clamp(measureRatio?.() ?? splitRatio);

  const startDragging = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current) return;
    const node = event.currentTarget;
    const before = node.previousElementSibling?.getBoundingClientRect()[dimension] ?? 0;
    const after = node.nextElementSibling?.getBoundingClientRect()[dimension] ?? 0;
    const size = measureSize?.() || (before + after) || node.parentElement?.getBoundingClientRect()[dimension] || 0;
    if (!size) return;
    event.preventDefault();
    node.setPointerCapture(event.pointerId);
    drag.current = { target: node, pointerId: event.pointerId, start: position(event), size, ratio: currentRatio() };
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
  const finish = (pointerId?: number) => {
    const state = drag.current;
    if (!state || (pointerId !== undefined && state.pointerId !== pointerId)) return;
    if (state.frame !== undefined) cancelAnimationFrame(state.frame);
    flush();
    drag.current = undefined;
    if (state.target.hasPointerCapture(state.pointerId)) state.target.releasePointerCapture(state.pointerId);
    setDragging(false);
    onResizeEnd();
  };
  const finishOnBlur = useEffectEvent(() => finish());
  useEffect(() => {
    const onBlur = () => finishOnBlur();
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      const state = drag.current;
      drag.current = undefined;
      if (state?.frame !== undefined) cancelAnimationFrame(state.frame);
    };
  }, []);
  const finishPointer = (event: PointerEvent<HTMLDivElement>) => finish(event.pointerId);
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.05 : 0.02;
    let ratio: number;
    switch (event.key) {
      case 'Home': ratio = minRatio; break;
      case 'End': ratio = maxRatio; break;
      case horizontal ? 'ArrowUp' : 'ArrowLeft': ratio = currentRatio() - step; break;
      case horizontal ? 'ArrowDown' : 'ArrowRight': ratio = currentRatio() + step; break;
      default: return;
    }
    event.preventDefault();
    onResize(clamp(ratio));
    onResizeEnd();
  };

  return <div className={`chat-resizable-divider ${className}${dragging ? ' dragging' : ''}`} role="separator" tabIndex={0}
    aria-label={label} aria-orientation={orientation} aria-valuemin={Math.round(minRatio * 100)} aria-valuemax={Math.round(maxRatio * 100)}
    aria-valuenow={Math.round(clamp(splitRatio) * 100)} onKeyDown={keyDown} onPointerDown={startDragging}
    onPointerMove={move} onPointerUp={finishPointer} onPointerCancel={finishPointer} onLostPointerCapture={finishPointer} />;
}
