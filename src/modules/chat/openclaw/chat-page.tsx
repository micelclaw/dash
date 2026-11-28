/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/pages/chat/{chat-page.tsx,chat-page-state.ts} (page projection)
 */

import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react';
import { ChatPageBody, createChatPageSnapshot, type SplitRenderOptions } from './chat-page-pane-render';
import { ChatPageRetainedSessions } from './chat-page-retained-sessions';
import { singlePaneLayout, type ChatSplitLayout } from './chat-split-layout';

type FindSession = ConstructorParameters<typeof ChatPageRetainedSessions>[0];
type Props = Omit<SplitRenderOptions, 'retainedSessions' | 'splitMode'> & {
  routeSessionKey: string | null;
  splitLayout?: ChatSplitLayout;
  creationPending?: boolean;
  onSessionDrop?: Parameters<typeof ChatPageBody>[0]['onSessionDrop'];
  containerRef?: Ref<HTMLDivElement>;
  templateReview?: ReactNode;
  findSession: FindSession;
  announceSplitAvailability?: (available: boolean) => void;
};

function createChatPageState() {
  const listeners = new Set<() => void>();
  let findSession: FindSession = () => undefined;
  const retained = new ChatPageRetainedSessions((pane, key) => findSession(pane, key));
  let committed: {
    sessionKey: string | null;
    splitLayout?: ChatSplitLayout;
    unbound?: ReadonlySet<string>;
    retainedSessions: SplitRenderOptions['retainedSessions'];
  } | undefined;
  return {
    snapshot: () => committed,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setFinder: (read: FindSession) => { findSession = read; },
    project: (sessionKey: string | null, splitLayout?: ChatSplitLayout, unbound?: ReadonlySet<string>) => {
      const layout = splitLayout ?? (sessionKey ? singlePaneLayout('c1', 'p1', sessionKey) : undefined);
      const panes = layout?.columns.flatMap(column => column.panes).filter(pane => !unbound?.has(pane.id)) ?? [];
      committed = { sessionKey, splitLayout, unbound, retainedSessions: retained.retain(panes) };
      for (const listener of listeners) listener();
    },
  };
}

export function OpenClawChatPage(props: Props) {
  return <ChatPageForPrincipal key={props.principal} {...props} />;
}

function ChatPageForPrincipal({ routeSessionKey, splitLayout, creationPending, onSessionDrop, containerRef, templateReview,
  findSession, announceSplitAvailability, ...options }: Props) {
  const [state] = useState(createChatPageState);
  const commit = useSyncExternalStore(state.subscribe, state.snapshot, state.snapshot);
  useLayoutEffect(() => { state.setFinder(findSession); }, [findSession, state]);
  const unbound = options.unboundPaneIds;
  const sessionSplitAvailable = options.presented && !creationPending && !options.narrow && !!routeSessionKey;
  useLayoutEffect(() => {
    announceSplitAvailability?.(sessionSplitAvailable);
    return () => announceSplitAvailability?.(false);
  }, [announceSplitAvailability, sessionSplitAvailable]);
  useLayoutEffect(() => {
    if (creationPending) return; // Keep prior pane slots while admission is unresolved.
    state.project(routeSessionKey, splitLayout, unbound);
  }, [creationPending, state, routeSessionKey, splitLayout, unbound]);

  const layout = splitLayout ?? (routeSessionKey ? singlePaneLayout('c1', 'p1', routeSessionKey) : null);
  if (!layout || !commit) return null;
  const current = commit.sessionKey === routeSessionKey && commit.splitLayout === splitLayout && commit.unbound === unbound;
  const snapshot = createChatPageSnapshot(layout, {
    ...options,
    presented: options.presented && current && !creationPending,
    splitMode: !!splitLayout && splitLayout.columns.some(column => column.panes.length > 1 || splitLayout.columns.length > 1),
    retainedSessions: commit.retainedSessions,
  });
  return <ChatPageBody snapshot={snapshot} onSessionDrop={creationPending ? undefined : onSessionDrop}
    containerRef={containerRef} templateReview={templateReview} />;
}
