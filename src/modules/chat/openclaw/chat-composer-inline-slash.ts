/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · lib/chat/commands.ts and components/chat-composer-inline-slash.ts.
 */

export type SlashRange = { start: number; end: number };

export function findSlashCompletion(text: string, caret: number) {
  const beforeCaret = text.slice(0, caret);
  const match = /(?:^|\s)\/([^\s/:]*)(:?)$/u.exec(beforeCaret);
  if (!match) return;
  const start = match.index + match[0].indexOf('/');
  if (text[start + 1] === '/') return;
  let end = caret;
  while (end < text.length && !/\s/u.test(text[end]!)) end++;
  return { start, end, query: match[1]!.toLowerCase(), skillOnly: match[2] === ':',
    inline: Boolean(text.slice(0, start).trim() || text.slice(end).trim() || match[2]) };
}

export function editInlineSlash(text: string, range: SlashRange, replacement: string, separator = true) {
  const before = text.slice(0, range.start);
  let after = text.slice(range.end);
  if (!replacement && (!before || /\s$/u.test(before)) && /^\s/u.test(after)) after = after.slice(1);
  const space = replacement && separator && !/^\s/u.test(after) ? ' ' : '';
  const inserted = `${before}${replacement}${space}`;
  return { text: `${inserted}${after}`, caret: inserted.length };
}

/** A directly typed inline invocation ends at the caret and takes one argument. */
export function readDirectInlineArgument(text: string, caret: number) {
  const prefix = text.slice(0, caret);
  const match = /(?:^|\s)\/([A-Za-z0-9_-]+)\s+(\S+)\s*$/u.exec(prefix);
  if (!match || (text[caret] && !/\s/u.test(text[caret]!))) return;
  const start = match.index + match[0].indexOf('/');
  if (!text.slice(0, start).trim() && !text.slice(caret).trim()) return;
  return { start, end: caret, invocation: `/${match[1]} ${match[2]}` };
}
