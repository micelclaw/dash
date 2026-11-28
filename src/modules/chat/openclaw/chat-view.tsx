/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/pages/chat/chat-view.tsx (ChatContent)
 */

import { useId, useRef, type CSSProperties, type DragEventHandler, type KeyboardEventHandler, type ReactNode } from 'react';
import { ArrowDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import './chat-view.css';

type ChatViewProps = {
  sessionKey: string;
  transcript: ReactNode;
  composer: ReactNode;
  replyTarget?: string;
  clearReply?: () => void;
  comments?: ReactNode;
  search?: ReactNode;
  taskSuggestions?: ReactNode;
  topbarNotices?: ReactNode;
  headerContribution?: ReactNode;
  detailsEnabled?: boolean;
  suggestionComposer?: boolean;
  chatBubbleMode?: boolean;
  messageMaxWidth?: string;
  historyFailure?: { message: string; retry: () => void; empty: boolean };
  showNewMessages?: boolean;
  onScrollToBottom?: (options: { smooth: boolean }) => void;
  onFocusComposer?: () => void;
  dropHandlers?: Partial<Record<'onDragEnter' | 'onDragLeave' | 'onDragOver' | 'onDrop', DragEventHandler<HTMLElement>>>;
  onKeyDown?: KeyboardEventHandler<HTMLElement>;
};

export function ChatView({ sessionKey, transcript, composer, replyTarget, clearReply, comments, search, taskSuggestions,
  topbarNotices, headerContribution, detailsEnabled, suggestionComposer, chatBubbleMode, messageMaxWidth,
  historyFailure, showNewMessages, onScrollToBottom, onFocusComposer, dropHandlers, onKeyDown }: ChatViewProps) {
  const composerTargetId = useId();
  const footer = useRef<HTMLDivElement>(null);
  const style = messageMaxWidth ? { '--chat-thread-max-width': messageMaxWidth, '--chat-message-max-width': '100%' } as CSSProperties : undefined;

  return <section className={cn('chat', chatBubbleMode && 'chat--bubbles')} data-chat-session-key={sessionKey} style={style}
    {...dropHandlers} onKeyDown={event => {
      if (event.key === 'Escape' && replyTarget && !event.defaultPrevented && !event.nativeEvent.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        clearReply?.();
        return;
      }
      onKeyDown?.(event);
    }}>
    {!suggestionComposer && comments}
    <div className="chat-workbench">
      <div className="chat-workbench__main">
        <div className="chat-split-container">
          <div className="chat-main">
            <div className="chat-main__conversation-column">
              {!detailsEnabled && topbarNotices}
              {headerContribution}
              {search}
              <div className="chat-main__conversation-frame">
                <div className="chat-main__conversation">
                  {!suggestionComposer && <a className="shell-skip-link chat-composer-skip-link" href={`#${composerTargetId}`} onClick={event => {
                    event.preventDefault();
                    if (onFocusComposer) onFocusComposer();
                    else footer.current?.focus({ preventScroll: true });
                  }}>Ir al compositor</a>}
                  {historyFailure && <div className={cn('chat-history-error', !historyFailure.empty && 'chat-history-error--inline')}
                    role={historyFailure.empty ? 'alert' : 'status'}>
                    <span>{historyFailure.message}</span>
                    <button type="button" className="btn btn--sm" onClick={historyFailure.retry}>Volver a intentar</button>
                  </div>}
                  {!historyFailure?.empty && transcript}
                  {onScrollToBottom && <div className="chat-scroll-to-bottom-wrap">
                    <button className="chat-scroll-to-bottom" data-visible={showNewMessages ? 'true' : 'false'} type="button"
                      inert={!showNewMessages} aria-hidden={!showNewMessages} onClick={() => onScrollToBottom({ smooth: true })}
                      aria-label="Ir a los últimos mensajes"><ArrowDown size={16} /></button>
                  </div>}
                  {(detailsEnabled || taskSuggestions) && <div className={cn('chat-gutter-stack', detailsEnabled && 'chat-gutter-stack--details')}>
                    <div className="chat-gutter-header" hidden={!detailsEnabled}>{detailsEnabled && topbarNotices}</div>
                    {taskSuggestions}
                  </div>}
                  <div id={composerTargetId} className="chat-footer" tabIndex={-1} ref={footer}>{composer}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>;
}
