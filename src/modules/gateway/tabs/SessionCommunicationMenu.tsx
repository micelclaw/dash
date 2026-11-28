import { useEffect, useState } from 'react';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { useI18n } from '@/i18n';
import type { ObservedSession, SessionDetail, SessionPatch } from '../lib/personal-sessions';
import { readSessionDetail } from './personal-session-api';

const directions = ['send', 'receive'] as const;
const modes = ['always', 'ask', 'never'] as const;

export function SessionCommunicationMenu({ target, busy, revision, edit }: {
  target: ObservedSession; busy: boolean; revision: number; edit: (patch: SessionPatch) => void;
}) {
  const { t } = useI18n();
  const [read, setRead] = useState<SessionDetail | 'failed'>();
  const [retry, setRetry] = useState(0);
  const { key, agentId, sessionId } = target;
  useEffect(() => {
    const controller = new AbortController();
    readSessionDetail({ key, agentId, sessionId }, controller.signal).then(
      detail => { if (!controller.signal.aborted) setRead(detail); },
      () => { if (!controller.signal.aborted) setRead('failed'); },
    );
    return () => controller.abort();
  }, [key, agentId, sessionId, revision, retry]);
  if (read === 'failed') return <DropdownMenuItem onSelect={event => {
    event.preventDefault();
    setRead(undefined);
    setRetry(value => value + 1);
  }}>{t('gateway.common.refresh')}</DropdownMenuItem>;
  return read ? <SessionCommunicationControls read={read} busy={busy} edit={edit} /> : null;
}

type CommunicationPatch = Pick<SessionPatch, 'communication'>;

export function SessionCommunicationControls({ read, busy, edit }: {
  read: SessionDetail; busy: boolean; edit: (patch: CommunicationPatch) => void;
}) {
  const { t } = useI18n();
  const capability = read.effectiveCommunication;
  if (!capability || (read.sharingRole !== 'owner' && read.sharingRole !== 'admin')) return null;
  return <>
    <DropdownMenuSeparator />
    <div className="space-y-2 px-2 py-1 text-xs" aria-label={t('gateway.sessions.communication.title')}>
      <div className="font-medium">{t('gateway.sessions.communication.title')}</div>
      {directions.map(direction => <div key={direction} className="flex items-center justify-between gap-2">
        <span>
          {t(`gateway.sessions.communication.${direction}`)}
          {!read.communication?.[direction] && <small className="block text-muted-foreground">{t('gateway.sessionEdit.inherit')}</small>}
        </span>
        <div role="group" aria-label={t(`gateway.sessions.communication.${direction}`)} className="flex gap-1">
          {modes.map(mode => <DropdownMenuItem asChild key={mode} disabled={busy}
            role="menuitemradio" aria-checked={capability[direction] === mode}
            className="rounded px-1 py-0.5 text-xs aria-checked:bg-muted focus-visible:ring-1 focus-visible:ring-ring"
            onSelect={event => { event.preventDefault(); edit({ communication: { [direction]: mode } }); }}>
            <button type="button">{t(`gateway.sessions.communication.${mode}`)}</button>
          </DropdownMenuItem>)}
        </div>
      </div>)}
    </div>
    {(read.communication?.send || read.communication?.receive) &&
      <DropdownMenuItem onSelect={event => {
        event.preventDefault();
        edit({ communication: { send: null, receive: null } });
      }} disabled={busy}>{t('gateway.sessions.communication.reset')}</DropdownMenuItem>}
  </>;
}
