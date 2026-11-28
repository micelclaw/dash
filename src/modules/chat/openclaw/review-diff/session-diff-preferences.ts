/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · session-diff-preferences.ts. Dash partitions browser preferences by actor.
 */
export type ReviewMode = 'auto' | 'unified' | 'split';
type ReviewPreferences = { mode: ReviewMode; mobileSplit: boolean; wrap: boolean; words: boolean };

function preferenceKey(principal: string) {
  return `micelclaw.chat.review.v1:${principal.split(':', 1)[0]}`;
}

export function readReviewPreferences(principal: string): ReviewPreferences {
  let value: Partial<ReviewPreferences> | null = null;
  try { value = JSON.parse(localStorage.getItem(preferenceKey(principal)) ?? 'null'); }
  catch { /* An unavailable preference does not block the diff. */ }
  return {
    mode: value?.mode === 'unified' || value?.mode === 'split' ? value.mode : 'auto',
    mobileSplit: value?.mobileSplit === true,
    wrap: value?.wrap === true,
    words: value?.words !== false,
  };
}

export function storeReviewPreferences(principal: string, patch: Partial<ReviewPreferences>) {
  try { localStorage.setItem(preferenceKey(principal), JSON.stringify({ ...readReviewPreferences(principal), ...patch })); }
  catch { /* The current view keeps working with its local choice. */ }
}
