/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · input-history.ts and components/chat-composer-dom.ts.
 */
import { readChatUserInput } from './chat-thread-grouping';

const limit = 100;
type Entry = { text: string; ts: number };
const localEntries = new Map<string, Entry[]>();

export function recordChatInput(scope: string | undefined, message: string) {
  const text = message.trim();
  if (!scope || !text) return;
  const previous = localEntries.get(scope) ?? [];
  if (previous[0]?.text === text) return;
  localEntries.delete(scope);
  localEntries.set(scope, [{ text, ts: Date.now() }, ...previous].slice(0, limit));
  while (localEntries.size > limit) localEntries.delete(localEntries.keys().next().value!);
}

export function clearChatInputHistory() {
  localEntries.clear();
}

export function readChatInputHistory(scope: string, messages: readonly unknown[], originalUserText: ReadonlyMap<string, string>) {
  const entries = [...(localEntries.get(scope) ?? [])];
  for (let index = messages.length - 1; index >= Math.max(0, messages.length - limit); index--) {
    const input = readChatUserInput(messages[index], originalUserText);
    if (input) entries.push(input);
  }
  return [...new Set(entries.sort((left, right) => right.ts - left.ts).map(entry => entry.text))];
}

export type ChatInputHistoryRound = { scope: string; items: string[]; index: number; draft: string };
type HistoryKey = {
  key: string; selectionStart: number; selectionEnd: number;
  altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; isComposing?: boolean;
};

/** Freeze the input list for one keyboard traversal, even when history is prepended. */
export function navigateChatInputHistory(scope: string, text: string, current: ChatInputHistoryRound | undefined,
  input: HistoryKey, snapshot: () => string[]) {
  const round = current?.scope === scope && current.items[current.index] === text ? current : undefined;
  if (input.key !== 'ArrowUp' && input.key !== 'ArrowDown' || input.altKey || input.ctrlKey || input.metaKey || input.shiftKey ||
    input.isComposing || input.selectionStart !== input.selectionEnd || !round && (input.key === 'ArrowDown' || input.selectionStart !== 0)) return { round };
  const items = round?.items ?? snapshot();
  const index = (round?.index ?? -1) + (input.key === 'ArrowUp' ? 1 : -1);
  if (index < -1 || index >= items.length) return { round };
  const original = round?.draft ?? text;
  const value = index === -1 ? original : items[index]!;
  return { round: index === -1 ? undefined : { scope, items, index, draft: original }, value,
    caret: input.key === 'ArrowUp' ? 0 : value.length };
}
