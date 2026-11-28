import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { prepareOpenclawControlUi } from '@/services/openclaw-control-ui.service';
import { NativeControlUiBridge, type NativeChannelWrite, type NativeHostNavigation, type NativeHostState, type NativeHostTarget } from '@/services/openclaw-host-bridge';
import { Button } from '@/components/ui/button';
import type { NativeChatPresentation } from '@/services/native-chat-presentation';
import { useNativeShellAppearance } from '@/hooks/use-native-shell-appearance';

type Props = {
  /** Compatibility marker of the adapter for the pinned release. */
  artifactDigest: string;
  title?: string;
  resolveTarget: (signal: AbortSignal) => Promise<NativeHostTarget>;
  onNavigate?: (navigation: NativeHostNavigation) => void;
  onChannelDraft?: (draft: NativeChannelWrite, signal: AbortSignal) => Promise<unknown>;
  chatPresentation?: NativeChatPresentation;
  readyContent?: React.ReactNode;
  accessDeniedMessage?: string;
  visible?: boolean;
  docked?: boolean;
  onChatDockReady?: (available: boolean) => void;
};
type State = NativeHostState | 'bootstrapping' | 'missing-conversation' | 'missing-native-session';
const ATTEMPT_TIMEOUT_MS = 35_000;
const labels: Record<State, string> = {
  bootstrapping: 'Preparando tu sesión personal…', connecting: 'Conectando con la conversación…',
  'missing-conversation': 'La conversación no está disponible.',
  'missing-native-session': 'Esta conversación todavía no tiene una sesión nativa disponible.',
  ready: '', unauthorized: 'El acceso a esta sesión ha caducado o ha sido retirado.',
  'retryable-unavailable': 'No se pudo conectar con la interfaz nativa. Puedes volver a intentarlo.',
  'version-mismatch': 'La interfaz y el servicio necesitan la misma actualización.', disposed: 'La sesión se ha cerrado.',
};

/** One trusted native document. Untrusted MCP/Canvas resources retain their own isolation. */
export function NativeOpenclawHost(props: Props) {
  const { artifactDigest } = props;
  const owner = useAuthStore((store) => store.user?.id);
  const generation = useAuthStore((store) => store.sessionGeneration);
  const logoutState = useAuthStore((store) => store.logoutState);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  // Replacing the owner retires the entire document synchronously, before effects.
  if (!owner || logoutState !== 'idle') return null;
  return <NativeHostDocument {...props} key={`${owner}:${generation}:${artifactDigest}:${attempt}`} owner={owner}
    generation={generation} onRetry={retry} />;
}

