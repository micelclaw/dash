/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · markdown-parser.ts file-links rule and file-kind.ts shortestFileLabels.
 */
import type { AllowElement, ExtraProps, Options } from 'react-markdown';
import { isWorkspaceFileLine, isWorkspaceRelativePath, parseScannedWorkspaceFileLink, parseWorkspaceFileLink, scanWorkspaceFileLinks,
  workspaceFileReferenceSuffix, type WorkspaceFileTarget } from './chat-workspace-file-link';

type MarkdownParent = NonNullable<Parameters<AllowElement>[2]>;
type MarkdownElement = NonNullable<ExtraProps['node']>;
type MarkdownChild = MarkdownElement['children'][number];
type MarkdownText = Extract<MarkdownChild, { type: 'text' }>;
type FileDecoration = { target: WorkspaceFileTarget; label: MarkdownText; reference: string };
type SuffixTrie = { count: number; branches: Map<string, SuffixTrie> };

export const workspaceLinkFragment = '#claw-workspace-file:';

// An inert fragment keeps file references inside the renderer's URL policy.
// Serialize a canonical workspace-relative target, never a host locator.
function fileFragment({ path, line }: WorkspaceFileTarget) {
  return workspaceLinkFragment + encodeURIComponent(path) + (line === undefined ? '' : `:${line}`);
}

export function workspaceMarkdownHref(href: string, documentPath?: string) {
  const target = parseWorkspaceFileLink(href, documentPath);
  if (target) return fileFragment(target);
}

export function workspaceMarkdownTarget(href?: string): WorkspaceFileTarget | undefined {
  if (!href?.startsWith(workspaceLinkFragment)) return;
  const [encoded, coordinate, extra] = href.slice(workspaceLinkFragment.length).split(':');
  if (!encoded || extra !== undefined || coordinate !== undefined && !/^\d{1,6}$/u.test(coordinate)) return;
  try {
    const path = decodeURIComponent(encoded);
    if (!isWorkspaceRelativePath(path)) return;
    if (coordinate === undefined) return { path };
    const line = Number(coordinate);
    if (isWorkspaceFileLine(line)) return { path, line };
  } catch { return undefined; }
}

// Shorten only generated labels. Count unique paths so repeated line links
// do not force longer labels, while collisions keep the relevant directory.
function shortenLabels(decorations: FileDecoration[]) {
  const paths = new Map(decorations.map(({ target }) => [target.path, target.path.split('/')]));
  const root: SuffixTrie = { count: 0, branches: new Map() };
  for (const segments of paths.values()) {
    let node = root;
    for (let i = segments.length - 1; i >= 0; i--) {
      const segment = segments[i]!;
      let child = node.branches.get(segment);
      if (!child) node.branches.set(segment, child = { count: 0, branches: new Map() });
      child.count++;
      node = child;
    }
  }
  for (const { label, reference, target } of decorations) {
    const segments = paths.get(target.path)!;
    let node = root;
    let depth = 0;
    while (depth < segments.length) {
      depth++;
      node = node.branches.get(segments[segments.length - depth]!)!;
      if (node.count === 1) break;
    }
    label.value = segments.slice(-depth).join('/') + workspaceFileReferenceSuffix(reference);
  }
}

function workspaceFileLinks() {
  return (tree: MarkdownParent) => {
    const decorations: FileDecoration[] = [];
    function fileLink(reference: string, target: WorkspaceFileTarget, inlineCode?: MarkdownElement): MarkdownElement {
      const label: MarkdownText = { type: 'text', value: reference };
      decorations.push({ label, reference, target });
      return { type: 'element', tagName: 'a', properties: { href: fileFragment(target), title: reference },
        children: [inlineCode ? { ...inlineCode, children: [label] } : label] };
    }
    function visit(children: MarkdownParent['children']) {
      // Run after Markdown parsing to preserve existing links, fenced blocks,
      // and formatted labels. A link cannot contain a generated file button.
      for (let index = 0; index < children.length; index++) {
        const child = children[index];
        if (child?.type === 'element') {
          if (child.tagName === 'a' || child.tagName === 'pre') continue;
          if (child.tagName !== 'code') {
            visit(child.children);
          } else {
            const [code] = child.children;
            if (child.children.length !== 1 || code?.type !== 'text') continue;
            const target = parseScannedWorkspaceFileLink(code.value);
            if (target) children[index] = fileLink(code.value.trim(), target, child);
          }
          continue;
        }
        if (child?.type !== 'text') continue;
        const replacement: MarkdownChild[] = [];
        let offset = 0;
        for (const { reference, target, start, end } of scanWorkspaceFileLinks(child.value)) {
          if (start > offset) replacement.push({ type: 'text', value: child.value.slice(offset, start) });
          replacement.push(fileLink(reference, target));
          offset = end;
        }
        if (!offset) continue;
        if (offset < child.value.length) replacement.push({ type: 'text', value: child.value.slice(offset) });
        children.splice(index, 1, ...replacement);
        index += replacement.length - 1;
      }
    }
    visit(tree.children);
    shortenLabels(decorations);
  };
}

export const chatWorkspaceMarkdownPlugins: Options['rehypePlugins'] = [workspaceFileLinks];
