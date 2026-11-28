/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/pages/chat/chat-page-retained-sessions.ts
 */

import type { ChatSplitPane } from './chat-split-layout';

const RETAINED_SESSIONS_PER_PANE = 3;
type SessionRetention = { hasQueuedMessageEdit: boolean; prepareForEviction?: () => void };

/** One instance per authenticated page owner. Navigation and teardown stay with the host. */
export class ChatPageRetainedSessions {
  private readonly sessionsByPane = new Map<string, Map<string, number>>();
  private readonly findSession: (paneId: string, sessionKey: string) => SessionRetention | undefined;

  constructor(findSession: (paneId: string, sessionKey: string) => SessionRetention | undefined) {
    this.findSession = findSession;
  }

  retain(panes: readonly ChatSplitPane[]): ReadonlyMap<string, readonly (string | undefined)[]> {
    const paneIds = new Set(panes.map(pane => pane.id));
    for (const paneId of this.sessionsByPane.keys()) {
      if (!paneIds.has(paneId)) this.sessionsByPane.delete(paneId);
    }
    return new Map(panes.map(pane => [pane.id, this.retainPane(pane)]));
  }

  discardPane(paneId: string): void {
    this.sessionsByPane.delete(paneId);
  }

  private retainPane(pane: ChatSplitPane): (string | undefined)[] {
    let retained = this.sessionsByPane.get(pane.id);
    if (!retained) {
      retained = new Map();
      this.sessionsByPane.set(pane.id, retained);
    }
    const slots: (string | undefined)[] = Array.from({ length: RETAINED_SESSIONS_PER_PANE });
    for (const [key, slot] of retained) slots[slot] = key;

    // Core supplies a canonical key. No case-folding or equivalence across authorities.
    const retainedKey = pane.sessionKey;
    let slot = retained.get(retainedKey);
    if (slot === undefined) {
      slot = slots.indexOf(undefined);
      if (slot < 0) {
        const candidate = [...retained].find(([key]) => !this.findSession(pane.id, key)?.hasQueuedMessageEdit);
        if (candidate) {
          const [evictedKey, evictedSlot] = candidate;
          this.findSession(pane.id, evictedKey)?.prepareForEviction?.();
          retained.delete(evictedKey);
          slot = evictedSlot;
        } else slot = slots.length;
      }
      slots[slot] = retainedKey;
    }
    retained.delete(retainedKey);
    retained.set(retainedKey, slot);
    for (const [key, retainedSlot] of retained) {
      if (retained.size <= RETAINED_SESSIONS_PER_PANE) break;
      if (key === retainedKey || this.findSession(pane.id, key)?.hasQueuedMessageEdit) continue;
      this.findSession(pane.id, key)?.prepareForEviction?.();
      retained.delete(key);
      slots[retainedSlot] = undefined;
    }
    while (slots.length > RETAINED_SESSIONS_PER_PANE && slots.at(-1) === undefined) slots.pop();
    return slots;
  }
}
