/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-thread-items.ts, messageMatchesSearchQuery.
 */
import MarkdownIt, { type MarkdownIt as MarkdownParser } from 'markdown-it';
import type { ThreadGroup, ThreadMessage } from './chat-thread-grouping.ts';

export const normalizeTranscriptQuery = (value: string) => value.trim().toLowerCase().normalize('NFC');
const normalizePhrase = (value: string) => normalizeTranscriptQuery(value).replace(/\s+/gu, ' ');
let parser: MarkdownParser | undefined;
const displayText = new WeakMap<ThreadMessage, { source: string; normalized: string }>();

export function matchesTranscriptQuery(text: string, query: string, markdown: boolean, message?: ThreadMessage) {
  if (!query || normalizeTranscriptQuery(text).includes(query)) return true;
  if (!markdown) return normalizePhrase(text).includes(normalizePhrase(query));
  const previous = message && displayText.get(message);
  if (previous?.source === text) return previous.normalized.includes(normalizePhrase(query));
  parser ??= new MarkdownIt({ html: true, linkify: false });
  const visible = parser.parse(text, {}).flatMap(token => token.children
    ? [token.children.map(inline => ['text', 'code_inline', 'image'].includes(inline.type)
      ? inline.content : inline.type === 'softbreak' || inline.type === 'hardbreak' ? ' ' : '').join('')]
    : token.type === 'code_block' || token.type === 'fence' ? [token.content] : []).join(' ');
  const normalized = normalizePhrase(visible);
  if (message) displayText.set(message, { source: text, normalized });
  return normalized.includes(normalizePhrase(query));
}

export function visibleTranscriptGroups(groups: readonly ThreadGroup[], query: string,
  recovered: ReadonlyMap<string, string>): readonly ThreadGroup[] {
  if (!query) return groups;
  const result: ThreadGroup[] = [];
  for (const group of groups) {
    const matches = (message: ThreadMessage) => matchesTranscriptQuery(recovered.get(message.key) ?? message.text,
      query, group.role === 'assistant' && message.command !== 'status', message);
    const messages = group.messages.filter(matches);
    if (messages.length) result.push({ ...group, messages, workChunks: undefined });
  }
  return result;
}
