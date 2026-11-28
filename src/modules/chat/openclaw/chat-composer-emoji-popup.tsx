/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · textarea-token-anchor.ts, chat-composer-emoji.tsx and emoji-menu.css.
 */
import { useLayoutEffect, useRef } from 'react';
import './chat-composer-emoji.css';

const textLayoutProperties = [
  'direction', 'font-family', 'font-size', 'font-size-adjust', 'font-style', 'font-weight', 'font-stretch',
  'font-variant', 'font-kerning', 'font-feature-settings', 'font-variation-settings', 'line-height',
  'letter-spacing', 'word-spacing', 'tab-size', 'text-align', 'text-indent', 'text-transform',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'white-space', 'overflow-wrap', 'word-break',
] as const;

function bindTokenAnchor(input: HTMLTextAreaElement, popup: HTMLDivElement, dismiss: () => void) {
  const document = input.ownerDocument;
  const view = document.defaultView!;
  const mirror = document.createElement('div');
  mirror.setAttribute('aria-hidden', 'true');
  mirror.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;box-sizing:border-box;border:0;margin:0;height:auto;overflow:hidden;contain:layout style paint';
  const prefix = document.createTextNode('');
  const suffix = document.createElement('span');
  const range = document.createRange();
  mirror.append(prefix, suffix);
  document.body.append(mirror);
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let frame: number | undefined;
  let start = 0;
  let stylesDirty = true;
  let lineHeight = 0;

  function measure() {
    frame = undefined;
    if (!input.isConnected || !popup.isConnected || input.closest('[hidden],[inert]')) { dismiss(); return; }
    if (stylesDirty) {
      const style = view.getComputedStyle(input);
      for (const property of textLayoutProperties) mirror.style.setProperty(property, style.getPropertyValue(property));
      mirror.style.whiteSpace = input.wrap === 'off' ? 'pre' : 'pre-wrap';
      lineHeight = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.2;
      stylesDirty = false;
    }
    mirror.style.width = `${input.clientWidth}px`;
    const position = Math.max(0, Math.min(start, input.value.length));
    const lineEnd = input.value.indexOf('\n', position);
    prefix.data = input.value.slice(0, position);
    // Text after the token can move it onto the next wrapped line.
    suffix.textContent = input.value.slice(position, lineEnd < 0 ? undefined : lineEnd) || '\u200b';
    range.setStart(suffix.firstChild!, 0);
    range.collapse(true);
    const token = range.getClientRects()[0];
    if (!token) return;
    const bounds = input.getBoundingClientRect();
    const mirrorBounds = mirror.getBoundingClientRect();
    const scaleX = input.offsetWidth ? bounds.width / input.offsetWidth : 1;
    const scaleY = input.offsetHeight ? bounds.height / input.offsetHeight : 1;
    const x = bounds.left + (input.clientLeft + token.left - mirrorBounds.left - input.scrollLeft) * scaleX;
    const y = bounds.top + (input.clientTop + token.top - mirrorBounds.top - (lineHeight - token.height) / 2 - input.scrollTop) * scaleY;
    const left = bounds.left + input.clientLeft * scaleX;
    const top = bounds.top + input.clientTop * scaleY;
    const tokenHeight = lineHeight * scaleY;
    const viewport = view.visualViewport;
    const visibleLeft = viewport?.offsetLeft ?? 0;
    const visibleTop = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? view.innerWidth;
    const height = viewport?.height ?? view.innerHeight;
    if (x < left || x > left + input.clientWidth * scaleX || y + tokenHeight <= top ||
        y >= top + input.clientHeight * scaleY || y + tokenHeight <= visibleTop || y >= visibleTop + height) {
      dismiss();
      return;
    }
    const above = y - visibleTop - 12;
    const below = visibleTop + height - y - tokenHeight - 12;
    const limit = Math.min(280, height * .42);
    const gap = 6;
    popup.style.maxWidth = `${Math.min(300, width - 24)}px`;
    popup.style.setProperty('--emoji-menu-height', `${limit}px`);
    if (!popup.matches(':popover-open')) popup.showPopover();
    const preferAbove = popup.offsetHeight + gap <= above || above >= below;
    popup.style.setProperty('--emoji-menu-height', `${Math.max(0, Math.min(limit, (preferAbove ? above : below) - gap))}px`);
    const physicalStart = mirror.style.direction === 'rtl' ? x - popup.offsetWidth : x;
    popup.style.left = `${Math.max(visibleLeft + 12, Math.min(physicalStart, visibleLeft + width - popup.offsetWidth - 12))}px`;
    popup.style.top = `${preferAbove ? y - popup.offsetHeight - gap : y + tokenHeight + gap}px`;
    popup.style.visibility = 'visible';
  }

  function schedule() {
    if (frame === undefined) frame = view.requestAnimationFrame(measure);
  }
  function invalidateStyles() { stylesDirty = true; schedule(); }
  const observer = new ResizeObserver(invalidateStyles);
  observer.observe(input);
  document.addEventListener('scroll', schedule, { ...options, capture: true });
  view.addEventListener('resize', invalidateStyles, options);
  view.visualViewport?.addEventListener('resize', invalidateStyles, options);
  view.visualViewport?.addEventListener('scroll', schedule, options);
  return {
    update(position: number) { start = position; schedule(); },
    dispose() {
      if (frame !== undefined) view.cancelAnimationFrame(frame);
      observer.disconnect();
      listeners.abort();
      if (popup.matches(':popover-open')) popup.hidePopover();
      mirror.remove();
    },
  };
}

