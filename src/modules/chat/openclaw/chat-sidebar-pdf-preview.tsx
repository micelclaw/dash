/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-pdf-preview.tsx. Use the existing Dash PDF.js canvas reader.
 */
import { useEffect, useState } from 'react';
import { ApiError } from '@/services/api';
import { downloadChatArtifact, downloadChatFile, type ChatFileScope } from '@/services/openclaw-chat-files.service';
import WorkspacePdfPreview from '../WorkspacePdfPreview';

const previewLimit = 16 * 1024 * 1024;

export default function ChatSidebarPdfPreview({ scope, path, artifactId, size, onUnavailable }: {
  scope: ChatFileScope; path: string; artifactId?: string; size?: number; onUnavailable: () => void;
}) {
  const { conversationId, sessionId } = scope;
  const [result, setResult] = useState<{ url: string } | { error: string }>();
  useEffect(() => {
    if (size !== undefined && size > previewLimit) return;
    const operation = new AbortController();
    const signal = AbortSignal.any([operation.signal, AbortSignal.timeout(10_000)]);
    let url: string | undefined;
    const scope = { conversationId, sessionId };
    queueMicrotask(() => {
      if (operation.signal.aborted) return;
      const read = artifactId ? downloadChatArtifact(scope, artifactId, signal, previewLimit)
        : downloadChatFile(scope, path, signal, previewLimit);
      void read.then(async ({ blob }) => {
        const header = await blob.slice(0, 1024).text();
        signal.throwIfAborted();
        if (!header.includes('%PDF-')) throw new Error('Invalid PDF header');
        url = URL.createObjectURL(blob.slice(0, blob.size, 'application/pdf'));
        setResult({ url });
      }).catch(error => {
        if (operation.signal.aborted) return;
        if (error instanceof ApiError && [403, 404, 409, 410].includes(error.status ?? 0)) onUnavailable();
        else setResult({ error: 'No se pudo mostrar el PDF. Puedes descargar el archivo.' });
      });
    });
    return () => {
      operation.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [artifactId, conversationId, onUnavailable, path, sessionId, size]);

  if (size !== undefined && size > previewLimit) return <p role="status">El PDF supera el límite de vista previa. Puedes descargar el archivo.</p>;
  if (!result) return <p role="status">Cargando PDF…</p>;
  if ('error' in result) return <p role="alert">{result.error}</p>;
  return <WorkspacePdfPreview url={result.url} />;
}
