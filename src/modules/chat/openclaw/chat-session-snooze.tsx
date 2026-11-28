/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · session-menu-snooze.tsx. Uses the personal session owner in Core.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Clock3 } from 'lucide-react';
import { DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { localSnoozeInputValue, parseCustomSnooze, sessionSnoozePresets } from '@/modules/gateway/lib/personal-sessions';
import { editSession, failedSessionMutation } from '@/modules/gateway/tabs/personal-session-api';
import type { ChatSendScope } from './chat-send-contract';
import { observeChatMenuSession, ownsChatSessionAction } from './chat-session-menu-target';

const labels = { hour: 'En una hora', threeHours: 'En tres horas', evening: 'Esta tarde', tomorrow: 'Mañana', nextWeek: 'La próxima semana' };
const timeLabel = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' });
type Observation = { until: number | null; revision: string };

export function useChatSessionSnooze(scope: ChatSendScope, trigger: RefObject<HTMLButtonElement | null>) {
  const { principal, conversationId, sessionId, sessionKey } = scope;
  const [open, setOpen] = useState(false);
  const [anchorTime, setAnchorTime] = useState(() => new Date());
  const [observed, setObserved] = useState<Observation>();
  const [custom, setCustom] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [mustCheck, setMustCheck] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  const dateField = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => () => { request.current?.abort(); }, []);
  async function readOrChange(until?: number | null) {
    if (request.current || !ownsChatSessionAction(scope) || until !== undefined && (!observed || mustCheck)) return;
    const controller = new AbortController();
    request.current = controller;
    const current = () => request.current === controller && !controller.signal.aborted && ownsChatSessionAction(scope);
    const read = async () => {
      const { row, target } = await observeChatMenuSession(scope, controller.signal);
      return { current: { until: row.snoozedUntil ?? null, revision: target.lifecycleRevision }, target };
    };
    setBusy(true);
    setNotice(undefined);
    try {
      const before = await read();
      if (!current()) return;
      setObserved(before.current);
      if (until === undefined) { setMustCheck(false); return; }
      if (before.current.until !== observed?.until || before.current.revision !== observed?.revision) {
        setNotice('El plazo cambió. Revisa el estado antes de volver a elegirlo.');
        return;
      }
      const outcome = await editSession(before.target, { snoozedUntil: until }).catch(failedSessionMutation);
      if (!current()) return;
      if (outcome.status === 'rejected' || outcome.status === 'conflict') {
        setMustCheck(true);
        setNotice('Gateway rechazó el cambio. Comprueba el estado de la sesión.');
        return;
      }
      const after = await read();
      if (!current()) return;
      setObserved(after.current);
      setMustCheck(outcome.status === 'unknown' && after.current.until !== until);
      if (after.current.until === until) setCustom(undefined);
      else setNotice('El plazo observado es distinto del que elegiste.');
    } catch {
      if (current()) { setMustCheck(true); setNotice('No se pudo comprobar el plazo de esta sesión.'); }
    } finally {
      if (request.current === controller) {
        request.current = undefined;
        if (!controller.signal.aborted && ownsChatSessionAction(scope)) setBusy(false);
      }
    }
  }
  useEffect(() => {
    if (!open) return;
    const task = requestAnimationFrame(() => void readOrChange());
    return () => cancelAnimationFrame(task);
    // Read once at submenu admission, never as a consequence of editing the date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, open, principal, sessionId, sessionKey]);
  const until = observed?.until;
  const postponed = until != null && until > anchorTime.getTime();
  const choose = (value: number | null) => (event: Event) => { event.preventDefault(); void readOrChange(value); };
  return {
    menu: <DropdownMenuSub open={open} onOpenChange={value => { if (value) setAnchorTime(new Date()); setOpen(value); }}>
      <DropdownMenuSubTrigger><Clock3 size={15} aria-hidden="true" /> Posponer</DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label="Posponer conversación">
        {busy && <p role="status" className="px-2 py-1 text-xs">Comprobando la sesión…</p>}
        {notice && <p role="status" className="max-w-56 px-2 py-1 text-xs">{notice}</p>}
        {mustCheck && <DropdownMenuItem disabled={busy} onSelect={event => { event.preventDefault(); void readOrChange(); }}>Comprobar estado</DropdownMenuItem>}
        {observed && (postponed ? <DropdownMenuItem disabled={busy || mustCheck} onSelect={choose(null)}>
          Reactivar · {timeLabel.format(until)}
        </DropdownMenuItem> : <>
          {sessionSnoozePresets(anchorTime).map(option => <DropdownMenuItem key={option.id} disabled={busy || mustCheck} onSelect={choose(option.time)}>
            {labels[option.id]} · {timeLabel.format(option.time)}
          </DropdownMenuItem>)}
          <DropdownMenuItem disabled={busy || mustCheck} onSelect={() => {
            setCustom(localSnoozeInputValue(new Date(Date.now() + 3_600_000))); setInvalid(false);
          }}>Elegir fecha y hora</DropdownMenuItem>
        </>)}
      </DropdownMenuSubContent>
    </DropdownMenuSub>,
    dialog: custom !== undefined && <Dialog open onOpenChange={value => { if (!value && !busy) setCustom(undefined); }}>
      <DialogContent onOpenAutoFocus={event => { event.preventDefault(); dateField.current?.focus(); }}
        onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
        <DialogTitle>Elegir fecha y hora</DialogTitle>
        <DialogDescription>Hora local de este navegador · {Intl.DateTimeFormat().resolvedOptions().timeZone}.</DialogDescription>
        <form className="grid gap-3" noValidate onSubmit={event => {
          event.preventDefault();
          const selected = parseCustomSnooze(custom);
          if (selected === null) { setInvalid(true); dateField.current?.focus(); return; }
          void readOrChange(selected);
        }}>
          <label className="grid gap-1">Fecha y hora<input className="rounded border border-border p-2" type="datetime-local" ref={dateField}
            aria-invalid={invalid} value={custom} onChange={event => { setCustom(event.currentTarget.value); setInvalid(false); }} disabled={busy} /></label>
          {invalid && <p role="alert">Elige una fecha y hora futuras.</p>}
          {notice && <p role="status">{notice}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCustom(undefined)} disabled={busy}>Cancelar</Button>
            {mustCheck ? <Button type="button" disabled={busy} onClick={() => void readOrChange()}>Comprobar estado</Button> :
              <Button type="submit" disabled={busy}>Posponer</Button>}
          </div>
        </form>
      </DialogContent>
    </Dialog>,
  };
}
