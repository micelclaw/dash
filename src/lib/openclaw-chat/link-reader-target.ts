export type ChatLinkReader = { label: string; hosts: string[]; path_pattern: string };
const patterns = new WeakMap<ChatLinkReader, RegExp | null>();

export function readerUrl(value: string): URL | undefined {
  // eslint-disable-next-line no-control-regex -- Disallow URL parser normalization of ASCII control characters.
  if (value.length > 8192 || /[\u0000-\u0020\u007f\\]/u.test(value)) return;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
    url.hash = '';
    return url;
  } catch { return; }
}

// OpenClaw 11.7 e31bbf0, link-reader-target.ts. The UI uses the native
// descriptor only for affordances; Core resolves it again before dispatch.
export function findChatLinkReader(href: string, readers: readonly ChatLinkReader[]) {
  const url = readerUrl(href);
  if (!url) return;
  const reader = readers.find(candidate => {
    if (!candidate.hosts.includes(url.hostname)) return false;
    let pattern = patterns.get(candidate);
    if (pattern === undefined) {
      try { pattern = new RegExp(candidate.path_pattern, 'u'); } catch { pattern = null; }
      patterns.set(candidate, pattern);
    }
    return pattern?.test(url.pathname) === true;
  });
  return reader && { url: url.href, label: reader.label };
}
