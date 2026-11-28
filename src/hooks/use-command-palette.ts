/**
 * Copyright (c) 2026 Micelclaw (Víctor García Valdunciel)
 * All rights reserved.
 *
 * This file is part of Micelclaw OS and is proprietary software.
 * Unauthorized copying, modification, distribution, or use of this
 * file, via any medium, is strictly prohibited.
 *
 * See LICENSE in the root of this repository for full terms.
 * https://micelclaw.com
 */

import { useState, useCallback, useEffect, useRef } from 'react';

export const COMMAND_PALETTE_OPEN_EVENT = 'micelclaw:command-palette-open';

export function useCommandPalette() {
  const [open, setOpen] = useState(false);
  const returnFocus = useRef<{ source: HTMLElement; href: string } | null>(null);
  const openPalette = useCallback(() => setOpen(true), []);
  const closePalette = useCallback(() => {
    const previous = returnFocus.current;
    returnFocus.current = null;
    setOpen(false);
    if (previous) requestAnimationFrame(() => {
      if (window.location.href === previous.href && previous.source.isConnected && !previous.source.closest('[inert], [hidden]')) {
        previous.source.focus({ preventScroll: true });
      }
    });
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        if (open) closePalette();
        else openPalette();
      }
    }
    function handleOpen(event: Event) {
      if (event instanceof CustomEvent && event.detail instanceof HTMLElement && event.detail.isConnected) {
        returnFocus.current = { source: event.detail, href: window.location.href };
      }
      setOpen(true);
    }
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener(COMMAND_PALETTE_OPEN_EVENT, handleOpen);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener(COMMAND_PALETTE_OPEN_EVENT, handleOpen);
    };
  }, [open, closePalette, openPalette]);

  return { open, setOpen, openPalette, closePalette };
}
