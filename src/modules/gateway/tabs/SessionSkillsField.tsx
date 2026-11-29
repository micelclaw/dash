import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import { useAuthStore } from '@/stores/auth.store';
import type { ObservedSession, SessionTarget } from '../lib/personal-sessions';
import { readSessionSkillCatalog, type SessionSkillCatalog, type SessionSkillPolicy } from './personal-session-api';

export type EditSkillPolicy = (target: ObservedSession, skill: SessionSkillPolicy, blocked: boolean, label: string) => void;

type Props = {
  target: SessionTarget; disabled: boolean; writeDisabled?: boolean;
  onChange: (target: ObservedSession, skill: SessionSkillPolicy, blocked: boolean) => void;
};

export function SessionSkillsField(props: Props) {
  const { key, agentId, sessionId } = props.target;
  const generation = useAuthStore(state => state.sessionGeneration);
  return <ScopedSkillsField key={JSON.stringify([generation, key, agentId, sessionId])} {...props} />;
}

function ScopedSkillsField({ target, disabled, writeDisabled = false, onChange }: Props) {
  const { t } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; catalog?: SessionSkillCatalog }>();
  const [selected, setSelected] = useState('');
  const { key, agentId, sessionId } = target;
  useEffect(() => {
    if (!attempt) return;
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      void readSessionSkillCatalog({ key, agentId, sessionId }, controller.signal).then(catalog => {
        if (!controller.signal.aborted) setResult({ attempt, catalog });
      }, () => {
        if (!controller.signal.aborted) setResult({ attempt });
      });
    });
    return () => controller.abort();
  }, [attempt, key, agentId, sessionId]);
  const current = result?.attempt === attempt ? result : undefined;
  const catalog = current?.catalog;
  const skill = catalog?.skills.find(item => item.key === selected);
  return <section className="mt-3 flex flex-wrap items-center gap-2" aria-label={t('gateway.sessionEdit.skills')}>
    <span>{t('gateway.sessionEdit.skills')}</span>
    {catalog ? <>
      {catalog.skills.length ? <select aria-label={t('gateway.sessionEdit.skills')}
        className="h-8 max-w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-sm"
        value={selected} onChange={event => setSelected(event.currentTarget.value)} disabled={disabled}>
        <option value="">{t('gateway.sessionEdit.skillChoose')}</option>
        {catalog.skills.map(row => <option key={row.key} value={row.key}>{row.name}</option>)}
      </select> : <span className="text-xs text-muted-foreground">{t('gateway.sessionEdit.skillsEmpty')}</span>}
      {skill && <span className="text-xs text-muted-foreground">{t(skill.override === false
        ? 'gateway.sessionEdit.skillBlocked' : skill.available
          ? 'gateway.sessionEdit.skillAvailable' : 'gateway.sessionEdit.skillUnavailable')}</span>}
      {skill?.available && skill.override !== false &&
        <Button type="button" size="sm" variant="outline" disabled={disabled || writeDisabled}
          onClick={() => onChange(catalog.target, skill, true)}>{t('gateway.sessionEdit.skillBlock')}</Button>}
      {skill && skill.override !== null &&
        <Button type="button" size="sm" variant="outline" disabled={disabled || writeDisabled}
          onClick={() => onChange(catalog.target, skill, false)}>{t('gateway.sessionEdit.inherit')}</Button>}
    </> : attempt > 0 && !current ? <span role="status">{t('gateway.sessions.loading')}</span> : <>
      {current && <span role="alert">{t('gateway.sessionEdit.skillsReadFailed')}</span>}
      <Button type="button" size="sm" variant="outline" disabled={disabled}
        onClick={() => setAttempt(previous => previous + 1)}>{t('gateway.sessionEdit.skillsRead')}</Button>
    </>}
  </section>;
}
