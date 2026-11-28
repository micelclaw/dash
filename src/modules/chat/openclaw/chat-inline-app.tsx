/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · components/mcp-app-view.tsx and components/mcp-app-view-owner.ts.
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import { ApiError } from '@/services/api';
import { readNativeChatInlineApp } from '@/services/openclaw-react-chat.service';
import { useAuthStore } from '@/stores/auth.store';
import { useProfileStore } from '@/stores/profile.store';
import type { ChatInlineAppReference } from './chat-inline-app-reference';
import './chat-inline-app.css';

const IsolatedApp = lazy(async () => ({ default: (await import('../mcp-apps/MCPAppFrame')).MCPAppFrame }));
type Scope = Parameters<typeof readNativeChatInlineApp>[0];
type Result = Awaited<ReturnType<typeof readNativeChatInlineApp>>;
const ignore = () => {};
const ignoreOpen = async () => {};

export function ChatInlineApp({ scope, messageId, reference }: { scope?: Scope; messageId: string; reference: ChatInlineAppReference }) {
  const actor = useAuthStore(state => state.user?.id);
  const generation = useAuthStore(state => state.sessionGeneration);
  const profile = useProfileStore(state => state.activeProfileId);
  if (!scope || !actor) return null;
  return <AppForScope key={JSON.stringify([actor, generation, profile, scope.conversationId, scope.sessionId, scope.sessionKey, messageId, reference.viewId])}
    scope={scope} messageId={messageId} reference={reference} />;
}

function AppForScope({ scope, messageId, reference }: { scope: Scope; messageId: string; reference: ChatInlineAppReference }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | 'failed' | 'expired' | 'denied'>();
  const { conversationId, sessionId, sessionKey } = scope;
  const { viewId, title } = reference;
  useEffect(() => {
    const request = new AbortController();
    void readNativeChatInlineApp({ conversationId, sessionId, sessionKey }, messageId, viewId, request.signal).then(value => {
      if (!request.signal.aborted) setResult(value);
    }).catch((error: unknown) => {
      if (request.signal.aborted) return;
      setResult(error instanceof ApiError && error.status === 410 ? 'expired' : error instanceof ApiError &&
        [401, 403, 404, 409].includes(error.status ?? 0) ? 'denied' : 'failed');
    });
    return () => request.abort();
  }, [attempt, conversationId, messageId, sessionId, sessionKey, viewId]);
  const retry = () => { setResult(undefined); setAttempt(value => value + 1); };
  return <section className="chat-inline-app" aria-label={title || 'MCP App'}>
    {typeof result === 'object' && result.state === 'reconstructed' ? <>
      <div className="chat-inline-app__status" role="status">Envía un mensaje para volver a interactuar</div>
      <Suspense fallback={<p className="chat-inline-app__status" role="status">Abriendo vista histórica…</p>}>
        <IsolatedApp conversationId={conversationId} view={result.view} onMessage={ignore} onOpenFile={ignoreOpen} onContext={ignore}
          onRevoked={() => setResult('failed')} />
      </Suspense>
    </> : <div className="chat-inline-app__status" role="status">
      {result === undefined ? 'Consultando vista de la App…' : result === 'expired' ? 'Esta vista ya no está disponible. Envía un mensaje para volver a interactuar.'
        : result === 'denied' ? 'La vista ya no está disponible en esta conversación.'
        : result === 'failed' ? 'No se pudo abrir la vista de la App.' : 'La vista interactiva requiere una autorización de esta sesión.'}
      {(result === 'failed' || result === 'expired') && <button type="button" className="btn btn--sm" onClick={retry}>Volver a consultar</button>}
    </div>}
  </section>;
}
