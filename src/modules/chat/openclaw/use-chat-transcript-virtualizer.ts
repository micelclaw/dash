/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-transcript-virtualizer-host and chat-transcript-session.
 */
import { defaultRangeExtractor, observeElementOffset, observeElementRect, elementScroll, Virtualizer, type Range } from '@tanstack/virtual-core';
import { useCallback, useLayoutEffect, useReducer, useState, type RefObject } from 'react';

const CHAT_TRANSCRIPT_ESTIMATED_ROW_PX = 120;
const CHAT_TRANSCRIPT_OVERSCAN = 2;

/** React lifecycle for the same keyed, end-anchored virtualizer as Control UI. */
export function useChatTranscriptVirtualizer(keys: readonly string[], viewport: RefObject<HTMLDivElement | null>,
  presented: boolean, scrollMargin: number, focusedRow?: string, anchorRow?: string) {
  const [, render] = useReducer((revision: number) => revision + 1, 0);
  const focusedIndex = focusedRow === undefined ? -1 : keys.indexOf(focusedRow);
  const anchorIndex = anchorRow === undefined ? -1 : keys.indexOf(anchorRow);
  const rangeExtractor = useCallback((range: Range) => {
    const visible = defaultRangeExtractor(range);
    const retained = [focusedIndex, anchorIndex].filter(index => index >= 0 && !visible.includes(index));
    return retained.length ? [...new Set([...visible, ...retained])].sort((left, right) => left - right) : visible;
  }, [anchorIndex, focusedIndex]);
  const getItemKey = useCallback((index: number) => keys[index] ?? index, [keys]);
  const options = {
    count: keys.length,
    getScrollElement: () => presented ? viewport.current : null,
    getItemKey,
    estimateSize: () => CHAT_TRANSCRIPT_ESTIMATED_ROW_PX,
    initialOffset: Number.MAX_SAFE_INTEGER,
    overscan: CHAT_TRANSCRIPT_OVERSCAN,
    rangeExtractor,
    anchorTo: 'end' as const,
    followOnAppend: false as const,
    scrollEndThreshold: -1,
    scrollMargin,
    scrollPaddingStart: 28,
    observeElementRect,
    observeElementOffset,
    scrollToFn: elementScroll,
    onChange: () => render(),
  };
  const [virtualizer] = useState(() => new Virtualizer<HTMLDivElement, HTMLDivElement>(options));
  virtualizer.setOptions(options);
  useLayoutEffect(() => virtualizer._didMount(), [virtualizer]);
  useLayoutEffect(() => virtualizer._willUpdate());
  return virtualizer;
}
