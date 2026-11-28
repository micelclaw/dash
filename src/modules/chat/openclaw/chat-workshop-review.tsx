/** React port of OpenClaw e31bbf0 ChatSkillLearnedNotice (MIT). */
import { useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { api, ApiError } from '@/services/api';

import { actions, type WorkshopReviewNotice } from './chat-workshop-review-notice';

export function ChatWorkshopReview({ notice, agentId, scope }: {
  notice: WorkshopReviewNotice; agentId?: string;
  scope?: { conversationId: string; sessionId: string; messageId: string };
}) {
  const [phase, setPhase] = useState<'idle' | 'confirm' | 'saving' | 'done' | 'uncertain'>('idle');
  const [detail, setDetail] = useState('');
  async function undo() {
    if (!scope || !agentId || phase !== 'confirm') return;
    setPhase('saving');
    try {
      const result = await api.post<{ data: { status: 'undone' | 'already-undone'; projection_synced: boolean } }>(
        `/conversations/threads/${encodeURIComponent(scope.conversationId)}/native-chat/workshop-undo`,
        { session_id: scope.sessionId, message_id: scope.messageId, core_agent_id: agentId }, { timeout: 120_000 });
      setDetail(result.data.projection_synced ? '' : 'La visibilidad de las habilidades se está sincronizando.');
      setPhase('done');
    } catch (error) {
      setDetail(error instanceof ApiError && error.status && error.status < 500 ? error.message : '');
      setPhase('uncertain');
    }
  }
  return <section className="my-2 space-y-2 rounded-lg border border-[var(--border)] bg-[var(--card)] p-3 text-sm" aria-label="Cambios de la revisión del Taller">
    <p className="font-medium">Cambios de la revisión del Taller</p>
    <ul className="flex flex-wrap gap-x-4 gap-y-1">
      {notice.skills.map((skill, index) => <li key={skill.name + ':' + index} className="break-all">
        {actions[skill.action]}{' '}
        {agentId ? <Link className="underline" to={'/micelhub?' + new URLSearchParams({ tab: 'workshop', agent: agentId, skill: skill.name })}>{skill.name}</Link> : skill.name}
      </li>)}
    </ul>
    {scope && agentId && phase === 'idle' && <Button size="sm" variant="outline" onClick={() => setPhase('confirm')}>Deshacer revisión</Button>}
    {scope && agentId && phase === 'confirm' && <div className="flex flex-wrap items-center gap-2">
      <p>Se revertirán todos los cambios de esta revisión.</p>
      <Button size="sm" onClick={() => void undo()}>Confirmar revisión</Button>
      <Button size="sm" variant="ghost" onClick={() => setPhase('idle')}>Cancelar</Button>
    </div>}
    {phase === 'saving' && <p role="status">Deshaciendo revisión…</p>}
    {phase === 'done' && <p role="status">Revisión deshecha. {detail}</p>}
    {phase === 'uncertain' && <p role="status">{detail || 'No se confirmó el resultado. Consulta el historial de la habilidad en Taller.'}</p>}
  </section>;
}
