/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-tool-output-view.tsx, chat-tool-content.solid.tsx.
 */
import { Clipboard, Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ToolPresentationPayload, ToolRunState } from '@/types/chat';
import { ApiError } from '@/services/api';
import { readNativeToolOutput, type NativeToolOutputRef } from '@/services/openclaw-react-chat.service';

function asText(value: unknown) {
  return typeof value === 'string' ? value : value == null ? undefined : JSON.stringify(value, null, 2);
}

export type ChatToolOutput = {
  title: string;
  state: ToolRunState;
  technical: ToolPresentationPayload['technical'];
  nativeResult?: NativeToolOutputRef;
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

export function ChatToolOutputView({ content, scope, presented = true }: {
  content: ChatToolOutput;
  scope?: { conversationId: string; sessionId: string };
  presented?: boolean;
}) {
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ key: string; data?: Awaited<ReturnType<typeof readNativeToolOutput>>;
    issue?: 'denied' | 'unavailable' | 'failed' }>();
  const preview = toolOutputText(content);
  const ref = content.technical.truncated || preview === undefined ? content.nativeResult : undefined;
  const { conversationId, sessionId } = scope ?? {};
  const requestKey = ref && conversationId && sessionId ? JSON.stringify([conversationId, sessionId, ref, attempt]) : undefined;
  useEffect(() => {
    if (!requestKey || !presented || !ref || !conversationId || !sessionId) return;
    const request = new AbortController();
    queueMicrotask(() => {
      if (request.signal.aborted) return;
      void readNativeToolOutput({ conversationId, sessionId }, ref, request.signal).then(data => {
        if (!request.signal.aborted) setRead({ key: requestKey, data });
      }, error => {
        if (request.signal.aborted) return;
        const status = error instanceof ApiError ? error.status : undefined;
        const code = error instanceof ApiError ? error.code : undefined;
        const denied = status === 401 || status === 403 || status === 404 || status === 409 || status === 410 ||
          code === 'NATIVE_CHAT_TARGET_MISMATCH';
        setRead({ key: requestKey, issue: code === 'NATIVE_TOOL_OUTPUT_UNAVAILABLE' ? 'unavailable' : denied ? 'denied' : 'failed' });
      });
    });
    return () => request.abort();
  }, [conversationId, presented, ref, requestKey, sessionId]);
  const current = presented && read?.key === requestKey ? read : undefined;
  const loading = Boolean(requestKey && !current);
  const denied = current?.issue === 'denied';
  const canDisplay = presented && !loading && !denied;
  const text = canDisplay ? current?.data ? asText(current.data.output) : preview : undefined;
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
  return <section className="chat-tool-output" aria-label="Salida de la herramienta" aria-busy={loading}>
    <header className="sidebar-header"><h3 className="sidebar-title">{content.title}</h3></header>
    {loading && <p role="status">Consultando salida…</p>}
    {denied && <p role="alert">La salida ya no está disponible para esta sesión.</p>}
    {current?.issue === 'unavailable' && <p role="status">Gateway ya no ofrece el resultado original.</p>}
    {current?.issue === 'failed' && <p role="alert">No se pudo consultar la salida original.{' '}
      <button type="button" className="btn btn--sm" onClick={() => { setFeedback(undefined); setAttempt(value => value + 1); }}>Reintentar</button></p>}
    {canDisplay && <ChatToolInput technical={content.technical} />}
    {!loading && text !== undefined && <div className="chat-tool-output__actions">
      <button type="button" className="btn btn--sm" onClick={() => void copy()}><Clipboard size={14} aria-hidden /> Copiar salida</button>
      <button type="button" className="btn btn--sm" onClick={download}><Download size={14} aria-hidden /> Descargar salida</button>
    </div>}
    {canDisplay && feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    {text ? <pre className="chat-tool-output__text"><code>{text}</code></pre> : canDisplay && <p role="status">{absent}</p>}
    {canDisplay && (current?.data?.truncated ?? content.technical.truncated) &&
      <p role="status">Parte de la salida se omitió por el límite de esta vista.</p>}
  </section>;
}
