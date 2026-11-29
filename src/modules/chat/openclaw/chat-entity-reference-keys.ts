import MarkdownIt, { type MarkdownIt as MarkdownParser } from 'markdown-it';
import { resolveEntityReference } from '@/config/entity-refs';
import { parseClawHref } from '@/lib/entity-mention';

let markdown: MarkdownParser | undefined;

// Aliases share a canonical entity type. The ID remains part of the key even
// for modules whose current route opens a shared list.
export function chatEntityReferenceKey(type: string, id: string) {
  return JSON.stringify([resolveEntityReference(type, id)?.aliasOf ?? type, id]);
}

export function markdownEntityReferences(texts: readonly string[]) {
  const references: NonNullable<ReturnType<typeof parseClawHref>>[] = [];
  for (const text of texts) {
    if (!text.includes('claw://')) continue;
    // Parse only. Recognizing raw HTML blocks keeps literal references inside
    // them out of the result, matching the message renderer's Markdown grammar.
    markdown ??= new MarkdownIt({ html: true, linkify: false });
    for (const block of markdown.parse(text, {})) {
      for (const token of block.children ?? []) {
        if (token.type !== 'link_open') continue;
        const href = token.attrGet('href');
        const ref = typeof href === 'string' ? parseClawHref(href) : null;
        if (ref) references.push(ref);
      }
    }
  }
  return references;
}

export function renderedMarkdownEntityKeys(references: ReturnType<typeof markdownEntityReferences>) {
  const keys = new Set<string>();
  for (const { domain, id } of references) {
    if (resolveEntityReference(domain, id)) keys.add(chatEntityReferenceKey(domain, id));
  }
  return keys;
}