function NativeHostDocument({ owner, generation, artifactDigest, title, resolveTarget, onNavigate, onChannelDraft, chatPresentation, readyContent, accessDeniedMessage, visible = true, docked = false, onChatDockReady, onRetry }: Props & { owner: string; generation: number; onRetry: () => void }) {
  const [state, setState] = useState<State>('bootstrapping');
  const [document, setDocument] = useState<{ url: string; origin: string; target: NativeHostTarget } | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const bridge = useRef<NativeControlUiBridge | null>(null);
  const appearance = useNativeShellAppearance();
  const hostPresentation = useRef({ appearance, visible, docked });
  useEffect(() => {
    hostPresentation.current = { appearance, visible, docked };
    bridge.current?.setHostPresentation(appearance, visible, docked);
  }, [appearance, visible, docked]);
  const preparation = useRef<AbortController | null>(null);
  const documentRetired = useRef(false);
  const attemptDeadline = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearAttemptDeadline = useCallback(() => {
    if (attemptDeadline.current !== null) clearTimeout(attemptDeadline.current);
    attemptDeadline.current = null;
  }, []);
  const disconnectBridge = useCallback(() => {
    bridge.current?.dispose();
    bridge.current = null;
  }, []);
  const retire = useCallback(() => {
    documentRetired.current = true;
    preparation.current?.abort();
    preparation.current = null;
    clearAttemptDeadline();
    disconnectBridge();
  }, [clearAttemptDeadline, disconnectBridge]);
  const navigate = useRef(onNavigate);
  useEffect(() => { navigate.current = onNavigate; }, [onNavigate]);
  const dockReady = useRef(onChatDockReady);
  useEffect(() => { dockReady.current = onChatDockReady; }, [onChatDockReady]);
  const presentation = useRef(chatPresentation);
  useEffect(() => {
    presentation.current = chatPresentation;
    bridge.current?.setChatPresentation(chatPresentation);
  }, [chatPresentation]);
  const isCurrent = useCallback(() => {
    const auth = useAuthStore.getState();
    return auth.user?.id === owner && auth.sessionGeneration === generation && auth.logoutState === 'idle';
  }, [owner, generation]);
  const armAttemptDeadline = useCallback(() => {
    // Bootstrap, document navigation and the handshake share this deadline.
    // A document can reload before admission and must not extend the attempt.
    if (attemptDeadline.current !== null) return;
    attemptDeadline.current = setTimeout(() => {
      if (!isCurrent() || documentRetired.current) return;
      retire();
      setDocument(null);
      setState('retryable-unavailable');
    }, ATTEMPT_TIMEOUT_MS);
  }, [isCurrent, retire]);

  useEffect(() => {
    documentRetired.current = false;
    const abort = new AbortController();
    preparation.current = abort;
    armAttemptDeadline();
    const unsubscribe = useAuthStore.subscribe(() => {
      if (!isCurrent()) { retire(); setDocument(null); }
    });
    void prepareOpenclawControlUi({ signal: abort.signal, isClosed: () => !isCurrent() }).then(async ({ origin, homeUrl }) => {
      // The personal bootstrap provisions the Gateway profile on its first use.
      // Check the conversation with that identity before navigating the iframe.
      if (abort.signal.aborted || !isCurrent()) return;
      const target = await resolveTarget(abort.signal);
      if (abort.signal.aborted || !isCurrent()) return;
      const url = new URL(homeUrl);
      url.searchParams.set('micelclawEmbed', '1');
      const theme = window.document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
      url.searchParams.set('micelclawTheme', theme);
      setDocument({ url: url.href, origin, target }); setState('connecting');
    }).catch((error: unknown) => {
      if (abort.signal.aborted || !isCurrent()) return;
      retire();
      const status = (error as { status?: number })?.status;
      if (status === 401 || status === 403) setState('unauthorized');
      else if (status === 404) setState('missing-conversation');
      else if (status === 409) setState('missing-native-session');
      else setState('retryable-unavailable');
    });
    return () => { unsubscribe(); retire(); };
  }, [isCurrent, armAttemptDeadline, retire, resolveTarget]);

  const connect = useCallback(() => {
    const nativeWindow = frame.current?.contentWindow;
    if (!document || !nativeWindow || !isCurrent() || documentRetired.current) return;
    disconnectBridge();
    armAttemptDeadline();
    try {
      const connection = new NativeControlUiBridge({
        origin: document.origin, frame: nativeWindow, instanceId: crypto.randomUUID(), generation,
        artifactDigest, principal: `micelclaw:user:${owner}`, target: document.target,
        isCurrent: () => !documentRetired.current && isCurrent(), onState: (next) => {
          if (next === 'disposed') return;
          if (next === 'ready') clearAttemptDeadline();
          if (next === 'unauthorized' || next === 'version-mismatch' || next === 'retryable-unavailable') {
            retire();
            setDocument(null);
          }
          setState(next);
        }, onNavigate: (intent) => navigate.current?.(intent), onReconnect: onRetry, onChannelDraft,
        onChatDockReady: (available) => dockReady.current?.(available),
        subscribe: (listener) => { window.addEventListener('message', listener); return () => window.removeEventListener('message', listener); },
      });
      if (documentRetired.current) connection.dispose();
      else {
        bridge.current = connection;
        connection.setChatPresentation(presentation.current);
        const { appearance, visible, docked } = hostPresentation.current;
        connection.setHostPresentation(appearance, visible, docked);
      }
    } catch {
      retire();
      setDocument(null);
      setState('version-mismatch');
    }
  }, [document, isCurrent, artifactDigest, generation, owner, armAttemptDeadline, clearAttemptDeadline,
    disconnectBridge, retire, onRetry, onChannelDraft]);

  const failure = state !== 'bootstrapping' && state !== 'connecting' && state !== 'ready';
  return <section aria-label={title ?? 'Conversación nativa'} aria-busy={state === 'bootstrapping' || state === 'connecting'} className="relative flex h-full min-h-0 flex-col">
    {state === 'ready' && readyContent}
    {state !== 'ready' && <div role={failure ? 'alert' : 'status'} className="flex flex-col items-center gap-3 p-6 text-sm text-muted-foreground">
      <p>{title && state === 'connecting' ? 'Conectando con Gateway…'
        : state === 'unauthorized' && accessDeniedMessage ? accessDeniedMessage
        : title && (state === 'missing-conversation' || state === 'missing-native-session') ? labels['retryable-unavailable'] : labels[state]}</p>
      {failure && <Button variant="outline" onClick={onRetry}>Volver a conectar</Button>}
    </div>}
    {document && !failure && <iframe ref={frame} src={document.url} onLoad={connect} title={title ?? 'Chat y paneles de OpenClaw'}
      className={`min-h-0 w-full flex-1 border-0 ${state === 'ready' ? '' : 'invisible'}`}
      referrerPolicy="no-referrer"
      allow={document.target.surface === 'chat'
        ? `microphone ${document.origin}; camera ${document.origin}; clipboard-read ${document.origin}; clipboard-write ${document.origin}`
        : `clipboard-write ${document.origin}`} />}
  </section>;
}
