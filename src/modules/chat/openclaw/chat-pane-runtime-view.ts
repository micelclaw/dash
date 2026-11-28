/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/pages/chat/chat-pane-runtime-view.tsx (DOM commit barrier)
 */

type PendingCommit = { promise: Promise<boolean>; resolve: (completed: boolean) => void };

/** The pane owner calls commit only from React's layout phase. Hidden panes park waits. */
export function createChatPaneCommitFence(requestFrame?: () => void) {
  let pending: PendingCommit | undefined;
  let disposed = false;
  let inLayout = false;
  let mount: symbol | undefined;

  function settle(completed: boolean) {
    const finish = pending;
    pending = undefined;
    finish?.resolve(completed);
  }

  return {
    attach() {
      const renderOwner = Symbol('pane-commit');
      mount = renderOwner;
      return () => {
        if (mount === renderOwner) mount = undefined;
        queueMicrotask(() => {
          // Strict Mode reattaches effects without retiring the committed pane.
          if (mount) return;
          disposed = true;
          settle(false);
        });
      };
    },
    awaitDomCommit(): Promise<boolean> {
      if (disposed) return Promise.resolve(false);
      if (inLayout) return Promise.resolve(true);
      if (!pending) {
        let resolve!: PendingCommit['resolve'];
        const promise = new Promise<boolean>(settle => { resolve = settle; });
        pending = { promise, resolve };
        requestFrame?.();
      }
      return pending.promise;
    },
    commitRender(presented: boolean, afterRender: () => void) {
      if (disposed || !presented) return;
      inLayout = true;
      try {
        afterRender();
        settle(true);
      } finally {
        inLayout = false;
      }
    },
    dispose() {
      disposed = true;
      settle(false);
    },
  };
}
