/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · assistant-internal-scaffolding, final-tags and markdown-code-regions.
 * Dash uses its existing Markdown syntax tree for source offsets.
 */
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { REASONING_TAG_NAMES, reduceReasoningText, scanReasoningTags } from './native-reasoning-tags.ts';

const markdownParser = markdown({ base: markdownLanguage, extensions: [{ remove: ['HTMLBlock', 'HTMLTag'] }] }).language.parser;
type CodeRegion = { start: number; end: number };

function findCodeRegions(text: string): CodeRegion[] {
  if (!/[`~\t]| {4}/u.test(text)) return [];
  const regions: CodeRegion[] = [];
  markdownParser.parse(text).iterate({
    enter(node) {
      if (node.name === 'Image') return false; // Image labels become alt text.
      if (node.name === 'InlineCode' || node.name === 'FencedCode' || node.name === 'CodeBlock') {
        regions.push({ start: node.from, end: node.to });
        return false;
      }
    },
  });
  return regions;
}

function skipWhitespace(text: string, start: number): number {
  let cursor = start;
  while (cursor < text.length && /\s/u.test(text[cursor]!)) cursor++;
  return cursor;
}

type FinalTagMatch = {
  index: number;
  text: string;
  isClose: boolean;
  isSelfClosing: boolean;
};

const FINAL_TAG_NAME = "final";
const FINAL_TAG_CANDIDATE_RE = /<[^<>]*>/g;

function parseAttributeList(text: string): boolean {
  const attribute = /[^\s=/"'<>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?/y;
  let index = skipWhitespace(text, 0);
  while (index < text.length) {
    attribute.lastIndex = index;
    if (!attribute.test(text)) {
      return false;
    }
    index = skipWhitespace(text, attribute.lastIndex);
  }
  return true;
}

/** Parses a candidate `<final>` tag while rejecting lookalike names and malformed attributes. */
function parseFinalTag(text: string): Omit<FinalTagMatch, "index" | "text"> | null {
  let body = text.slice(1, -1).trimStart();
  let isClose = false;
  if (body.startsWith("/")) {
    isClose = true;
    body = body.slice(1).trimStart();
  }

  if (!body.toLowerCase().startsWith(FINAL_TAG_NAME)) {
    return null;
  }
  const boundary = body[FINAL_TAG_NAME.length] ?? "";
  if (boundary && !/\s/.test(boundary) && boundary !== "/") {
    return null;
  }

  let rest = body.slice(FINAL_TAG_NAME.length);
  if (isClose) {
    return rest.trim().length === 0 ? { isClose: true, isSelfClosing: false } : null;
  }

  const trimmedRest = rest.trimEnd();
  const isSelfClosing = trimmedRest.endsWith("/");
  rest = isSelfClosing ? trimmedRest.slice(0, -1) : rest;
  if (!parseAttributeList(rest)) {
    return null;
  }
  return { isClose: false, isSelfClosing };
}

/** Finds valid `<final>` control tags so callers can strip only actual model markers. */
function findFinalTagMatches(text: string): FinalTagMatch[] {
  const matches: FinalTagMatch[] = [];
  for (const match of text.matchAll(FINAL_TAG_CANDIDATE_RE)) {
    const tagText = match[0];
    const parsed = parseFinalTag(tagText);
    if (!parsed) {
      continue;
    }
    matches.push({
      index: match.index ?? 0,
      text: tagText,
      ...parsed,
    });
  }
  return matches;
}

/** Removes final-answer markers outside Markdown code while preserving their enclosed answer. */
function stripFinalTags(text: string): string {
  const matches = findFinalTagMatches(text);
  if (matches.length === 0) {
    return text;
  }
  // Literal examples must survive the final delivery sanitizer, just as they do reasoning cleanup.
  const codeRegions = findCodeRegions(text);
  let codeIndex = 0;
  let output = "";
  let lastIndex = 0;
  const leadingThink = /^\s*<think>/iu.test(text);
  let recoveredBoundary = false;
  for (const match of matches) {
    // Both lists are ordered; advance once rather than rescanning every code region per tag.
    let codeRegion = codeRegions[codeIndex];
    while (codeRegion && codeRegion.end <= match.index) {
      codeIndex += 1;
      codeRegion = codeRegions[codeIndex];
    }
    if (codeRegion && codeRegion.start <= match.index) {
      continue;
    }
    output += text.slice(lastIndex, match.index);
    // Legacy replies sometimes begin the answer without first closing <think>.
    // Recover only the single leading, public wrapper known to that format.
    if (leadingThink && !recoveredBoundary && !match.isClose && !match.isSelfClosing &&
      scanReasoningTags(text.slice(0, match.index)).tags.length === 1) {
      output += '</think>';
      recoveredBoundary = true;
    }
    lastIndex = match.index + match.text.length;
  }
  output += text.slice(lastIndex);
  return output;
}


const modelTag = new RegExp(`<\\s*\\/?\\s*(?:${[...REASONING_TAG_NAMES, FINAL_TAG_NAME].join('|')})(?=[\\s/>])`, 'iu');

function omitPendingMarker(text: string): string {
  const pending = scanReasoningTags(text, false).pendingStart;
  const last = text.lastIndexOf('<');
  const finalName = last > text.lastIndexOf('>') ? /^<\s*\/?\s*([a-z]+)(?=\s|$)/iu.exec(text.slice(last))?.[1] : undefined;
  const start = pending ?? (finalName && FINAL_TAG_NAME.startsWith(finalName.toLowerCase()) ? last : undefined);
  return start === undefined || findCodeRegions(text).some(({ start: from, end }) => start >= from && start < end)
    ? text : text.slice(0, start);
}

export function splitAssistantReply(text: string, options?: { streaming: boolean }): { text: string; thinking?: string } {
  if (!text.includes('<')) return { text };
  if (options?.streaming) text = omitPendingMarker(text);
  if (!modelTag.test(text)) return { text };
  const withoutFinalTags = stripFinalTags(text);
  const code = findCodeRegions(withoutFinalTags).map(({ start, end }): [number, number] => [start, end]);
  const parts = reduceReasoningText(withoutFinalTags, code, { depth: 0, visibleEver: false },
    { mode: 'hide', final: true, scope: 'all' });
  const visible = parts.filter(part => part.kind === 'text').map(part => part.text).join('');
  const thinking = parts.filter(part => part.kind === 'thinking').map(part => part.text).join('').trim();
  return { text: visible, ...(thinking && { thinking }) };
}
