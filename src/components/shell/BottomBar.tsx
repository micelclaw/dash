/**
 * Copyright (c) 2026 Micelclaw (Víctor García Valdunciel)
 * All rights reserved.
 *
 * This file is part of Micelclaw OS and is proprietary software.
 * Unauthorized copying, modification, distribution, or use in any medium is strictly prohibited.
 *
 * See LICENSE in the root of this repository for full terms.
 * https://micelclaw.com
 */

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { MessageSquare, X } from 'lucide-react';
import { ChatGlobalDock } from '@/modules/chat/openclaw/chat-global-dock';
import { ResizableDivider } from '@/modules/chat/openclaw/resizable-divider';
import { useAuthStore } from '@/stores/auth.store';
import { useChatStore } from '@/stores/chat.store';
import { usePlayerStore } from '@/stores/player.store';
import { useMediaKeys } from '@/hooks/use-media-keys';
import { MiniPlayer } from '../player/MiniPlayer';

const heightKey = (userId: string | undefined) =>
  `micelclaw-docked-chat-height:${userId ?? 'anonymous'}:${window.innerWidth < window.innerHeight ? 'portrait' : 'landscape'}`;

function savedHeight(userId: string | undefined) {
  const saved = Number(window.localStorage.getItem(heightKey(userId)));
  return Number.isFinite(saved) && saved >= 180 ? saved : Math.round(window.innerHeight * 0.3);
}

export function BottomBar({ compact, aboveNavigation, modulePath }: { compact: boolean; aboveNavigation: boolean; modulePath: string }) {
  useMediaKeys();
  const open = useChatStore(state => state.chatState === 2);
  const setChatState = useChatStore(state => state.setChatState);
  const userId = useAuthStore(state => state.user?.id);
  const miniPlayerVisible = usePlayerStore(state => state.miniPlayerVisible);
  const dockId = useId();
  const launcher = useRef<HTMLButtonElement>(null);
  const overlay = useRef<HTMLElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const focusLauncher = useRef(false);
  const openWithEditor = useRef(false);
  const previousModule = useRef(modulePath);
  const [heightPreference, setHeightPreference] = useState(() => ({ userId, height: savedHeight(userId) }));
  const chatHeight = heightPreference.userId === userId ? heightPreference.height : savedHeight(userId);
  const [showTranscript, setShowTranscript] = useState(false);

  useLayoutEffect(() => {
    if (previousModule.current === modulePath) return;
    previousModule.current = modulePath;
    if (open) setChatState(1);
  }, [modulePath, open, setChatState]);

  useLayoutEffect(() => {
    if (open) {
      const surface = overlay.current;
      if (!surface) return;
      surface.focus({ preventScroll: true });
      if (!openWithEditor.current) return;
      const focusEditor = () => {
        const editor = surface.querySelector('textarea:enabled');
        if (!(editor instanceof HTMLTextAreaElement) || document.activeElement !== surface) return false;
        editor.focus({ preventScroll: true });
        return true;
      };
      if (focusEditor()) return;
      const observer = new MutationObserver(() => {
        if (focusEditor() || document.activeElement !== surface) observer.disconnect();
      });
      observer.observe(surface, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
      return () => observer.disconnect();
    } else if (focusLauncher.current) {
      focusLauncher.current = false;
      launcher.current?.focus({ preventScroll: true });
    }
  }, [open]);

  const bubbleMessage = useChatStore(state => state.bubbleMessage);
  const setBubbleMessage = useChatStore(state => state.setBubbleMessage);
  useEffect(() => {
    if (!bubbleMessage) return;
    const timer = setTimeout(() => setBubbleMessage(null), 8000);
    return () => clearTimeout(timer);
  }, [bubbleMessage, setBubbleMessage]);

  const close = () => {
    focusLauncher.current = true;
    setChatState(1);
  };
  const viewportHeight = window.innerHeight;
  const transcriptHeight = Math.min(chatHeight, Math.max(180, Math.round(viewportHeight * 0.5)));

  return (
    <div className="pointer-events-none absolute inset-x-3 z-[calc(var(--z-dropdown)_-_1)] flex flex-col items-end gap-2"
      style={{ bottom: aboveNavigation ? 'calc(68px + env(safe-area-inset-bottom))' : 'max(12px, env(safe-area-inset-bottom))' }}>
      {!compact && miniPlayerVisible && <div className="pointer-events-auto w-full max-w-2xl"><MiniPlayer /></div>}
      <section id={dockId} ref={overlay} role="region" aria-label="Compositor contextual" hidden={!open} inert={!open} tabIndex={-1}
        onKeyDown={event => {
          if (event.key !== 'Escape' || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
          event.preventDefault();
          close();
        }}
        className="pointer-events-auto relative w-full max-w-2xl rounded-[var(--radius-lg)] border border-[var(--border-hover)] bg-[var(--bg)] shadow-[var(--shadow-lg)] outline-none">
        <div className="flex justify-end px-1 pt-1">
          <button className="btn btn--ghost btn--icon" type="button" aria-label="Plegar compositor contextual" title="Plegar compositor contextual" onClick={close}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {open && <div className="[&_.chat-global-dock]:rounded-b-[var(--radius-lg)]">
          <ChatGlobalDock expanded={showTranscript} onExpand={() => setShowTranscript(true)} onCollapse={() => setShowTranscript(false)}
            panel={{ ref: transcript, height: compact ? '24dvh' : `min(${transcriptHeight}px, 50dvh)`, resize: !compact && <ResizableDivider
              className="relative h-2 shrink-0 cursor-row-resize touch-none border-t border-[var(--border)] outline-none focus-visible:bg-[var(--amber)]/20"
              orientation="horizontal" splitRatio={1 - transcriptHeight / viewportHeight} measureSize={() => window.innerHeight}
              onResize={ratio => {
                const next = Math.max(180, Math.min(Math.round(window.innerHeight * 0.5), Math.round((1 - ratio) * window.innerHeight)));
                setHeightPreference({ userId, height: next });
                window.localStorage.setItem(heightKey(userId), String(next));
              }} onResizeEnd={() => undefined} /> }} />
        </div>}
      </section>
      {!open && <button ref={launcher} type="button" aria-label="Abrir compositor contextual" title="Abrir compositor contextual"
        aria-expanded={false} aria-controls={dockId}
        onClick={event => { openWithEditor.current = !compact || event.detail === 0; setChatState(2); }}
        className="btn btn--ghost btn--icon pointer-events-auto size-11 rounded-full border border-[var(--border-hover)] bg-[var(--surface)] p-0 shadow-[var(--shadow-lg)]">
        <MessageSquare size={19} aria-hidden="true" />
      </button>}
    </div>
  );
}
