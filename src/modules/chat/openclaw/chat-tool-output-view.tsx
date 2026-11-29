/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-tool-output-view.tsx, chat-tool-content.solid.tsx.
 */
import { Clipboard, Download } from 'lucide-react';
import { useState } from 'react';
import type { ToolPresentationPayload, ToolRunState } from '@/types/chat';

function asText(value: unknown) {
  return typeof value === 'string' ? value : value == null ? undefined : JSON.stringify(value, null, 2);
}

export type ChatToolOutput = {
  title: string;
  state: ToolRunState;
  technical: ToolPresentationPayload['technical'];
};

export function toolOutputText({ state, technical }: ChatToolOutput) {
  return asText(state === 'error' ? technical.error ?? technical.output : technical.output);
}

export function ChatToolInput({ technical }: Pick<ChatToolOutput, 'technical'>) {
  const text = asText(technical.input);
  if (text === undefined) return null;
  return <details className="chat-tool-output__input">
    <summary>Entrada</summary>
    <pre>{text}</pre>
  </details>;
}

export function ChatToolOutputView({ content }: { content: ChatToolOutput }) {
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const text = toolOutputText(content);
  const absent = content.state === 'error' ? 'La operación falló sin entregar detalles para esta vista.'
    : content.state === 'running' || content.state === 'pending' ? 'Todavía no hay salida.'
    : content.technical.output_present ? 'La operación devolvió una salida vacía.' : 'No hay una salida disponible para esta operación.';
  const copy = async () => {
    if (text === undefined) return;
    try {
      await navigator.clipboard.writeText(text);
      setFeedback({ text: 'Salida copiada.' });
    } catch {
      setFeedback({ text: 'No se pudo copiar la salida.', error: true });
    }
  };
  const download = () => {
    if (text === undefined) return;
    setFeedback(undefined);
    let url: string | undefined;
    try {
      url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'salida-herramienta.txt';
      link.click();
      const downloadUrl = url;
      setTimeout(() => URL.revokeObjectURL(downloadUrl), 0);
    } catch {
      if (url) URL.revokeObjectURL(url);
      setFeedback({ text: 'No se pudo descargar la salida.', error: true });
    }
  };
  return <section className="chat-tool-output" aria-label="Salida de la herramienta">
    <header className="sidebar-header"><h3 className="sidebar-title">{content.title}</h3></header>
    <ChatToolInput technical={content.technical} />
    {text !== undefined && <div className="chat-tool-output__actions">
      <button type="button" className="btn btn--sm" onClick={() => void copy()}><Clipboard size={14} aria-hidden /> Copiar salida</button>
      <button type="button" className="btn btn--sm" onClick={download}><Download size={14} aria-hidden /> Descargar salida</button>
    </div>}
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    {text ? <pre className="chat-tool-output__text"><code>{text}</code></pre> : <p role="status">{absent}</p>}
    {content.technical.truncated && <p role="status">Parte de la salida se omitió por el límite de esta vista.</p>}
  </section>;
}
