/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-composer-goal.tsx, chat-composer-goal-mode-view.tsx and details-goal.css.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown, Flag, Pause, Pencil, Play, Trash2 } from 'lucide-react';
import { ApiError, api } from '@/services/api';
import { useAuthStore } from '@/stores/auth.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import type { ChatSendScope } from './chat-send-contract';
import type { ChatWorkContext } from './chat-work-context';
import { nativeChatOutbox, submitNativeGoal } from './chat-outbox-owner';
import './chat-composer-goal.css';

type Goal = {
  id: string; objective: string; status: 'active' | 'paused' | 'blocked' | 'usage_limited' | 'budget_limited' | 'complete';
  createdAt: number; updatedAt: number; tokensUsed: number; tokenBudget?: number; lastStatusNote?: string;
};
type Offer = { session_id: string; goal: Goal | null; can_start: boolean; can_edit: boolean; can_update: boolean; can_clear: boolean; edit_run_id?: string };
type GoalAction = 'edit' | 'pause' | 'resume' | 'clear';
type Observation = { epoch: number; data?: Offer; unavailable?: true };
type EditDraft = { goalId: string; revision: number; objective: string; runId?: string };
const statusLabels: Record<Goal['status'], string> = {
  active: 'Objetivo activo', paused: 'Objetivo en pausa', blocked: 'Objetivo bloqueado',
  usage_limited: 'Límite de uso alcanzado', budget_limited: 'Presupuesto del objetivo agotado', complete: 'Objetivo completado',
};
const inFlight = new Set<string>();

function ownsScope(scope: ChatSendScope) {
  const auth = useAuthStore.getState();
  return scope.principal === `${auth.user?.id ?? ''}:${auth.sessionGeneration}` &&
    !useChatWorkspaceStore.getState().byConversation[scope.conversationId]?.revoked;
}

export function ChatComposerGoal(props: { scope: ChatSendScope; presented: boolean; readOnly?: boolean; connected: boolean;
  canBegin: boolean; creationRequested: boolean; closeCreation: () => void; getWorkContext: () => ChatWorkContext | undefined }) {
  return <GoalForScope key={JSON.stringify(props.scope)} {...props} />;
}

