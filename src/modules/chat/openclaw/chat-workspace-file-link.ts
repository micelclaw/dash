/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · markdown-file-links.ts, markdown-link-boundary.ts and chat-session-workspace.ts.
 * Dash receives workspace-relative references from Core.
 */
export type WorkspaceFileTarget = { path: string; line?: number };
export type WorkspaceFileLocation = { line: number };

const bareFileExtensions = new Set(
  'astro bash c cc cfg cjs conf cpp cs css csv diff fish go h hpp htm html ini java js json jsonc jsx kt kts less lock log markdown md mdx mjs patch plist proto py rb rs scss sh sql svelte svg swift toml ts tsx txt vue xml yaml yml zsh'.split(' '),
);
const lineSuffixSource = ':\\d{1,6}(?:[-:]\\d{1,6})?';
const lineSuffix = /:(\d{1,6})(?:[-:]\d{1,6})?$/u;
const domain = '[\\p{L}\\p{M}\\p{N}-]+(?:\\.[\\p{L}\\p{M}\\p{N}-]+)*\\.(?:[\\p{L}\\p{M}]{2,}|[xX][nN]--[A-Za-z0-9-]+)';
const domainPath = new RegExp(`^${domain}/`, 'u');
const segment = '[\\p{L}\\p{M}\\p{N}_.@#+-]+';
const extension = '[A-Za-z][A-Za-z0-9]{0,7}';
const name = `${segment}\\.${extension}`;
const prefixed = `(?:~/|\\.\\./|\\./|/)(?:${segment}/)*${name}`;
const unprefixed = `(?!${domain}/)${segment}(?:/${segment})*/${name}`;
// Consume host paths as a whole so a valid-looking suffix cannot become a workspace target.
const windowsAbsolute = `[A-Za-z]:[\\\\/](?:${segment}[\\\\/])*${name}`;
const end = '(?!\\.?[\\p{L}\\p{M}\\p{N}_])';
const filePattern = `(?:${prefixed}|${windowsAbsolute}|${unprefixed})(?:${lineSuffixSource})?${end}|${name}${lineSuffixSource}${end}`;
const scannedReference = new RegExp(`^(?:${filePattern})$`, 'u');
const scannedBareName = new RegExp(`^${segment}\\.(${extension})$`, 'u');
const scan = new RegExp(filePattern, 'gu');

export function isWorkspaceFileLine(line: unknown): line is number {
  return typeof line === 'number' && Number.isInteger(line) && line >= 1 && line <= 999_999;
}

export function isWorkspaceRelativePath(path: unknown, rootAllowed = false): path is string {
  return typeof path === 'string' && (rootAllowed && path === '' ||
    path.length > 0 && path.length <= 4096 && !/[\\:\p{Cc}]/u.test(path) &&
    path.split('/').every(part => part !== '' && part !== '.' && part !== '..'));
}

export function parseWorkspaceFileLink(href: string, documentPath?: string): WorkspaceFileTarget | undefined {
  const raw = href.split('#', 1)[0];
  if (!raw || raw.includes('?') || documentPath === undefined && raw !== href) return;
  let decoded: string;
  try { decoded = decodeURIComponent(raw); } catch { return; }
  return resolveWorkspaceFilePath(decoded, documentPath);
}

function resolveWorkspaceFilePath(decoded: string, documentPath?: string): WorkspaceFileTarget | undefined {
  const suffix = lineSuffix.exec(decoded);
  const line = suffix ? Number(suffix[1]) : undefined;
  if (line === 0) return;
  const reference = suffix ? decoded.slice(0, suffix.index) : decoded;
  if (!reference || /^(?:[/\\]|~[/\\])|[\\:\p{Cc}]/u.test(reference)) return;
  const parts = reference.split('/');
  const filename = parts.at(-1);
  if (!filename || filename === '.' || filename === '..') return;
  if (documentPath === undefined) {
    const extension = /\.([a-z0-9]{1,8})$/iu.exec(filename)?.[1]?.toLowerCase();
    if (!extension || (parts.length === 1 && !suffix && !bareFileExtensions.has(extension))) return;
    if (domainPath.test(reference)) return;
  } else if (!isWorkspaceRelativePath(documentPath)) return;
  const resolved = documentPath?.split('/').slice(0, -1) ?? [];
  for (const part of parts) {
    if (!part) return;
    if (part === '.') continue;
    if (part === '..') {
      if (!resolved.length) return;
      resolved.pop();
    } else resolved.push(part);
  }
  const path = resolved.join('/');
  if (isWorkspaceRelativePath(path)) return { path, ...(line !== undefined && { line }) };
}

export function workspaceFileReferenceSuffix(reference: string) {
  return lineSuffix.exec(reference)?.[0] ?? '';
}

export function parseScannedWorkspaceFileLink(reference: string) {
  const raw = reference.trim();
  const bareExtension = scannedBareName.exec(raw)?.[1]?.toLowerCase();
  if (!scannedReference.test(raw) && !(bareExtension && bareFileExtensions.has(bareExtension))) return;
  return resolveWorkspaceFilePath(raw);
}

export function* scanWorkspaceFileLinks(text: string) {
  for (const { 0: reference, index: start } of text.matchAll(scan)) {
    const end = start + reference.length;
    const before = text[start - 1];
    const after = text[end];
    if (before !== undefined && !/\s/u.test(before) && !"([{<\"'`".includes(before)) continue;
    if (after !== undefined && !/\s/u.test(after) && !".,;:!?)]}>\"'".includes(after)) continue;
    const target = parseScannedWorkspaceFileLink(reference);
    if (target) yield { reference, target, start, end };
  }
}
