/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-pane-session.ts and session-menu-view.tsx, read marker custody.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Circle, CircleCheck } from 'lucide-react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { editSession, failedSessionMutation } from '@/modules/gateway/tabs/personal-session-api';
import type { NativeChatReadMarker, NativeSessionAttention } from '@/services/openclaw-react-chat.service';
import { observeChatMenuSession, ownsChatSessionAction } from './chat-session-menu-target';
import type { ChatSendScope } from './chat-send-contract';

type Activation = { firstMark: number | null; attempted: boolean };

export function useChatSessionUnread(scope: ChatSendScope | undefined, marker: NativeChatReadMarker | undefined,
  canWrite: boolean, active: boolean, ready: boolean, observe: (next: NativeChatReadMarker, attention?: NativeSessionAttention | null) => void) {
  const identity = scope && JSON.stringify([scope.principal, scope.sessionKey, scope.sessionId]);
  const [state, setState] = useState<{ identity: string; busy?: boolean; check?: boolean; notice?: string }>();
  const view = state?.identity === identity ? state : undefined;
  const request = useRef<AbortController | undefined>(undefined);
  const activation = useRef<Activation | undefined>(undefined);
  useLayoutEffect(() => () => { request.current?.abort(); request.current = undefined; }, [identity, canWrite]);
  useLayoutEffect(() => () => { activation.current = undefined; }, [active, identity]);

  async function change(next?: boolean, admitted?: Activation) {
    if (!scope || !identity || !canWrite || request.current || !ownsChatSessionAction(scope)) return;
    const task = new AbortController();
    request.current = task;
    const current = () => request.current === task && !task.signal.aborted && ownsChatSessionAction(scope);
    const read = async () => {
      const { row, target } = await observeChatMenuSession(scope, task.signal);
      if (row.unread === undefined) throw new Error('CHAT_READ_MARKER_UNAVAILABLE');
      return { target, attention: row.attention, value: { unread: row.unread, markedAt: row.markedUnreadAt ?? null, revision: target.lifecycleRevision } };
    };
    if (!admitted) setState({ identity, busy: true });
    let dispatched = false;
    try {
      const before = await read();
      if (!current() || (admitted && (activation.current !== admitted || document.visibilityState !== 'visible'))) return;
      observe(before.value, before.attention);
      if (next === undefined || before.value.unread === next && (next || before.value.markedAt === null)) {
        if (!admitted) setState({ identity });
        return;
      }
      if ((admitted ? admitted.firstMark !== before.value.markedAt : marker?.markedAt !== before.value.markedAt)) {
        if (!admitted) setState({ identity, notice: 'La marca cambió. Revisa el estado actual.' });
        return;
      }
      dispatched = true;
      const outcome = await editSession(before.target, next ? { unread: true } :
        { unread: false, expectedMarkedUnreadAt: before.value.markedAt }).catch(failedSessionMutation);
      if (!current()) return;
      const after = await read();
      if (!current()) return;
      observe(after.value, after.attention);
      if (!admitted) {
        const confirmed = after.value.unread === next && (next || after.value.markedAt === null);
        const notice = outcome.status === 'conflict' || outcome.status === 'rejected' || !confirmed
          ? 'Gateway todavía no confirma el cambio. Puedes comprobar el estado.' : undefined;
        setState({ identity, check: Boolean(notice), notice });
      }
    } catch {
      if (current() && !admitted) setState({ identity, check: true,
        notice: dispatched ? 'No se pudo confirmar el cambio. Comprueba el estado antes de repetirlo.' : 'No se pudo comprobar la marca de lectura.' });
    } finally {
      if (request.current === task) request.current = undefined;
    }
  }

  useEffect(() => {
    if (!active || !ready || !canWrite || !marker || !identity) return;
    activation.current ??= { firstMark: marker.markedAt, attempted: false };
    const reading = activation.current;
    if (!marker.unread && marker.markedAt === null) {
      reading.firstMark = null;
      reading.attempted = false;
    }
    const acknowledge = () => {
      if (!marker.unread || reading.attempted || reading.firstMark !== marker.markedAt || request.current ||
        document.visibilityState !== 'visible') return;
      reading.attempted = true;
      void change(false, reading);
    };
    acknowledge();
    document.addEventListener('visibilitychange', acknowledge);
    return () => document.removeEventListener('visibilitychange', acknowledge);
  }, [active, canWrite, identity, marker, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!canWrite || !marker) return null;
  return <>
    {view?.notice && <p role="status" className="max-w-56 px-2 text-xs">{view.notice}</p>}
    <DropdownMenuItem disabled={view?.busy} onSelect={event => {
      event.preventDefault();
      void change(view?.check ? undefined : !marker.unread);
    }}>
      {marker.unread ? <CircleCheck size={15} aria-hidden="true" /> : <Circle size={15} aria-hidden="true" />}
      {view?.busy ? 'Comprobando lectura…' : view?.check ? 'Comprobar lectura' : marker.unread ? 'Marcar como leído' : 'Marcar como no leído'}
    </DropdownMenuItem>
  </>;
}
