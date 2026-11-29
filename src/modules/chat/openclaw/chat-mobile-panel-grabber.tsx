/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-mobile-host.runtime.tsx, MobileHostChrome.
 */
import { useEffect, useRef, type PointerEvent } from 'react';

type Mode = 'dock' | 'expanded';
type Drag = {
  pointerId: number;
  region: HTMLElement;
  y: number;
  height: number;
  current: number;
  minimum: number;
  maximum: number;
  dock: number;
  moved: boolean;
  frame?: number;
};

function measureResizeLimits(region: HTMLElement, minimum: number) {
  const bounds = region.getBoundingClientRect();
  const viewport = window.visualViewport;
  const visibleHeight = viewport ? viewport.height + viewport.offsetTop - bounds.top : bounds.height;
  return {
    maximum: Math.max(minimum, Math.min(bounds.height, visibleHeight) - 24),
    dock: Math.max(minimum, Math.min(bounds.height * .52, bounds.height - 200)),
  };
}

function paintResize(drag: Drag) {
  drag.frame ??= requestAnimationFrame(() => {
    drag.frame = undefined;
    drag.region.style.setProperty('--mobile-live-height', `${drag.current}px`);
    drag.region.style.setProperty('--mobile-live-reserved', `${Math.min(drag.current, drag.dock)}px`);
  });
}

function clearDrag(drag: Drag | undefined) {
  if (!drag) return;
  if (drag.frame !== undefined) cancelAnimationFrame(drag.frame);
  drag.region.style.removeProperty('--mobile-live-height');
  drag.region.style.removeProperty('--mobile-live-reserved');
}

export function ChatMobilePanelGrabber({ mode, onToggle, onResize }: {
  mode: Mode;
  onToggle: () => void;
  onResize: (height: number, mode: Mode) => void;
}) {
  const active = useRef<Drag>(undefined);
  const suppressClick = useRef(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    const resizeViewport = () => {
      const drag = active.current;
      if (!drag?.moved) return;
      const { maximum, dock } = measureResizeLimits(drag.region, drag.minimum);
      drag.maximum = maximum;
      drag.dock = dock;
      drag.current = Math.min(drag.current, maximum);
      paintResize(drag);
    };
    viewport?.addEventListener('resize', resizeViewport);
    return () => {
      viewport?.removeEventListener('resize', resizeViewport);
      clearDrag(active.current);
      active.current = undefined;
    };
  }, []);

  const start = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || active.current) return;
    const button = event.currentTarget;
    const sheet = button.parentElement;
    const region = sheet?.parentElement;
    if (!sheet || !region) return;
    const minimum = 152 + (button.nextElementSibling?.getBoundingClientRect().height ?? 0);
    const height = sheet.getBoundingClientRect().height;
    suppressClick.current = false;
    active.current = { pointerId: event.pointerId, region, y: event.clientY, height, current: height,
      minimum, ...measureResizeLimits(region, minimum), moved: false };
    button.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = active.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const delta = drag.y - event.clientY;
    if (!drag.moved && Math.abs(delta) < 4) return;
    drag.moved = true;
    suppressClick.current = true;
    drag.current = Math.max(drag.minimum, Math.min(drag.maximum, drag.height + delta));
    paintResize(drag);
  };
  const finish = (event: PointerEvent<HTMLButtonElement>, cancelled = false) => {
    const drag = active.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    active.current = undefined;
    clearDrag(drag);
    if (cancelled || !drag.moved) return;
    const height = Math.abs(drag.current - drag.dock) <= 24 ? drag.dock : drag.current;
    onResize(height, height > drag.dock ? 'expanded' : 'dock');
  };
  return <button type="button" className="chat-mobile-host__grabber"
    aria-label={mode === 'dock' ? 'Ampliar panel' : 'Restaurar división'}
    onPointerDown={start} onPointerMove={move} onPointerUp={finish} onLostPointerCapture={finish}
    onPointerCancel={event => finish(event, true)} onClick={event => {
      if (event.detail === 0 || !suppressClick.current) onToggle();
      suppressClick.current = false;
    }}><span /></button>;
}
