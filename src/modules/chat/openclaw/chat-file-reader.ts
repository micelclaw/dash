/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-sidebar-file-view.tsx and chat-detail-file-presentation.ts.
 */
export function computeChatFileMatches(content: string, query: string) {
  const needle = query.toLocaleLowerCase();
  if (!needle) return [];
  let start = 0;
  let line = 1;
  const matches: { line: number; start: number; end: number }[] = [];
  for (const breakAt of content.matchAll(/\r\n?|\n/gu)) {
    const end = breakAt.index;
    if (content.slice(start, end).toLocaleLowerCase().includes(needle)) matches.push({ line, start, end });
    start = end + breakAt[0].length;
    line++;
  }
  if (content.slice(start).toLocaleLowerCase().includes(needle)) matches.push({ line, start, end: content.length });
  return matches;
}

function mobileWrapKey(principal: string) {
  return `micelclaw.chat.file-wrap:${principal.split(':', 1)[0]}`;
}

export function loadChatFileWrap(principal?: string) {
  try { return Boolean(principal && localStorage.getItem(mobileWrapKey(principal)) === 'true'); }
  catch { return false; }
}

export function saveChatFileWrap(principal: string | undefined, wrap: boolean) {
  try { if (principal) localStorage.setItem(mobileWrapKey(principal), String(wrap)); }
  catch { /* file reading remains available without storage */ }
}
