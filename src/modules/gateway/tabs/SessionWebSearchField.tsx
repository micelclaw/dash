import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import { useAuthStore } from '@/stores/auth.store';
import type { SessionTarget } from '../lib/personal-sessions';
import { readSessionWebSearchPolicy, type SessionWebSearchPolicy } from './personal-session-api';

type Props = {
  target: SessionTarget; disabled: boolean; writeDisabled?: boolean;
  renderMenuItem?: (state: { policy?: SessionWebSearchPolicy; loading: boolean; retry: () => void }) => ReactNode;
  onChange: (policy: SessionWebSearchPolicy, blocked: boolean) => void;
};

export function SessionWebSearchField(props: Props) {
  const { key, agentId, sessionId } = props.target;
  const generation = useAuthStore(state => state.sessionGeneration);
  return <ScopedWebSearchField key={JSON.stringify([generation, key, agentId, sessionId])} {...props} />;
}

function ScopedWebSearchField({ target, disabled, writeDisabled = false, renderMenuItem, onChange }: Props) {
  const { t } = useI18n();
  const [attempt, setAttempt] = useState(renderMenuItem ? 1 : 0);
  const [result, setResult] = useState<{ attempt: number; policy?: SessionWebSearchPolicy }>();
  const { key, agentId, sessionId } = target;
  useEffect(() => {
    if (!attempt) return;
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      void readSessionWebSearchPolicy({ key, agentId, sessionId }, controller.signal).then(policy => {
        if (!controller.signal.aborted) setResult({ attempt, policy });
      }, () => {
        if (!controller.signal.aborted) setResult({ attempt });
      });
    });
    return () => controller.abort();
  }, [attempt, key, agentId, sessionId]);
  const current = result?.attempt === attempt ? result : undefined;
  const policy = current?.policy;
  const retry = () => setAttempt(previous => previous + 1);
  if (renderMenuItem) return renderMenuItem({ policy, loading: !current, retry });
  const unapplied = policy?.webSearchOverride === false && policy.webSearchAvailable;
  return <section className="mt-3 flex flex-wrap items-center gap-2" aria-label={t('gateway.sessionEdit.webSearch')}>
    <span>{t('gateway.sessionEdit.webSearch')}</span>
    {policy ? <>
      <span role={unapplied ? 'alert' : undefined} className="text-xs text-muted-foreground">{t(unapplied
        ? 'gateway.sessionEdit.webSearchUnapplied' : policy.webSearchOverride === false
        ? 'gateway.sessionEdit.webSearchBlocked' : policy.webSearchAvailable
          ? 'gateway.sessionEdit.webSearchAvailable' : 'gateway.sessionEdit.webSearchUnavailable')}</span>
      {policy.webSearchAvailable && policy.webSearchOverride !== false &&
        <Button type="button" size="sm" variant="outline" disabled={disabled || writeDisabled}
          onClick={() => onChange(policy, true)}>{t('gateway.sessionEdit.webSearchBlock')}</Button>}
      {policy.webSearchOverride !== null &&
        <Button type="button" size="sm" variant="outline" disabled={disabled || writeDisabled}
          onClick={() => onChange(policy, false)}>{t('gateway.sessionEdit.inherit')}</Button>}
    </> : attempt > 0 && !current ? <span role="status">{t('gateway.sessions.loading')}</span> : <>
      {current && <span role="alert">{t('gateway.sessionEdit.webSearchReadFailed')}</span>}
      <Button type="button" size="sm" variant="outline" disabled={disabled}
        onClick={retry}>{t('gateway.sessionEdit.webSearchRead')}</Button>
    </>}
  </section>;
}
