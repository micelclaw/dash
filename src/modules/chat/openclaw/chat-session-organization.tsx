/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · session-menu-view.tsx and personal-session-group-actions.ts.
 */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Check, Folder, Layers, Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from '@/components/ui/dropdown-menu';
import { isNestedSession, normalizeSessionLabel } from '@/modules/gateway/lib/personal-sessions';
import { addSessionSection, editSession, failedSessionMutation, readSessionGroups, readSessionSections, removeSessionSection } from '@/modules/gateway/tabs/personal-session-api';
import { observeChatMenuSession, ownsChatSessionAction } from './chat-session-menu-target';
import type { ChatSendScope } from './chat-send-contract';

type Mode = 'group' | 'collection';
type Collection = Awaited<ReturnType<typeof readSessionSections>>[number];
type Draft = { mode: Mode; label: string; operationId: string };
export type ChatSessionPlacement = { category: string | null; topLevel: boolean };

export function useChatSessionOrganization({ scope, canMove, trigger, onPlacement, onCollections }: {
  scope: ChatSendScope; canMove: boolean; trigger: RefObject<HTMLButtonElement | null>;
  onPlacement?: (value: ChatSessionPlacement) => void; onCollections?: () => void;
}) {
  const [groups, setGroups] = useState<ChatSessionPlacement & { names: string[]; revision: string }>();
  const [collections, setCollections] = useState<Collection[]>();
  const [draft, setDraft] = useState<Draft>();
  const [status, setStatus] = useState<{ mode: Mode; text: string }>();
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<
    { mode: 'group'; placement: ChatSessionPlacement } | { mode: 'collection'; id: string; include: boolean }
  >();
  const request = useRef<{ controller: AbortController; mode: Mode; menuObservation: boolean }>(undefined);
  const transferringFocus = useRef(false);
  const draftInput = useRef<HTMLInputElement>(null);
  const target = { key: scope.sessionKey, sessionId: scope.sessionId, agentId: scope.sessionKey.split(':')[1] };
  useLayoutEffect(() => () => request.current?.controller.abort(), []);

  async function run(mode: Mode, action: (signal: AbortSignal, current: () => boolean) => Promise<unknown>, menuObservation = false) {
    if (request.current || !ownsChatSessionAction(scope)) return;
    const owner = new AbortController();
    const pending = { controller: owner, mode, menuObservation };
    const current = () => request.current === pending && !owner.signal.aborted && ownsChatSessionAction(scope);
    request.current = pending;
    setBusy(true);
    setStatus(undefined);
    try { await action(owner.signal, current); }
    catch { if (current()) setStatus({ mode, text: 'No se pudo comprobar el estado con Gateway.' }); }
    finally {
      if (request.current === pending) {
        if (current()) setBusy(false);
        request.current = undefined;
      }
    }
  }

  async function loadGroups(signal: AbortSignal, current: () => boolean) {
    const [{ row, target }, names] = await Promise.all([observeChatMenuSession(scope, signal), readSessionGroups(signal)]);
    if (!current()) return;
    const placement = { category: normalizeSessionLabel(row.category ?? ''), topLevel: row.sidebarRoot === true };
    setGroups({ ...placement, names, revision: target.lifecycleRevision });
    onPlacement?.(placement);
    return placement;
  }

  async function loadCollections(signal: AbortSignal, current: () => boolean) {
    const values = await readSessionSections(target, signal);
    if (!current()) return;
    setCollections(values);
    return values;
  }

  function stopMenuObservation(mode?: Mode) {
    const pending = request.current;
    if (!pending?.menuObservation || (mode !== undefined && mode !== pending.mode)) return;
    pending.controller.abort();
    request.current = undefined;
    setBusy(false);
  }

  function observeMenu(mode: Mode, open: boolean) {
    if (!open) { stopMenuObservation(mode); return; }
    stopMenuObservation();
    if (request.current || !ownsChatSessionAction(scope)) return;
    if (mode === 'group') setGroups(undefined);
    else setCollections(undefined);
    void run(mode, mode === 'group' ? loadGroups : loadCollections, true);
  }

  function move(category: string | null) {
    if (!groups || !canMove || check) return;
    void run('group', async (signal, current) => {
      const { row, target } = await observeChatMenuSession(scope, signal);
      if (!current()) return;
      const before = normalizeSessionLabel(row.category ?? '');
      const topLevel = row.sidebarRoot === true;
      if (before !== groups.category || topLevel !== groups.topLevel || target.lifecycleRevision !== groups.revision) {
        await loadGroups(signal, current);
        if (current()) setStatus({ mode: 'group', text: 'El grupo cambió. Revisa el estado antes de guardarlo.' });
        return;
      }
      if (category === before) { setDraft(undefined); return; }
      const promote = category !== null && isNestedSession(row);
      setCheck({ mode: 'group', placement: { category, topLevel: topLevel || promote } });
      const receipt = await editSession(target, { category, expectedCategory: before,
        ...(promote && { sidebarRoot: true }) }).catch(failedSessionMutation);
      if (!current()) return;
      const after = await loadGroups(signal, current);
      if (!current()) return;
      if (after?.category === category && after.topLevel === (topLevel || promote)) {
        setCheck(undefined); setDraft(undefined);
      } else {
        const rejected = receipt.status === 'conflict' || receipt.status === 'rejected';
        if (rejected) setCheck(undefined);
        setStatus({ mode: 'group', text: rejected ? 'El cambio fue rechazado. Se muestra el grupo actual.' : 'El movimiento sigue sin confirmarse.' });
      }
    });
  }

  function changeCollection(id: string, include: boolean, label?: string) {
    if (!collections || check) return;
    void run('collection', async (signal, current) => {
      const before = await readSessionSections(target, signal);
      if (!current()) return;
      if ((before.find(section => section.id === id)?.includesSession ?? false) === include && !label) {
        setCollections(before); return;
      }
      setCheck({ mode: 'collection', id, include });
      const effect = include ? addSessionSection(target, label ? { label, operationId: id } : { id }) : removeSessionSection(target, id);
      const receipt = await effect.catch(failedSessionMutation);
      if (!current()) return;
      const after = await loadCollections(signal, current);
      if (!current()) return;
      if (after && (after.find(section => section.id === id)?.includesSession ?? false) === include) {
        setCheck(undefined); setDraft(undefined); onCollections?.();
      } else {
        const rejected = receipt.status === 'conflict' || receipt.status === 'rejected';
        if (rejected) setCheck(undefined);
        setStatus({ mode: 'collection', text: rejected ? 'La colección cambió. Se muestra el estado actual.' : 'El cambio sigue sin confirmarse.' });
      }
    });
  }

  function reconcile() {
    if (!check) return;
    void run(check.mode, async (signal, current) => {
      const after = check.mode === 'group' ? await loadGroups(signal, current) : undefined;
      const matched = check.mode === 'group'
        ? after?.category === check.placement.category && after?.topLevel === check.placement.topLevel
        : ((await loadCollections(signal, current))?.find(section => section.id === check.id)?.includesSession ?? false) === check.include;
      if (!current()) return;
      if (matched) {
        setCheck(undefined); setDraft(undefined);
        if (check.mode === 'collection') onCollections?.();
      } else setStatus({ mode: check.mode, text: 'El cambio sigue sin confirmarse.' });
    });
  }

  function startDraft(mode: Mode) {
    transferringFocus.current = true;
    setDraft({ mode, label: '', operationId: crypto.randomUUID() });
  }
  function onMenuCloseFocus(event: Event) {
    if (!transferringFocus.current) return;
    event.preventDefault();
    transferringFocus.current = false;
  }
  const feedback = (mode: Mode) => <>
    {status?.mode === mode && <p role="status" className="max-w-56 px-2 text-xs">{status.text}</p>}
    {check?.mode === mode && <DropdownMenuItem disabled={busy} onSelect={event => {
      event.preventDefault(); reconcile();
    }}>Comprobar organización</DropdownMenuItem>}
  </>;
  return { onMenuCloseFocus, menu: <>
    {canMove && <DropdownMenuSub onOpenChange={open => observeMenu('group', open)}>
      <DropdownMenuSubTrigger><Folder size={15} aria-hidden="true" /> Mover a grupo</DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label="Mover a grupo">
        {feedback('group')}
        {!groups && <DropdownMenuItem disabled={busy} onSelect={event => {
          event.preventDefault(); observeMenu('group', true);
        }}>{busy ? 'Cargando grupos…' : 'Reintentar lectura'}</DropdownMenuItem>}
        {groups?.names.map(name => <DropdownMenuItem key={name} disabled={busy || Boolean(check) || groups.category === name}
          onSelect={event => { event.preventDefault(); move(name); }}>{groups.category === name && <Check size={14} />}{name}</DropdownMenuItem>)}
        {groups?.category && <DropdownMenuItem disabled={busy || Boolean(check)} onSelect={event => {
          event.preventDefault(); move(null);
        }}><Minus size={14} /> Quitar del grupo</DropdownMenuItem>}
        {groups && <DropdownMenuItem disabled={busy || Boolean(check)} onSelect={() => startDraft('group')}><Plus size={14} /> Nuevo grupo</DropdownMenuItem>}
      </DropdownMenuSubContent>
    </DropdownMenuSub>}
    <DropdownMenuSub onOpenChange={open => observeMenu('collection', open)}>
      <DropdownMenuSubTrigger><Layers size={15} aria-hidden="true" /> Añadir a colección</DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label="Añadir a colección">
        {feedback('collection')}
        {!collections && <DropdownMenuItem disabled={busy} onSelect={event => {
          event.preventDefault(); observeMenu('collection', true);
        }}>{busy ? 'Cargando colecciones…' : 'Reintentar lectura'}</DropdownMenuItem>}
        {collections?.map(section => <DropdownMenuItem key={section.id} disabled={busy || Boolean(check)}
          onSelect={event => { event.preventDefault(); changeCollection(section.id, !section.includesSession); }}>
          {section.includesSession ? <><Minus size={14} /> Quitar de {section.label}</> : section.label}
        </DropdownMenuItem>)}
        {collections && <DropdownMenuItem disabled={busy || Boolean(check)} onSelect={() => startDraft('collection')}><Plus size={14} /> Nueva colección</DropdownMenuItem>}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  </>, dialog: draft && <Dialog open onOpenChange={open => { if (!open && !busy) setDraft(undefined); }}>
      <DialogContent onOpenAutoFocus={event => { event.preventDefault(); draftInput.current?.focus(); }}
        onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
        <DialogTitle>{draft.mode === 'group' ? 'Nuevo grupo' : 'Nueva colección'}</DialogTitle>
        <DialogDescription>{draft.mode === 'group' ? 'Mueve esta conversación al grupo elegido.' : 'Añade esta conversación a tu colección personal.'}</DialogDescription>
        <form className="grid gap-3" onSubmit={event => {
          event.preventDefault();
          if (check) { reconcile(); return; }
          if (busy || !draft.label.trim()) return;
          if (draft.mode === 'group') move(normalizeSessionLabel(draft.label));
          else changeCollection(draft.operationId, true, draft.label.trim());
        }}>
          <label className="grid gap-1">Nombre<input ref={draftInput} className="rounded border border-border p-2"
            value={draft.label} maxLength={80} disabled={busy || Boolean(check)}
            onChange={event => setDraft({ ...draft, label: event.currentTarget.value })} /></label>
          {status?.mode === draft.mode && <p role="status">{status.text}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setDraft(undefined)}>Cancelar</Button>
            <Button type="submit" disabled={busy || !draft.label.trim()}>{check ? 'Comprobar organización' : 'Guardar'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog> };
}
