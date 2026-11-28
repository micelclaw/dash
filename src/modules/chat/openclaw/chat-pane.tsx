/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/pages/chat/chat-pane.tsx and chat-pane-runtime-view.tsx.
 */

import { useLayoutEffect, useReducer, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { createChatPaneCommitFence } from './chat-pane-runtime-view';
import { useChatPaneHistory } from './use-chat-pane-history';

type PaneProps = {
  conversationId: string;
  presented: boolean;
  render: (input: {
    history: ReturnType<typeof useChatPaneHistory>;
    awaitDomCommit: () => Promise<boolean>;
  }) => ReactNode;
  afterRender?: () => void;
};

export function ChatPane(props: PaneProps) {
  const identity = useAuthStore(state => `${state.user?.id ?? ''}:${state.sessionGeneration}`);
  return <PaneForIdentity key={`${identity}:${props.conversationId}`} {...props} />;
}

function subscribeVisibility(listener: () => void) {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
}

function PaneForIdentity({ conversationId, presented, render, afterRender }: PaneProps) {
  const pageVisible = useSyncExternalStore(subscribeVisibility, () => !document.hidden, () => false);
  const visible = presented && pageVisible;
  const [, requestFrame] = useReducer((revision: number) => revision + 1, 0);
  const [commit] = useState(() => createChatPaneCommitFence(requestFrame));
  const history = useChatPaneHistory(conversationId, visible);
  useLayoutEffect(() => {
    const retire = commit.attach();
    return retire;
  }, [commit]);
  useLayoutEffect(() => {
    commit.commitRender(visible, () => afterRender?.());
  });
  return render({ history, awaitDomCommit: commit.awaitDomCommit });
}
