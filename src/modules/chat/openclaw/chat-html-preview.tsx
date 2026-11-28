/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-html-preview-view.tsx. The Dash preview only displays static bytes.
 */
import { useMemo } from 'react';
import DOMPurify from 'dompurify';

const policy = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

export default function ChatHtmlPreview({ title, content }: { title: string; content: string }) {
  const doc = useMemo(() => {
    const sanitized = DOMPurify.sanitize(content, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['base', 'meta', 'link', 'iframe', 'object', 'embed', 'form', 'audio', 'video', 'source'],
      FORBID_ATTR: ['srcset', 'href', 'target', 'ping', 'background', 'download'],
    });
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"></head><body>${sanitized}</body></html>`;
  }, [content]);
  return <iframe className="chat-workspace-file__html" title={`Vista previa de ${title}`} sandbox="" referrerPolicy="no-referrer" srcDoc={doc} />;
}
