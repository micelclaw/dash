/**
 * Ported from OpenClaw 2026.11.7 e31bbf0: session-agent-status.ts,
 * svg-image.ts and session-icon-choices.ts.
 * Copyright (c) 2026 OpenClaw Foundation. MIT, see LICENSES/OpenClaw-MIT.txt.
 */

// Palette matches Claude Code's /color names exactly so imported sessions keep
// their color 1:1; clients render theme-tuned hues per name, never raw values.
export const SESSION_COLOR_IDS = [
  "red",
  "blue",
  "green",
  "yellow",
  "purple",
  "orange",
  "pink",
  "cyan",
] as const;

export type SessionColorId = (typeof SESSION_COLOR_IDS)[number];

export function normalizeSessionColorValue(value: string): SessionColorId | null {
  const normalized = value.trim().toLowerCase();
  return SESSION_COLOR_IDS.find((id) => id === normalized) ?? null;
}

export const SESSION_ICON_GLYPH_IDS = [
  "braces",
  "book",
  "monitor",
  "bot",
  "kanban",
  "coins",
] as const;

export type SessionIconGlyphId = (typeof SESSION_ICON_GLYPH_IDS)[number];

const SESSION_ICON_GLYPH_ID_SET = new Set<string>(SESSION_ICON_GLYPH_IDS);
export const SESSION_ICON_SVG_MAX_BYTES = 16 * 1024;
export const SESSION_ICON_SVG_DATA_URL_PREFIX = "data:image/svg+xml,";
const SVG_DATA_URL_RE = /^data:image\/svg\+xml(?:;charset=utf-8)?(;base64)?,/iu;

function normalizeSessionSvgIcon(value: string): string | null {
  // Bound encoded input before decoding; a UTF-8 byte needs at most three URL characters.
  if (value.length > SESSION_ICON_SVG_MAX_BYTES * 3 + 64) {
    return null;
  }
  const dataUrl = SVG_DATA_URL_RE.exec(value);
  let source = value;
  try {
    if (dataUrl) {
      const payload = value.slice(dataUrl[0].length);
      source = dataUrl[1]
        ? new TextDecoder("utf-8", { fatal: true }).decode(
            Uint8Array.from(atob(payload), (char) => char.charCodeAt(0)),
          )
        : decodeURIComponent(payload);
    }
    source = source.trim();
    if (
      new TextEncoder().encode(source).byteLength > SESSION_ICON_SVG_MAX_BYTES ||
      !isSelfContainedSvg(source)
    ) {
      return null;
    }
    return `${SESSION_ICON_SVG_DATA_URL_PREFIX}${encodeURIComponent(source)}`;
  } catch {
    return null;
  }
}
// Anchored RGI_Emoji admits exactly one recommended-for-interchange emoji
// sequence (ZWJ families, flags, keycaps included) and nothing else. Supported
// Node and browser versions provide Unicode Sets; construction avoids the older TS target.
const sessionIconRe = new RegExp("^\\p{RGI_Emoji}$", "v");

export function normalizeSessionIconValue(value: string): string | null {
  const normalized = value.trim();
  if (!normalized) {
    return null;
  }
  if (SESSION_ICON_GLYPH_ID_SET.has(normalized)) {
    return normalized;
  }
  if (normalized.startsWith("<") || /^data:/iu.test(normalized)) {
    return normalizeSessionSvgIcon(normalized);
  }
  return sessionIconRe.test(normalized) ? normalized : null;
}

export const SESSION_ICON_EMOJI_CHOICES = [
  "🦞",
  "🚀",
  "🐛",
  "✅",
  "🔥",
  "📦",
  "🧪",
  "📝",
  "🔍",
  "⚡",
  "🎯",
] as const;

// Sticky `\s*` keeps whitespace skipping identical to the character class used by
// the pattern this scanner replaced, without rescanning the string.
const SVG_PROLOGUE_WHITESPACE_RE = /\s*/y;

function skipSvgPrologueWhitespace(text: string, index: number): number {
  SVG_PROLOGUE_WHITESPACE_RE.lastIndex = index;
  SVG_PROLOGUE_WHITESPACE_RE.exec(text);
  return SVG_PROLOGUE_WHITESPACE_RE.lastIndex;
}

function startsWithToken(text: string, index: number, token: string): boolean {
  return text.slice(index, index + token.length).toLowerCase() === token;
}

/**
 * Recognizes an SVG root element after an optional XML declaration and comments.
 *
 * An index scan rather than a regex on purpose: the equivalent
 * `(?:<!--[\s\S]*?-->\s*)*<svg` backtracks exponentially on comment-like bytes that
 * never reach a root element, and these bytes arrive from remote icon and
 * link-favicon responses on the Gateway's single event loop, so one crafted
 * response would stall every session. A comment ends at its first `-->`, so text
 * between a closed comment and the root element is rejected, not absorbed.
 */
export function startsWithSvgRootElement(text: string): boolean {
  let index = skipSvgPrologueWhitespace(text, 0);
  if (startsWithToken(text, index, "<?xml")) {
    const declarationEnd = text.indexOf(">", index);
    if (declarationEnd < 0) {
      return false;
    }
    index = skipSvgPrologueWhitespace(text, declarationEnd + 1);
  }
  while (startsWithToken(text, index, "<!--")) {
    const commentEnd = text.indexOf("-->", index + "<!--".length);
    if (commentEnd < 0) {
      return false;
    }
    index = skipSvgPrologueWhitespace(text, commentEnd + "-->".length);
  }
  if (!startsWithToken(text, index, "<svg")) {
    return false;
  }
  const delimiter = text[index + "<svg".length];
  return (
    delimiter === ">" ||
    (delimiter === "/" && text[index + "<svg/".length] === ">") ||
    (delimiter !== undefined && /\s/u.test(delimiter))
  );
}

/**
 * SVG images stay self-contained: no script, document expansion, embedded
 * documents, or outbound fetches can reach the browser through an image route.
 */
export function isSelfContainedSvg(text: string): boolean {
  return (
    !text.includes("\0") &&
    !/<!doctype|<!entity/iu.test(text) &&
    !/<\s*(?:script|foreignObject|image|use|iframe)\b/iu.test(text) &&
    !/\b(?:href|xlink:href|src)\s*=/iu.test(text) &&
    startsWithSvgRootElement(text)
  );
}
