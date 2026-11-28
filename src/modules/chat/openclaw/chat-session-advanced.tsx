/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · session-menu-details-solid.tsx and session-menu-access.ts.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Eye, EyeOff } from 'lucide-react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useI18n } from '@/i18n';
import { isNestedSession, type SessionDetail, type SessionPatch } from '@/modules/gateway/lib/personal-sessions';
import { editSession, failedSessionMutation, setSessionInvolvement } from '@/modules/gateway/tabs/personal-session-api';
import { SessionCommunicationControls } from '@/modules/gateway/tabs/SessionCommunicationMenu';
import type { ChatSendScope } from './chat-send-contract';
import { observeChatMenuSession, ownsChatSessionAction } from './chat-session-menu-target';
import type { ChatSessionPlacement } from './chat-session-organization';

type Change = { sidebarRoot: true; communication?: never } |
  { sidebarRoot?: never; communication: NonNullable<SessionPatch['communication']> } |
  { sidebarRoot?: never; communication?: never; hidden: boolean };

function matches(row: SessionDetail, change: Change) {
  if (change.sidebarRoot) return row.sidebarRoot === true;
  if ('hidden' in change) return row.hiddenFromInvolvingMe === change.hidden;
  return (['send', 'receive'] as const).every(direction => change.communication[direction] === undefined ||
    change.communication[direction] === (row.communication?.[direction] ?? null));
}

export function useChatSessionAdvanced({ scope, editable, onPlacement, onInvolvement }: {
  scope: ChatSendScope; editable: boolean; onPlacement?: (value: ChatSessionPlacement) => void; onInvolvement?: () => void;
}) {
  const { t } = useI18n();
  const request = useRef<AbortController | undefined>(undefined);
  const [row, setRow] = useState<SessionDetail & { involvementAvailable?: boolean }>();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Change>();
  const [status, setStatus] = useState<string>();
  useLayoutEffect(() => () => request.current?.abort(), []);

  async function observe(change?: Change) {
    if (!editable || request.current || !ownsChatSessionAction(scope) || change && (!row || pending)) return;
    const owner = new AbortController();
    const current = () => !owner.signal.aborted && ownsChatSessionAction(scope);
    const load = async () => {
      const result = await observeChatMenuSession(scope, owner.signal);
      if (current()) setRow(result.row);
      return result;
    };
    request.current = owner;
    setBusy(true);
    setStatus(undefined);
    try {
      const before = await load();
      if (!current()) return;
      if (!change) {
        if (pending?.sidebarRoot && before.row.sidebarRoot) {
          onPlacement?.({ category: before.row.category ?? null, topLevel: true });
        }
        if (pending && matches(before.row, pending)) {
          setPending(undefined);
          if ('hidden' in pending) onInvolvement?.();
        }
        else if (pending) setStatus('El cambio sigue sin confirmarse.');
        return;
      }
      if (!row || matches(before.row, change)) return;
      const source = before.row;
      const canApply = change.sidebarRoot ? isNestedSession(source)
        : 'hidden' in change ? source.involvementAvailable && source.hiddenFromInvolvingMe !== undefined &&
          row.hiddenFromInvolvingMe === source.hiddenFromInvolvingMe
        : source.effectiveCommunication && (source.sharingRole === 'owner' || source.sharingRole === 'admin') &&
          (['send', 'receive'] as const).every(direction => row.communication?.[direction] === source.communication?.[direction] &&
            row.effectiveCommunication?.[direction] === source.effectiveCommunication?.[direction]);
      if (!canApply || row.lifecycleRevision !== before.target.lifecycleRevision) {
        setStatus('La sesión cambió. Revisa los valores actuales.');
        return;
      }
      setPending(change);
      const { key, sessionId, agentId } = before.target;
      const receipt = await ('hidden' in change ? setSessionInvolvement({ key, sessionId, agentId }, change.hidden)
        : editSession(before.target, change)).catch(failedSessionMutation);
      if (!current()) return;
      const rejected = receipt.status === 'conflict' || receipt.status === 'rejected';
      if (rejected) setPending(undefined);
      const after = await load();
      if (!current()) return;
      if (change.sidebarRoot && after.row.sidebarRoot) onPlacement?.({ category: after.row.category ?? null, topLevel: true });
      if (rejected) setStatus('Gateway rechazó el cambio. Se muestra el estado actual.');
      else if (matches(after.row, change)) {
        setPending(undefined);
        if ('hidden' in change) onInvolvement?.();
      }
      else setStatus('El cambio sigue sin confirmarse.');
    } catch {
      if (current()) setStatus('No se pudo comprobar la configuración de la sesión.');
    } finally {
      request.current = undefined;
      if (current()) setBusy(false);
    }
  }

  return {
    read: () => void observe(),
    promote: editable && row && isNestedSession(row) && (
      <DropdownMenuItem disabled={busy || Boolean(pending)} onSelect={event => {
        event.preventDefault(); void observe({ sidebarRoot: true });
      }}><ArrowUpRight size={14} aria-hidden="true" /> {t('gateway.sessions.moveToTopLevel')}</DropdownMenuItem>
    ),
    menu: editable && <>
      {status && <p role="status" className="max-w-56 px-2 py-1 text-xs">{status}</p>}
      {!busy && (pending || !row) && <DropdownMenuItem onSelect={event => {
        event.preventDefault(); void observe();
      }}>Comprobar estado de la sesión</DropdownMenuItem>}
      {row && <SessionCommunicationControls read={row} busy={busy || Boolean(pending)} edit={patch => {
        if (patch.communication) void observe({ communication: patch.communication });
      }} />}
      {row?.involvementAvailable && typeof row.hiddenFromInvolvingMe === 'boolean' &&
        <DropdownMenuItem disabled={busy || Boolean(pending)} onSelect={event => {
          event.preventDefault(); void observe({ hidden: !row.hiddenFromInvolvingMe });
        }}>
          {row.hiddenFromInvolvingMe ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
          {t(row.hiddenFromInvolvingMe ? 'gateway.sessions.involvement.show' : 'gateway.sessions.involvement.hide')}
        </DropdownMenuItem>}
    </>,
  };
}
