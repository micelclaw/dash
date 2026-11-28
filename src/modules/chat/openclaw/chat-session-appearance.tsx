/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · session-menu actions and the picker shared with Sessions.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import type { SessionPatch } from '@/modules/gateway/lib/personal-sessions';
import { editSession, failedSessionMutation } from '@/modules/gateway/tabs/personal-session-api';
import { SessionAppearanceMenu } from '@/modules/gateway/tabs/SessionAppearanceMenu';
import { observeChatMenuSession, ownsChatSessionAction } from './chat-session-menu-target';
import type { ChatSendScope } from './chat-send-contract';

export type ChatSessionAppearance = { icon: string | null; color: string | null };
export type ChatSessionDisplay = ChatSessionAppearance & { sessionId: string };
type AppearancePatch = Pick<SessionPatch, 'icon' | 'color'>;
const matches = (appearance: ChatSessionAppearance, patch: AppearancePatch) =>
  (patch.icon === undefined || patch.icon === appearance.icon) &&
  (patch.color === undefined || patch.color === appearance.color);

export function useChatSessionAppearanceMenu({ scope, onObserved }: {
  scope: ChatSendScope; onObserved?: (appearance: ChatSessionAppearance) => void;
}) {
  const request = useRef<AbortController | undefined>(undefined);
  const [display, setDisplay] = useState<{ appearance: ChatSessionAppearance; revision: string }>();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<AppearancePatch>();
  const [status, setStatus] = useState<string>();
  useLayoutEffect(() => () => request.current?.abort(), []);

  async function observe(patch?: AppearancePatch) {
    if (request.current || !ownsChatSessionAction(scope) || patch && (!display || pending)) return;
    const owner = new AbortController();
    const current = () => !owner.signal.aborted && ownsChatSessionAction(scope);
    const read = async () => {
      const { row, target } = await observeChatMenuSession(scope, owner.signal);
      const appearance = { icon: row.icon ?? null, color: row.color ?? null };
      if (current()) {
        setDisplay({ appearance, revision: target.lifecycleRevision });
        onObserved?.(appearance);
      }
      return { appearance, target };
    };
    request.current = owner;
    setBusy(true);
    setStatus(undefined);
    try {
      const before = await read();
      if (!current()) return;
      if (pending && !patch) {
        if (matches(before.appearance, pending)) setPending(undefined);
        else setStatus('El cambio de aspecto sigue sin confirmarse.');
      }
      if (!patch || !display || matches(before.appearance, patch)) return;
      if (before.target.lifecycleRevision !== display.revision || !matches(before.appearance, display.appearance)) {
        setStatus('Cambió el aspecto de la conversación. Revisa los valores actuales.');
        return;
      }
      setPending(patch);
      const receipt = await editSession(before.target, patch).catch(failedSessionMutation);
      if (!current()) return;
      const rejected = receipt.status === 'conflict' || receipt.status === 'rejected';
      if (rejected) setPending(undefined);
      const after = await read();
      if (!current()) return;
      if (rejected) setStatus('Gateway rechazó el cambio. Se muestra el aspecto actual.');
      else if (matches(after.appearance, patch)) setPending(undefined);
      else setStatus('El cambio de aspecto sigue sin confirmarse.');
    } catch {
      if (current()) setStatus('No se pudo comprobar el aspecto en Gateway.');
    } finally {
      request.current = undefined;
      if (current()) setBusy(false);
    }
  }
  return <SessionAppearanceMenu icon={display?.appearance.icon ?? undefined} color={display?.appearance.color ?? undefined}
    busy={busy || !display || Boolean(pending)} onOpen={() => void observe()} onChange={patch => void observe(patch)}
    feedback={<>
      {status && <p role="status" className="px-1 text-xs">{status}</p>}
      {!busy && (pending || !display) && <DropdownMenuItem onSelect={event => {
        event.preventDefault(); void observe();
      }}>Comprobar aspecto</DropdownMenuItem>}
    </>} />;
}
