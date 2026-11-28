/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/pages/chat/components/chat-thread-view.tsx
 */

import type { HTMLAttributes, ReactNode, Ref, UIEventHandler } from 'react';
import { cn } from '@/lib/utils';

type Props = {
  entries: ReactNode;
  loading?: ReactNode;
  welcome?: ReactNode;
  searchOpen?: boolean;
  empty: boolean;
  historyBoundary?: ReactNode;
  historySentinelRef?: Ref<HTMLDivElement>;
  scrollRef?: Ref<HTMLDivElement>;
  announcement?: string;
  announce?: boolean;
  positionRail?: ReactNode;
  commentPins?: ReactNode;
  direct?: boolean;
  narrowRouteLoading?: boolean;
  annotations?: boolean;
  onScroll?: UIEventHandler<HTMLDivElement>;
  interactions?: Pick<HTMLAttributes<HTMLDivElement>, 'onFocus' | 'onBlur' | 'onKeyDown' | 'onTouchEnd' | 'onTouchCancel' | 'onContextMenu' | 'onClick' | 'onMouseDown' | 'onPointerDown' | 'onPointerUp'>;
};

export function ChatThread({ entries, loading, welcome, searchOpen, empty, historyBoundary, historySentinelRef, scrollRef,
  announcement, announce, positionRail, commentPins, direct, narrowRouteLoading, annotations, onScroll, interactions }: Props) {
  return <div className="chat-thread-viewport">
    <div ref={scrollRef} className={cn('chat-thread', {
      'chat-thread--direct': direct,
      'chat-thread--route-loading': narrowRouteLoading,
      'chat-thread--comment-pins': Boolean(commentPins),
      'chat-thread--annotations': annotations,
    })} role="log" aria-label="Conversación" aria-live="off" aria-relevant="additions" tabIndex={0}
      onScroll={onScroll} {...interactions}>
      <span className="chat-transcript-announcement sr-only" role="status" aria-live={announce === false ? 'off' : 'polite'} aria-atomic="true">{announcement}</span>
      {positionRail}
      {narrowRouteLoading ? loading : <div className="chat-thread-inner">
        {historySentinelRef && <div className="chat-history-sentinel" ref={historySentinelRef} />}
        {!loading && historyBoundary}
        {loading || (empty ? searchOpen ? <div className="agent-chat__empty">No hay mensajes que coincidan.</div> : welcome : entries)}
      </div>}
      {commentPins}
    </div>
  </div>;
}
