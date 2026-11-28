import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import { sessionsListHref, sessionsReturnFor } from '../lib/personal-sessions';
import { readSession } from './native-session-actions';
import { readSessionHistory } from './personal-session-api';
import { SessionDetailsPanel } from './SessionDetailsPanel';
import { useNativeSessionInvalidation } from './useNativeSessionInvalidation';
import type { NativeSessionDestination } from './native-gateway-navigation';
import { ApiError } from '@/services/api';

export function NativeSessionDetails({ sessionKey, sessionId, identity, jobId, runId }: {
  sessionKey: string; sessionId: string; identity: string; jobId?: string; runId?: string;
}) {
  const { t } = useI18n();
  const { state } = useLocation();
  const [revision, refresh] = useState(0);
  const pending = useRef<AbortController | undefined>(undefined);
  const [result, setResult] = useState<{
    target?: NativeSessionDestination;
    history?: Awaited<ReturnType<typeof readSessionHistory>>;
    denied?: boolean;
  }>();
  const invalidate = useCallback(() => {
    pending.current?.abort();
    setResult(undefined);
    refresh(value => value + 1);
  }, []);
  const suspended = useNativeSessionInvalidation(invalidate);
  useEffect(() => {
    if (suspended) return;
    const controller = new AbortController();
    pending.current = controller;
    const read = async () => {
      if (jobId && runId) {
        const history = await readSessionHistory({ key: sessionKey, sessionId, cron: { jobId, runId } }, controller.signal);
        if (!controller.signal.aborted) setResult({ history });
        return;
      }
      const target = await readSession(sessionKey, sessionId, controller.signal);
      if (controller.signal.aborted) return;
      if (target.conversation_id) { setResult({ target }); return; }
      const history = await readSessionHistory({ key: sessionKey, sessionId, agentId: target.agent_id }, controller.signal);
      if (!controller.signal.aborted) setResult({ target, history });
    };
    void read().catch(error => {
      if (!controller.signal.aborted) setResult({ denied: error instanceof ApiError && [400, 403, 404].includes(error.status ?? 0) });
    });
    return () => {
      controller.abort();
      if (pending.current === controller) pending.current = undefined;
    };
  }, [sessionKey, sessionId, revision, suspended, jobId, runId]);
  return <section data-scope="react-native-session" className="mx-auto max-w-4xl space-y-4 p-4">
    <Link to={sessionsListHref} state={{ sessionsReturn: sessionsReturnFor(state, identity) }} className="text-primary underline">
      {t('gateway.sessions.back')}
    </Link>
    <h1 className="text-xl font-semibold">{t('gateway.sessionEdit.details')}</h1>
    {suspended || !result ? <p role="status">{t(suspended ? 'gateway.sessions.checkingAccess' : 'gateway.sessions.loading')}</p> : !result.target && !result.history ? <div>
      <p role="alert">{t(result.denied ? 'gateway.sessions.previewDenied' : 'gateway.sessions.previewFailed')}</p>
      <Button variant="outline" onClick={invalidate}>{t('gateway.common.refresh')}</Button>
    </div> : <>
      {result.target
        ? <SessionDetailsPanel target={{ key: sessionKey, sessionId, agentId: result.target.agent_id }} revision={revision} busy={false} readOnly />
        : <dl className="space-y-1 break-all text-sm">
          <dt>{t('gateway.sessionEdit.key')}</dt><dd>{sessionKey}</dd>
          <dt>{t('gateway.sessionEdit.id')}</dt><dd>{sessionId}</dd>
        </dl>}
      {result.history && <section aria-label={t('gateway.sessions.nativeHistory')} className="space-y-2">
        <h2 className="font-semibold">{t('gateway.sessions.nativeHistory')}</h2>
        {result.history.hasMore && <p className="text-sm text-muted-foreground">{t('gateway.sessions.nativeRecent')}</p>}
        {result.history.messages.length === 0 && <p>{t('gateway.sessions.nativeEmpty')}</p>}
        {result.history.messages.map((message, index) => <article key={index} className="rounded-md border border-[var(--border)] p-3">
          <b>{t(message.role === 'user' ? 'gateway.sessions.nativeUser' : 'gateway.sessions.nativeAssistant')}</b>
          <p className="mt-1 whitespace-pre-wrap break-words">{message.text}</p>
        </article>)}
      </section>}
    </>}
  </section>;
}
