/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · sidebar-layout-legacy-migration.ts. Dash contributes scoped Canvas preferences.
 */
import type { ChatWorkspace } from '@/stores/chat-workspace.store';

type ResultSlot = 'dashboard' | 'browser';
export type LegacyPanelSelection = { slots: ResultSlot[]; active: ResultSlot | null; visible: boolean };

/** Convert only preferences. Resource descriptors stay with their existing owner. */
export function projectLegacyResultTabs(workspace: ChatWorkspace | undefined, conversationId: string): LegacyPanelSelection | undefined {
  if (!workspace || workspace.revoked) return;
  const slots = new Set<ResultSlot>();
  let active: ResultSlot | null = null;
  for (const id of workspace.openIds) {
    const resource = workspace.resources[id];
    if (resource && (resource.id !== id || resource.sourceConversationId !== conversationId)) continue;
    // Board and Browser are deterministic UI entries. No capability or content is recovered from the ID.
    const slot = resource?.kind === 'browser' || id === `browser:${conversationId}` ? 'browser' :
      resource || id === `board:${conversationId}` ? 'dashboard' : undefined;
    if (!slot) continue;
    slots.add(slot);
    if (workspace.activeId === id) active = slot;
  }
  if (!slots.size) return;
  return { slots: Array.from(slots), active, visible: workspace.panelOpen && active !== null };
}
