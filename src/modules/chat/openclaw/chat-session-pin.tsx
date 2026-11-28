/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · session-menu-view.tsx (toggle-pin), using the personal rail preference.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { Pin, PinOff } from 'lucide-react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { readSessionPin, setSessionPin } from '@/modules/gateway/tabs/personal-session-api';
import { ownsChatSessionAction } from './chat-session-menu-target';
import type { ChatSendScope } from './chat-send-contract';

export function useChatSessionPin(scope: ChatSendScope, onObserved?: () => void, pinnedInRail?: boolean) {
  const [observed, setPinned] = useState<boolean>();
  const pinned = observed ?? pinnedInRail;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const request = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => () => request.current?.abort(), []);

  async function observeOrSet(desired?: boolean) {
    if (request.current || !ownsChatSessionAction(scope) || (desired !== undefined && pinned === undefined)) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && ownsChatSessionAction(scope);
    const target = { key: scope.sessionKey, sessionId: scope.sessionId, agentId: scope.sessionKey.split(':')[1] };
    const read = async () => (await readSessionPin(target, controller.signal)).pinned;
    request.current = controller;
    setBusy(true);
    setNotice(undefined);
    try {
      const before = await read();
      if (!current()) return;
      setPinned(before);
      if (desired === undefined) {
        if (notice) onObserved?.();
        return;
      }
      if (before !== pinned) {
        onObserved?.();
        setNotice('La fijación cambió. Revisa el estado actual.');
        return;
      }
      const receipt = await setSessionPin(target, desired).catch(() => null);
      if (!current()) return;
      const after = await read();
      if (!current()) return;
      setPinned(after);
      onObserved?.();
      if (after !== desired) setNotice('La fijación solicitada sigue sin confirmarse.');
      else if (receipt?.status !== 'confirmed') setNotice('Se muestra la fijación observada en Gateway.');
    } catch {
      if (!current()) return;
      setPinned(undefined);
      setNotice('No se pudo comprobar la fijación de esta conversación.');
    } finally {
      request.current = undefined;
      if (current()) setBusy(false);
    }
  }

  return {
    read: () => { if (pinned === undefined) void observeOrSet(); },
    item: <>
      {notice && <p role="status" className="max-w-56 px-2 py-1 text-xs">{notice}</p>}
      {pinned === undefined && !busy ? <DropdownMenuItem onSelect={event => {
        event.preventDefault(); void observeOrSet();
      }}>Comprobar fijación</DropdownMenuItem> : <DropdownMenuItem disabled={busy} onSelect={event => {
        event.preventDefault(); void observeOrSet(!pinned);
      }}>
        {pinned ? <PinOff size={15} aria-hidden="true" /> : <Pin size={15} aria-hidden="true" />}
        {busy ? 'Comprobando fijación…' : pinned ? 'Quitar de fijadas' : 'Fijar conversación'}
      </DropdownMenuItem>}
    </>,
  };
}
