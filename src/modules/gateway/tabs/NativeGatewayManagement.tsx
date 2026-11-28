import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { NativeOpenclawHost } from '@/components/openclaw/NativeOpenclawHost';
import { useAuthStore } from '@/stores/auth.store';
import { ApiError } from '@/services/api';
import { useI18n } from '@/i18n';
import { NATIVE_HOST_ADAPTER_DIGEST, type NativeHostNavigation, type NativeHostTarget } from '@/services/openclaw-host-bridge';
import type { NativeAutomationSelection } from '@/services/native-shell-contract';
import { gatewaySessionDestinationHref, nativeGatewayHref, type NativeSessionDestination } from './native-gateway-navigation';
import { sessionsListHref, sessionsReturnFor } from '../lib/personal-sessions';
import { readSession, runNativeSessionAction, SessionPopupBlockedError } from './native-session-actions';
import { useNativeSessionInvalidation } from './useNativeSessionInvalidation';

export function NativeSessionPreview({ sessionKey, sessionId }: { sessionKey: string; sessionId: string }) {
  const { t } = useI18n();
  const identity = useAuthStore(state => state.user && state.logoutState === 'idle'
    ? `${state.user.id}:${state.sessionGeneration}` : null);
  const [retry, setRetry] = useState(0);
  const pending = useRef<AbortController | undefined>(undefined);
  const scope = JSON.stringify([identity, sessionKey, sessionId, retry]);
  const [result, setResult] = useState<{ scope: string; target?: NativeSessionDestination; unavailable?: boolean }>();
  const invalidate = useCallback(() => {
    pending.current?.abort();
    setResult(undefined);
    setRetry(value => value + 1);
  }, []);
  const suspended = useNativeSessionInvalidation(invalidate);
  useEffect(() => {
    if (!identity || suspended) return;
    const controller = new AbortController();
    pending.current = controller;
    const timer = window.setTimeout(() => {
      readSession(sessionKey, sessionId, controller.signal).then(
        target => { if (!controller.signal.aborted) setResult({ scope, target }); },
        error => {
          if (!controller.signal.aborted) {
            const unavailable = !(error instanceof ApiError && (error.status === 403 || error.status === 404));
            setResult({ scope, unavailable });
          }
        },
      );
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      if (pending.current === controller) pending.current = undefined;
    };
  }, [identity, scope, sessionKey, sessionId, suspended]);
  const current = result?.scope === scope && identity && !suspended ? result : null;
  const { state } = useLocation();
  const returnState = identity ? sessionsReturnFor(state, identity) : undefined;
  const access = !current ? 'checking' : current.target ? 'allowed' : current.unavailable ? 'unavailable' : 'denied';
  return <section data-session-preview={access} className="mx-auto max-w-xl space-y-4 p-6">
    <Link to={sessionsListHref} state={{ sessionsReturn: returnState }} className="text-primary underline">{t('gateway.sessions.back')}</Link>
    <h1 className="text-xl font-semibold">{t('gateway.sessions.previewTitle')}</h1>
    {!current ? <p role="status">{t('gateway.sessions.checkingAccess')}</p> : current.target ? <>
      <p>{t('gateway.sessions.agent')} <strong>{current.target.agent_id}</strong></p>
      <Link to={gatewaySessionDestinationHref(current.target)} state={{ sessionsReturn: returnState }} className="text-primary underline">{t('gateway.sessions.openSession')}</Link>
    </> : <>
      <p role="status">{t(current.unavailable ? 'gateway.sessions.previewFailed' : 'gateway.sessions.previewDenied')}</p>
      {current.unavailable && <Button variant="outline" onClick={invalidate}>
        {t('gateway.common.refresh')}
      </Button>}
    </>}
  </section>;
}

export function NativeGatewayManagement({ surface, visible, selectedSession, selectedAutomation, onGatewayNavigate }: {
  visible: boolean;
  onGatewayNavigate: (href: string) => void;
} & ({
  surface: 'chat';
  selectedSession: { key: string; id: string };
  selectedAutomation?: never;
} | {
  surface: 'automations';
  selectedSession?: never;
  selectedAutomation?: NativeAutomationSelection;
})) {
  const navigate = useNavigate();
  const navigation = useRef<AbortController | null>(null);
  useEffect(() => () => navigation.current?.abort(), [visible]);
  const selectedKey = selectedSession?.key;
  const selectedId = selectedSession?.id;
  const jobId = selectedAutomation?.jobId;
  const runId = selectedAutomation?.runId;
  const resolveTarget = useCallback(async (signal: AbortSignal): Promise<NativeHostTarget> => {
    if (surface === 'automations') return jobId ? { surface: 'automations', jobId, ...(runId && { runId }) } : { surface: 'automations' };
    if (!selectedKey || !selectedId) throw new Error('SESSION_TARGET_CHANGED');
    const target = await readSession(selectedKey, selectedId, signal);
    return { surface: 'chat', sessionKey: target.session_key, sessionId: target.session_id };
  }, [surface, selectedKey, selectedId, jobId, runId]);

  async function follow(intent: NativeHostNavigation) {
    const auth = useAuthStore.getState();
    if (!visible || !auth.user || auth.logoutState !== 'idle') return;
    navigation.current?.abort();

    if (intent.kind === 'gateway' || intent.kind === 'models' || intent.kind === 'automations') {
      const personalTab = intent.kind === 'automations' || intent.kind === 'gateway' && ['sessions', 'cron'].includes(intent.tab);
      if (!personalTab && auth.user.role !== 'admin' && auth.user.role !== 'owner') {
        toast.error('Tu cuenta no tiene acceso a esta pestaña de Gateway.');
        return;
      }
      onGatewayNavigate(nativeGatewayHref(intent));
      return;
    }
    if (intent.kind !== 'session' || !intent.sessionId) {
      toast.error('Esta acción todavía no tiene un destino disponible en Micelclaw.');
      return;
    }

    const controller = new AbortController();
    navigation.current = controller;
    const current = () => {
      const next = useAuthStore.getState();
      return !controller.signal.aborted && next.user?.id === auth.user?.id
        && next.sessionGeneration === auth.sessionGeneration && next.logoutState === 'idle';
    };
    try {
      const result = await runNativeSessionAction(intent.sessionKey, intent.sessionId, intent.action, {
        signal: controller.signal, isCurrent: current,
        onNavigate: href => href.startsWith('/gateway?') ? onGatewayNavigate(href) : navigate(href),
      });
      if (result === 'copied') toast.success(intent.action === 'copy-preview' ? 'Enlace de vista previa copiado.' : 'Enlace de sesión copiado.');
    } catch (error) {
      if (!current()) return;
      if (error instanceof SessionPopupBlockedError) toast.error('El navegador bloqueó la apertura de la conversación.');
      else toast.error(intent.action === 'copy' || intent.action === 'copy-preview'
        ? 'No se pudo copiar el enlace de la conversación.'
        : 'No se pudo abrir la sesión con tu cuenta.');
    }
  }

  return <NativeOpenclawHost
    artifactDigest={NATIVE_HOST_ADAPTER_DIGEST}
    title={surface === 'chat' ? 'Sesión nativa de Gateway' : 'Automatizaciones nativas de Gateway'}
    accessDeniedMessage={jobId ? 'El trabajo o la ejecución solicitada no está disponible para tu cuenta.' : undefined}
    resolveTarget={resolveTarget}
    onNavigate={(intent) => { void follow(intent); }}
    visible={visible}
  />;
}
