/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · beginHeaderRename and the native session-menu rename action.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { ObservedSession } from '@/modules/gateway/lib/personal-sessions';
import { editSession, failedSessionMutation } from '@/modules/gateway/tabs/personal-session-api';
import { useChatStore } from '@/stores/chat.store';
import type { ChatSendScope } from './chat-send-contract';
import { observeChatMenuSession, ownsChatSessionAction } from './chat-session-menu-target';

type ObservedLabel = { label: string | null; target: ObservedSession };
type RenameState = { observed: ObservedLabel; value: string; message?: string; mustCheck?: boolean; desired?: string | null };

export function ChatSessionRenameDialog({ scope, close, focusReturn }: {
  scope: ChatSendScope;
  close: () => void;
  focusReturn: RefObject<HTMLButtonElement | null>;
}) {
  const { principal, conversationId, sessionKey: key, sessionId } = scope;
  const [state, setState] = useState<RenameState>();
  const [readState, setReadState] = useState<'initial' | 'failed' | 'retrying'>('initial');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const active = useRef<AbortController | undefined>(undefined);
  const editor = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  const owns = () => ownsChatSessionAction(scope);
  const observe = async (signal: AbortSignal): Promise<ObservedLabel> => {
    const { row, target } = await observeChatMenuSession(scope, signal);
    return { label: row.label?.trim() || null, target };
  };
  useLayoutEffect(() => () => { active.current?.abort(); }, []);
  useEffect(() => {
    const request = new AbortController();
    queueMicrotask(() => {
      if (request.signal.aborted) return;
      void observe(request.signal).then(observed => {
        if (!request.signal.aborted) setState({ observed, value: observed.label ?? '' });
      }, () => { if (!request.signal.aborted) setReadState('failed'); });
    });
    return () => request.abort();
  // Scope and the user who opened the dialog are immutable for this mount.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, key, principal, reload, sessionId]);
  const ready = Boolean(state);
  useEffect(() => { if (ready) editor.current?.focus(); }, [ready]);

  const publish = (label: string | null) => {
    if (owns()) useChatStore.getState().setNativeTitle(conversationId, label);
  };
  async function settle(action: 'save' | 'check') {
    if (!state || active.current || !owns() || action === 'save' && state.mustCheck) return;
    const desired = action === 'check' ? state.desired : state.value.trim() || null;
    if (action === 'save' && desired === state.observed.label) { close(); return; }
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    const current = () => active.current === request && !request.signal.aborted && owns();
    try {
      const observed = await observe(request.signal);
      if (!current()) return;
      if (action === 'check') {
        publish(observed.label);
        if (desired !== undefined && observed.label === desired) { close(); return; }
        setState({ ...state, observed, mustCheck: false, desired: undefined,
          message: 'Se comprobó el nombre actual. Tu propuesta sigue en el campo.' });
        return;
      }
      if (observed.target.lifecycleRevision !== state.observed.target.lifecycleRevision || observed.label !== state.observed.label) {
        publish(observed.label);
        setState({ ...state, observed, message: 'La sesión cambió antes de guardar. Comprueba el nombre actual y confirma de nuevo.' });
        return;
      }
      const result = await editSession(observed.target, { label: desired }).catch(failedSessionMutation);
      if (!current()) return;
      if (result.status === 'rejected' || result.status === 'conflict') {
        setState({ ...state, mustCheck: true, desired: undefined,
          message: result.status === 'conflict' ? 'La sesión cambió. Comprueba su estado.' : 'Gateway rechazó el cambio de nombre.' });
        return;
      }
      const after = await observe(request.signal);
      if (!current()) return;
      publish(after.label);
      if (after.label === desired) { close(); return; }
      setState({ ...state, observed: after, mustCheck: result.status === 'unknown', desired,
        message: result.status === 'unknown' ? 'El resultado del guardado sigue sin confirmar.' : 'El nombre comprobado es distinto de tu propuesta.' });
    } catch {
      if (current()) setState({ ...state, mustCheck: true, desired, message: 'No se pudo comprobar el nombre. Consulta la sesión antes de volver a guardar.' });
    } finally {
      if (active.current === request) {
        active.current = undefined;
        if (!request.signal.aborted && owns()) setBusy(false);
      }
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !active.current) close(); }}>
    <DialogContent onOpenAutoFocus={event => { event.preventDefault(); cancel.current?.focus(); }}
      onCloseAutoFocus={event => { event.preventDefault(); focusReturn.current?.focus(); }}>
      <DialogTitle>Renombrar conversación</DialogTitle>
      <DialogDescription>El nombre aparece en esta conversación y en Sesiones. Deja el campo vacío para recuperar el título original.</DialogDescription>
      {!state && readState === 'failed' && <p role="alert">No se pudo leer el nombre de esta sesión.</p>}
      {!state && readState !== 'failed' && <p role="status">Consultando la sesión…</p>}
      {state && <form className="grid gap-3" aria-busy={busy} onSubmit={event => {
        event.preventDefault();
        void settle(state.mustCheck ? 'check' : 'save');
      }}>
        <label className="grid gap-1">Nombre
          <input ref={editor} className="rounded border border-border bg-background p-2" maxLength={512} value={state.value} readOnly={busy}
            onChange={event => setState({ ...state, value: event.currentTarget.value })} />
        </label>
        {state.message && <p role="status">{state.message} Nombre actual: {state.observed.label ?? 'título original'}.</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={close}>Cancelar</Button>
          <Button type="submit" className="aria-disabled:opacity-50" aria-disabled={busy || undefined}
            disabled={!busy && !state.mustCheck && state.value.trim() === (state.observed.label ?? '')}>
            {state.mustCheck ? 'Comprobar sesión' : busy ? 'Guardando…' : 'Guardar'}
          </Button>
        </div>
      </form>}
      {!state && <div className="flex justify-end gap-2">
        <Button ref={cancel} type="button" variant="outline" onClick={close}>Cancelar</Button>
        {readState !== 'initial' && <Button type="button" className="aria-disabled:opacity-50"
          aria-disabled={readState === 'retrying' || undefined} onClick={() => {
            if (readState === 'retrying') return;
            setReadState('retrying');
            setReload(value => value + 1);
          }}>Reintentar</Button>}
      </div>}
    </DialogContent>
  </Dialog>;
}