function GoalForScope({ scope, presented, connected, readOnly, canBegin, creationRequested, closeCreation, getWorkContext }: Parameters<typeof ChatComposerGoal>[0]) {
  const { conversationId, sessionId, sessionKey, principal } = scope;
  const route = `/conversations/threads/${encodeURIComponent(conversationId)}/native-goal`;
  const key = JSON.stringify(scope);
  const [epoch, setEpoch] = useState(0);
  const [observed, setObserved] = useState<Observation>();
  const [expanded, setExpanded] = useState(false);
  const [edit, setEdit] = useState<EditDraft>();
  const [objective, setObjective] = useState<string>();
  const [starting, setStarting] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string>();
  const handled = useRef<string | undefined>(undefined);
  const editInput = useRef<HTMLTextAreaElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const offer = presented && connected && observed?.epoch === epoch ? observed.data : undefined;
  const goal = offer?.goal;
  const delivery = useSyncExternalStore(nativeChatOutbox.subscribe, () => nativeChatOutbox.snapshot(scope));
  const goalDelivery = delivery?.item.goalIssuedAt !== undefined ? delivery : undefined;
  const pendingGoal = goalDelivery?.state === 'unconfirmed' || goalDelivery?.state === 'waiting-ack';
  const pendingId = starting ?? (pendingGoal ? goalDelivery?.item.id : undefined);
  const objectiveText = objective ?? (pendingGoal ? goalDelivery?.item.text : '');

  useEffect(() => {
    if (!presented || readOnly || !goalDelivery || handled.current === goalDelivery.item.id ||
        starting && goalDelivery.item.id !== starting) return;
    if (goalDelivery.state === 'admitted') {
      handled.current = goalDelivery.item.id;
      setStarting(undefined);
      setObjective(undefined);
      setEpoch(value => value + 1);
      closeCreation();
    } else if (goalDelivery.state === 'rejected') {
      handled.current = goalDelivery.item.id;
      setStarting(undefined);
      setObjective(previous => previous ?? goalDelivery.item.text);
      setNotice(goalDelivery.detail ?? 'Gateway rechazó el inicio. Se conserva el objetivo para que puedas revisarlo.');
      setEpoch(value => value + 1);
    }
  }, [closeCreation, goalDelivery, presented, readOnly, starting]);

  useEffect(() => {
    if (!presented || !connected) return;
    const request = new AbortController();
    queueMicrotask(() => {
      if (request.signal.aborted) return;
      void api.get<{ data: Offer }>(route, undefined, { signal: request.signal }).then(({ data }) => {
        if (!request.signal.aborted && ownsScope({ principal, conversationId, sessionId, sessionKey })) {
          setObserved(data?.session_id === sessionId ? { epoch, data } : { epoch, unavailable: true });
        }
      }).catch(() => {
        if (!request.signal.aborted) setObserved({ epoch, unavailable: true });
      });
    });
    return () => request.abort();
  }, [route, sessionId, sessionKey, principal, conversationId, presented, connected, epoch]);

  function start() {
    if (!offer?.can_start || !canBegin || readOnly || pendingId || !objectiveText?.trim() || !ownsScope(scope)) return;
    const submitted = submitNativeGoal(scope, objectiveText, getWorkContext);
    if ('id' in submitted) { setStarting(submitted.id); setNotice(undefined); }
    else setNotice(submitted.reason === 'context' ? 'Esta versión de Gateway todavía no admite iniciar objetivos con el contexto de esta pantalla.'
      : 'No se pudo iniciar el objetivo. Comprueba el estado de la conversación.');
  }

  async function mutate(action: GoalAction) {
    if (!goal || !offer || readOnly || !connected || !presented || !ownsScope(scope) || inFlight.has(key)) return;
    if (action === 'clear' ? !offer.can_clear : action === 'edit' ? !offer.can_edit : !offer.can_update) return;
    if (action === 'edit' && (!edit || edit.goalId !== goal.id || edit.revision !== goal.updatedAt ||
      edit.runId !== offer.edit_run_id || !edit.objective.trim())) return;
    if (action === 'clear' && !window.confirm('¿Eliminar el objetivo de esta sesión?')) return;

    const operationId = crypto.randomUUID();
    inFlight.add(key);
    setSaving(true);
    setNotice(undefined);
    try {
      const { data } = await api.post<{ data: { session_id: string; receipt: { operationId: string; goalId: string;
        action: GoalAction | 'replace'; goal?: Goal } } }>(route, {
        session_id: sessionId, goal_id: goal.id, goal_updated_at: goal.updatedAt, operation_id: operationId,
        issued_at_ms: Date.now(), action,
        ...(action === 'edit' && edit ? { objective: edit.objective.trim(), expected_run_id: edit.runId } : {}),
      }, { timeout: 35000 });
      if (!ownsScope(scope)) return;
      if (data?.session_id !== sessionId || data.receipt?.operationId !== operationId || data.receipt.goalId !== goal.id ||
        data.receipt.action !== action && !(action === 'edit' && edit?.runId && data.receipt.action === 'replace')) {
        throw new ApiError('NATIVE_GOAL_UNCONFIRMED', 'Gateway no confirmó la acción.');
      }
      if (action === 'edit' || action === 'clear') setEdit(undefined);
    } catch (error) {
      if (ownsScope(scope)) setNotice(error instanceof ApiError && error.status === 409
        ? 'El objetivo cambió. Se conserva tu borrador para que puedas revisarlo.'
        : error instanceof ApiError && [403,404].includes(error.status ?? 0)
          ? 'Esta sesión ya no permite cambiar el objetivo.'
          : 'Gateway no confirmó el cambio. Se volverá a consultar el objetivo.');
    } finally {
      inFlight.delete(key);
      if (ownsScope(scope)) { setSaving(false); setEpoch(value => value + 1); }
    }
  }

  if (!presented) return null;
  const staleEdit = Boolean(goal && edit && (edit.goalId !== goal.id || edit.revision !== goal.updatedAt || edit.runId !== offer?.edit_run_id));
  const sameGoalAndRun = Boolean(goal && edit && goal.id === edit.goalId && edit.runId === offer?.edit_run_id);
  const matchedEdit = Boolean(staleEdit && sameGoalAndRun && edit?.objective.trim() === goal?.objective);
  const refresh = () => setEpoch(value => value + 1);
  const startEdit = () => {
    if (!goal) return;
    setExpanded(true);
    setEdit(current => current ?? { goalId: goal.id, revision: goal.updatedAt, objective: goal.objective, runId: offer?.edit_run_id });
    if (expanded && edit) editInput.current?.focus({ preventScroll: true });
  };
  const canAct = !readOnly && connected && !saving;
  return <>
    {(creationRequested || pendingId) && (!goal || pendingId) && !readOnly && <section className="agent-chat__goal" aria-label="Nuevo objetivo">
        <form className="agent-chat__goal-detail" onSubmit={event => { event.preventDefault(); start(); }}>
          <label>Objetivo<textarea autoFocus maxLength={16000} readOnly={Boolean(pendingId)} value={objectiveText ?? ''}
            onChange={event => setObjective(event.currentTarget.value)} /></label>
          <button type="button" className="btn" disabled={Boolean(pendingId)} onClick={() => {
            setObjective(undefined);
            setNotice(undefined);
            closeCreation();
          }}>Cancelar</button>
          <button type="submit" className="btn" disabled={Boolean(pendingId) || !offer?.can_start || !canBegin || !objectiveText?.trim()}>
            Iniciar objetivo</button>
          {goalDelivery?.state === 'unconfirmed' ? <p role="status">Aún no se pudo confirmar el inicio del objetivo.{' '}
            <button type="button" className="btn" disabled={!connected}
              onClick={() => void nativeChatOutbox.reconcile(scope)}>Comprobar inicio</button>
          </p> : pendingId && <p role="status">Esperando confirmación del objetivo…</p>}
          {!pendingId && offer && !offer.can_start && <p role="status">Esta sesión no permite iniciar un objetivo.</p>}
        </form>
    </section>}
    {goal && <section className="agent-chat__goal" data-expanded={expanded} aria-label="Objetivo de la sesión" aria-busy={saving}>
      <div className="agent-chat__goal-row">
        <Flag size={16} aria-hidden="true" />
        <div className="agent-chat__goal-copy"><strong>{statusLabels[goal.status]}</strong>
          <span className="agent-chat__goal-objective">{goal.objective}</span></div>
        <div className="agent-chat__goal-actions">
          {offer.can_edit && !readOnly && <button ref={editButton} type="button" className="btn btn--ghost btn--icon" disabled={!canAct}
            aria-label="Editar objetivo" onClick={startEdit}><Pencil size={15} aria-hidden="true" /></button>}
          {offer.can_update && !readOnly && (goal.status === 'active'
            ? <button type="button" className="btn btn--ghost btn--icon" disabled={!canAct} aria-label="Pausar objetivo"
              onClick={() => void mutate('pause')}><Pause size={15} aria-hidden="true" /></button>
            : <button type="button" className="btn btn--ghost btn--icon" disabled={!canAct} aria-label="Reanudar objetivo"
              onClick={() => void mutate('resume')}><Play size={15} aria-hidden="true" /></button>)}
          {offer.can_clear && !readOnly && <button type="button" className="btn btn--ghost btn--icon" disabled={!canAct}
            aria-label="Eliminar objetivo" onClick={() => void mutate('clear')}><Trash2 size={15} aria-hidden="true" /></button>}
          <button type="button" className="btn btn--ghost btn--icon" aria-expanded={expanded} aria-label="Detalles del objetivo"
            onClick={() => setExpanded(value => !value)}><ChevronDown size={15} aria-hidden="true" /></button>
        </div>
      </div>
      {expanded && <div className="agent-chat__goal-detail">
        {edit ? <form onSubmit={event => { event.preventDefault(); void mutate('edit'); }}>
          <label>Objetivo<textarea ref={editInput} autoFocus maxLength={16000} value={edit.objective} onChange={event => {
            const objective = event.currentTarget.value;
            setEdit(current => current && { ...current, objective });
          }} /></label>
          {staleEdit && <>
            <p role="status">{matchedEdit ? 'La última lectura contiene tu edición. El recibo original sigue sin confirmarse.'
              : sameGoalAndRun ? 'La versión actual cambió. Revisa el objetivo actualizado antes de guardar.'
                : 'Cambió el objetivo o la ejecución. Se conserva tu edición local.'}</p>
            {!matchedEdit && <div className="agent-chat__goal-detail-objective" dir="auto">{goal.objective}</div>}
            {sameGoalAndRun && !matchedEdit && <button type="button" className="btn" disabled={!canAct || !offer.can_edit}
              onClick={() => {
                setEdit(current => current && { ...current, revision: goal.updatedAt });
                editInput.current?.focus({ preventScroll: true });
              }}>
              Usar la versión actual como base
            </button>}
          </>}
          <button type="button" className="btn" disabled={saving} onClick={() => {
            setEdit(undefined);
            setNotice(undefined);
            editButton.current?.focus({ preventScroll: true });
          }}>
            {matchedEdit ? 'Cerrar edición' : 'Cancelar'}
          </button>
          <button type="submit" className="btn" disabled={!canAct || staleEdit || !edit.objective.trim()}>Guardar objetivo</button>
        </form> : <div className="agent-chat__goal-detail-objective" dir="auto">{goal.objective}</div>}
        {goal.lastStatusNote && <div className="agent-chat__goal-detail-note">{goal.lastStatusNote}</div>}
        <div className="agent-chat__goal-detail-meta">
          {new Intl.NumberFormat('es-ES').format(goal.tokensUsed)} tokens
          {goal.tokenBudget != null && ` de ${new Intl.NumberFormat('es-ES').format(goal.tokenBudget)}`}
        </div>
      </div>}
    </section>}
    {(notice || creationRequested && observed?.epoch === epoch && observed.unavailable) && <p role="status" className="agent-chat__goal-notice">
      {notice ?? 'No se pudo consultar el objetivo.'} <button type="button" className="btn" onClick={refresh}>Consultar objetivo</button>
    </p>}
  </>;
}
