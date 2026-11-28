/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · link-reader-routing.ts and link-reader-hovercard.ts.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ChatSendScope } from './chat-send-contract';
import { readSessionLinkReaders, resolveReaderTarget } from './chat-link-reader';

type Readers = Awaited<ReturnType<typeof readSessionLinkReaders>>;
type OpenReader = (url: string, trigger: HTMLAnchorElement) => boolean;
type ReaderLinks = { readers?: Readers; discover: () => void; open: OpenReader };
const ReaderLinkContext = createContext<ReaderLinks | undefined>(undefined);

export function ChatReaderLinks({ scope, open, children }: { scope?: ChatSendScope; open?: OpenReader; children: ReactNode }) {
  if (!scope || !open) return children;
  return <ReaderLinksForSession key={JSON.stringify([scope.principal, scope.conversationId, scope.sessionId])}
    scope={scope} open={open}>{children}</ReaderLinksForSession>;
}

function ReaderLinksForSession({ scope, open, children }: { scope: ChatSendScope; open: OpenReader; children: ReactNode }) {
  const [readers, setReaders] = useState<Readers>();
  const reading = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => {
    reading.current?.abort();
    reading.current = undefined;
  }, []);
  const { conversationId, sessionId } = scope;
  const discover = useCallback(() => {
    if (readers || reading.current) return;
    const request = new AbortController();
    reading.current = request;
    void Promise.resolve().then(() => {
      request.signal.throwIfAborted();
      return readSessionLinkReaders({ conversationId, sessionId }, request.signal);
    }).then(readers => {
      if (!request.signal.aborted) setReaders(readers);
    }).catch(() => {
      if (!request.signal.aborted) setReaders([]);
    }).finally(() => {
      if (reading.current === request) reading.current = undefined;
    });
  }, [conversationId, readers, sessionId]);
  return <ReaderLinkContext.Provider value={{ readers, discover, open }}>{children}</ReaderLinkContext.Provider>;
}

export function ChatReaderMessageLink({ href, children }: { href: string; children: ReactNode }) {
  const context = useContext(ReaderLinkContext);
  const discover = context?.discover;
  useEffect(() => { discover?.(); }, [discover]);
  const target = context?.readers && resolveReaderTarget(href, context.readers);
  return <a href={href} target="_blank" rel="noopener noreferrer" data-chat-reader-available={target ? '' : undefined}
    onFocus={discover} onPointerEnter={discover} onClick={event => {
      if (!target || event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (context?.open(target.href, event.currentTarget)) event.preventDefault();
    }}>{children}</a>;
}
