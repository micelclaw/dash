/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-pane-session-operations.ts, chat-pane-session-creation.ts.
 */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Archive } from 'lucide-react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { archiveSessions, archiveSessionTree, failedSessionMutation, previewArchiveTree, readSessionDetail,
  type ArchiveTreePreview } from '@/modules/gateway/tabs/personal-session-api';
import { sessionArchivable, type MutationReceipt } from '@/modules/gateway/lib/personal-sessions';
import { observeChatMenuSession, ownsChatSessionAction } from './chat-session-menu-target';
import type { ChatSendScope } from './chat-send-contract';

type ArchiveConsent = { revision: string; conditions: string[]; tree: ArchiveTreePreview };

export function useChatSessionArchive(scope: ChatSendScope | undefined, archived: boolean, canManage: boolean,
  observe: (key: string, id: string, archived: boolean) => void, menuTrigger: RefObject<HTMLButtonElement | null>) {
  type Pending = { desired: boolean; revision: string; tree?: ArchiveTreePreview; outcomes?: MutationReceipt[] };
  const [state, setState] = useState<{ key: string; busy?: boolean; uncertain?: Pending; consent?: ArchiveConsent; notice?: string }>();
  const request = useRef<AbortController | undefined>(undefined);
  const key = scope && JSON.stringify([scope.principal, scope.sessionKey, scope.sessionId]);
  useLayoutEffect(() => () => { request.current?.abort(); request.current = undefined; }, [key]);
  const view = state?.key === key ? state : undefined;
  async function change(desired?: boolean, consent?: ArchiveConsent, includeTree = false) {
    if (!scope || !key || !canManage || request.current || !ownsChatSessionAction(scope)) return;
    const controller = new AbortController();
    const current = () => request.current === controller && !controller.signal.aborted && ownsChatSessionAction(scope);
    const read = () => observeChatMenuSession(scope, controller.signal, true);
    request.current = controller;
    setState({ key, busy: true });
    let sent: Pending | undefined = view?.uncertain;
    const reconcileTree = async (tree: ArchiveTreePreview, outcomes: MutationReceipt[] | undefined) => {
      let archivedCount = 0;
      let unconfirmed = false;
      for (let offset = 0; offset < tree.members.length; offset += 8) {
        const observed = await Promise.allSettled(tree.members.slice(offset, offset + 8).map(async target => {
          const detail = await readSessionDetail(target, controller.signal);
          if (detail.sessionId !== target.sessionId || detail.key !== target.key) throw new Error('SESSION_TARGET_CHANGED');
          return { target, archived: detail.archived === true };
        }));
        if (!current()) return;
        for (const [index, result] of observed.entries()) {
          if (result.status === 'fulfilled') {
            const { target, archived } = result.value;
            observe(target.key, target.sessionId, archived);
            if (archived) { archivedCount++; continue; }
          }
          const receipt = outcomes?.[offset + index]?.status;
          if (receipt !== 'conflict' && receipt !== 'rejected') unconfirmed = true;
        }
      }
      const notice = `${archivedCount} de ${tree.members.length} conversaciones archivadas según Gateway.`;
      setState({ key, notice: unconfirmed ? `${notice} Quedan estados sin confirmar.` : notice,
        uncertain: unconfirmed ? sent : undefined });
    };
    try {
      if (desired === undefined && sent?.tree) {
        await reconcileTree(sent.tree, sent.outcomes);
        return;
      }
      const { target, row } = await read();
      if (!current()) return;
      if (!sessionArchivable(row)) {
        setState({ key, notice: 'Esta sesión no admite archivado.' });
      } else if (desired === undefined || target.archived === desired) {
        observe(target.key, target.sessionId, target.archived);
        if (sent && target.archived !== sent.desired && target.lifecycleRevision === sent.revision) {
          setState({ key, uncertain: sent, notice: 'La acción sigue sin confirmarse.' });
        } else setState({ key });
      } else {
        if (desired) {
          const root = { key: target.key, sessionId: target.sessionId, agentId: target.agentId };
          const tree = await previewArchiveTree(root, controller.signal);
          if (!current()) return;
          const hasChildren = tree.members.length > 1;
          const conditions = [
            ...(tree.active || (row.gatewayHasActiveRun ?? row.hasActiveRun) || row.hasActiveSubagentRun || row.status === 'queued'
              ? ['Gateway puede detener el trabajo activo o en cola de esta conversación.'] : []),
            ...(tree.automations || row.hasAutomation ? ['Archivar puede pausar las automatizaciones vinculadas.'] : []),
            ...(hasChildren ? [`El árbol incluye ${tree.members.length} conversaciones. Puedes conservar las conversaciones hijas.`] : []),
          ];
          if ((conditions.length || includeTree) && (consent?.revision !== target.lifecycleRevision ||
              consent.tree.revision !== tree.revision || conditions.join('\n') !== consent.conditions.join('\n'))) {
            setState({ key, consent: { revision: target.lifecycleRevision, conditions, tree } });
            return;
          }
          if (includeTree && hasChildren) {
            sent = { desired, revision: target.lifecycleRevision, tree };
            const replies = await archiveSessionTree(root, tree.revision).then(result => result.outcomes, error =>
              tree.members.map(() => failedSessionMutation(error)));
            if (!current()) return;
            sent.outcomes = replies;
            await reconcileTree(tree, replies);
            return;
          }
          if (includeTree) return;
        }
        sent = { desired, revision: target.lifecycleRevision };
        const receipt = await archiveSessions([target], desired).then(result => result.outcomes[0], failedSessionMutation);
        if (!current()) return;
        const { target: after } = await read();
        if (!current()) return;
        observe(after.key, after.sessionId, after.archived);
        const notice = receipt?.status === 'conflict' ? 'La sesión cambió antes de aplicar la acción.'
          : receipt?.status === 'rejected' ? 'Gateway rechazó la acción.'
          : after.archived !== desired ? 'La acción sigue sin confirmarse.'
          : receipt?.status !== 'confirmed' ? 'Se muestra el estado comprobado en Gateway.' : undefined;
        setState({ key, notice, uncertain: receipt?.status === 'unknown' && after.archived !== desired ? sent : undefined });
      }
    } catch {
      if (current()) setState({ key, notice: 'No se pudo comprobar el estado de la sesión.', uncertain: sent });
    } finally {
      if (request.current === controller) request.current = undefined;
    }
  }

  const label = archived ? 'Restaurar conversación' : 'Archivar conversación';
  const notice = view?.busy ? 'Comprobando el estado de la conversación…' : view?.notice;
  return {
    pending: Boolean(view?.busy || view?.uncertain),
    dialog: view?.consent && key && <Dialog open onOpenChange={open => { if (!open) setState({ key }); }}>
      <DialogContent onCloseAutoFocus={event => {
        if (!menuTrigger.current?.isConnected) return;
        event.preventDefault();
        menuTrigger.current.focus();
      }}>
        <DialogTitle>Archivar esta conversación</DialogTitle>
        <DialogDescription>Se conserva el historial y podrás restaurar la conversación desde Archivadas.</DialogDescription>
        <ul className="list-disc space-y-2 ps-5 text-sm">
          {view.consent.conditions.map(condition => <li key={condition}>{condition}</li>)}
        </ul>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" autoFocus onClick={() => setState({ key })}>Cancelar</Button>
          <Button type="button" variant={view.consent.tree.members.length > 1 ? 'outline' : 'default'}
            onClick={() => void change(true, view.consent)}>{view.consent.tree.members.length > 1 ? 'Archivar sólo este hilo' : 'Archivar'}</Button>
          {view.consent.tree.members.length > 1 && <Button type="button" onClick={() => void change(true, view.consent, true)}>Archivar el árbol</Button>}
        </div>
      </DialogContent>
    </Dialog>,
    menu: canManage && !archived && <DropdownMenuItem disabled={view?.busy} onSelect={() => void change(view?.uncertain ? undefined : true)}>
      <Archive size={15} aria-hidden="true" /> {view?.uncertain ? 'Comprobar estado' : label}
    </DropdownMenuItem>,
    composer: <div className="chat-composer-readonly flex items-center gap-2 px-3 py-2">
      <span role="status">{notice ?? 'Esta conversación está archivada.'}</span>
      {canManage && !view?.busy && <button type="button" className="btn" onClick={() => void change(view?.uncertain ? undefined : false)}>
        {view?.uncertain ? 'Comprobar estado' : label}
      </button>}
    </div>,
    notice,
  };
}