export function ChatComposerEmojiPopup({ input, id, label, value, start, options, index, dismiss, select, move }: {
  input: HTMLTextAreaElement;
  id: string;
  label: string;
  value: string;
  start: number;
  options: { name: string; emoji: string }[];
  index: number;
  dismiss: (input: HTMLTextAreaElement) => void;
  select: (index: number) => void;
  move: (index: number) => void;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const placement = useRef<ReturnType<typeof bindTokenAnchor>>(undefined);
  const scroll = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number }>(undefined);
  useLayoutEffect(() => {
    if (!popup.current) return;
    const anchor = bindTokenAnchor(input, popup.current, () => dismiss(input));
    placement.current = anchor;
    return () => { placement.current = undefined; anchor.dispose(); };
  }, [dismiss, input]);
  useLayoutEffect(() => { placement.current?.update(start); }, [start, value]);
  useLayoutEffect(() => {
    const option = active.current;
    const region = scroll.current;
    if (!option || !region) return;
    const row = option.getBoundingClientRect();
    const bounds = region.getBoundingClientRect();
    if (row.top < bounds.top) region.scrollTop += row.top - bounds.top;
    else if (row.bottom > bounds.bottom) region.scrollTop += row.bottom - bounds.bottom;
  }, [index, options]);

  return <div ref={popup} popover="manual" className="emoji-menu-popup" style={{ visibility: 'hidden' }}>
    <div id={id} role="listbox" aria-label={label} className="emoji-menu slash-menu">
      <div ref={scroll} className="slash-menu__scroll">
        {options.map(({ name, emoji }, option) => <div key={name} id={`${id}-${option}`} role="option"
          className="slash-menu-item" aria-selected={index === option} ref={index === option ? active : undefined}
          onMouseDown={event => event.preventDefault()}
          onPointerMove={event => {
            if (event.pointerType === 'touch' || pointer.current?.x === event.clientX && pointer.current.y === event.clientY) return;
            pointer.current = { x: event.clientX, y: event.clientY };
            move(option);
          }} onClick={() => select(option)}>
          <span className="slash-menu-icon" aria-hidden="true">{emoji}</span>
          <span className="slash-menu-name">:{name}:</span>
        </div>)}
      </div>
    </div>
  </div>;
}
