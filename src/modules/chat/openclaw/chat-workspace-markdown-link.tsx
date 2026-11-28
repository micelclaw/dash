/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · markdown-file-links.ts and styles/chat/text.css.
 */
import { Book, Braces, FileCode, FileText, Image, LayoutGrid, Package, Sparkles, Terminal } from 'lucide-react';
import { createContext, useContext, type ReactNode } from 'react';
import type { Components } from 'react-markdown';
import type { WorkspaceFileTarget } from './chat-workspace-file-link';
import { workspaceLinkFragment, workspaceMarkdownTarget } from './chat-workspace-file-link-markdown';

export type OpenWorkspaceFileLink = (target: WorkspaceFileTarget, trigger: HTMLButtonElement) => void;
export const WorkspaceMarkdownContext = createContext<{ documentPath?: string; open?: OpenWorkspaceFileLink }>({});

// e31bbf0 · file-kind.ts: filenames precede extension categories.
const manifestNames = new Set(['bun.lock', 'package-lock.json', 'package.json', 'pnpm-lock.yaml', 'yarn.lock']);
const iconExtensions: ReadonlyArray<readonly [typeof FileText, string]> = [
  [LayoutGrid, 'astro jsx svelte tsx vue'],
  [Braces, 'cfg conf ini json jsonc lock plist proto toml xml yaml yml'],
  [Image, 'avif gif ico jpeg jpg png svg webp'],
  [Book, 'markdown md mdx'],
  [Terminal, 'bash fish sh zsh'],
  [FileCode, 'c cc cjs cpp cs css cts go h hpp htm html java js kt kts less mjs mts php py rb rs scss sql swift ts'],
];
const iconProps = { size: '1em', 'aria-hidden': true } as const;
const manifestIcon = <Package {...iconProps} />;
const skillIcon = <Sparkles {...iconProps} />;
const fallbackIcon = <FileText {...iconProps} />;
const workspaceIcons = new Map(iconExtensions.flatMap(([Icon, extensions]) => {
  const glyph = <Icon {...iconProps} />;
  return extensions.split(' ').map(extension => [extension, glyph] as const);
}));

function fileIcon(path: string) {
  const filename = path.split('/').at(-1)?.toLowerCase() ?? '';
  if (manifestNames.has(filename)) return manifestIcon;
  if (filename === 'skill.md') return skillIcon;
  const dot = filename.lastIndexOf('.');
  return (dot > 0 ? workspaceIcons.get(filename.slice(dot + 1)) : undefined) ?? fallbackIcon;
}

export function WorkspaceMarkdownLink({ target, open, title, children }: {
  target: WorkspaceFileTarget; open?: OpenWorkspaceFileLink; title?: string; children?: ReactNode;
}) {
  if (!open) return <span>{children}</span>;
  return <button type="button" className="chat-workspace-markdown-link"
    title={title ?? `${target.path}${target.line ? `:${target.line}` : ''}`} onClick={event => open(target, event.currentTarget)}>
    {fileIcon(target.path)}{children}
  </button>;
}

export const documentMarkdownComponents: Components = {
  a: function WorkspaceDocumentAnchor({ href, children, title }) {
    const { documentPath, open } = useContext(WorkspaceMarkdownContext);
    const target = documentPath && workspaceMarkdownTarget(href);
    if (target) return <WorkspaceMarkdownLink target={target} open={open} title={title}>{children}</WorkspaceMarkdownLink>;
    if (href && /^(?:https?:\/\/|mailto:)/iu.test(href)) return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
    if (href?.startsWith('#') && !href.startsWith(workspaceLinkFragment)) return <a href={href}>{children}</a>;
    return <span>{children}</span>;
  },
  img: ({ alt }) => <span>{alt}</span>,
};
