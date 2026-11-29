/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · session-progress-cards.ts, session-progress-card-solid.tsx and chat-details-progress.tsx.
 */
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Circle, Clock3, ListChecks, LoaderCircle, MoreHorizontal, RefreshCw, Trash2, X } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import MarkdownRenderer from '@/components/markdown/MarkdownRenderer';
import { useToolVisibility } from '@/hooks/use-tool-visibility';
import { ApiError } from '@/services/api';
import { changeChatProgress, type ChatProgressCard, type ChatProgressObservation } from '@/services/openclaw-react-chat.service';
import { useAuthStore } from '@/stores/auth.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { invalidateSharedChatProgress, sharedChatProgress } from './chat-history-registry';
import { retainChatWorkspaceWatch } from './chat-workspace-observation';
import type { ChatSendScope } from './chat-send-contract';
import './chat-session-progress.css';

type ProgressAction = { key: string; revision: number; action: 'clear' | 'refresh';
  state: 'sending' | 'accepted' | 'uncertain'; until?: number };

export function useChatSessionProgress(scope: ChatSendScope | undefined, stamp: string, presented: boolean, readOnly: boolean) {
  const { principal, conversationId, sessionId, sessionKey } = scope ?? {};
  const key = scope ? JSON.stringify([principal, conversationId, sessionId, sessionKey]) : undefined;
  const connected = useWebSocketStore(state => state.status === 'connected');
  const client = useWebSocketStore(state => state.client);
  const { transcript, setTranscriptView } = useToolVisibility();
  const [hidden, setHidden] = useState<string>();
  const [version, setVersion] = useState(0);
  const [observation, setObservation] = useState<{ key: string; stamp: string; version: number;
    data?: ChatProgressObservation; error?: 'denied' | 'failed' }>();
  const [command, setCommand] = useState<ProgressAction>();
  const writeOwner = useRef<string | undefined>(undefined);
  const retry = () => setVersion(value => value + 1);
  useEffect(() => {
    if (!client || !connected || !presented || !principal || !conversationId || !sessionId || !sessionKey) return;
    const target = { principal, conversationId, sessionId, sessionKey };
    return retainChatWorkspaceWatch(client, target, 'progress', () => {
      invalidateSharedChatProgress(target);
      setVersion(value => value + 1);
    });
  }, [client, connected, conversationId, presented, principal, sessionId, sessionKey]);
  useEffect(() => {
    if (!connected || !presented || !key || !principal || !conversationId || !sessionId || !sessionKey) return;
    let retired = false;
    void sharedChatProgress({ principal, conversationId, sessionId, sessionKey }, JSON.stringify([stamp, version])).then(data => {
      if (retired) return;
      setObservation({ key, stamp, version, data });
      if (!data.card) setHidden(previous => previous === key ? undefined : previous);
      setCommand(previous => previous?.key === key && previous.state !== 'sending' && data.card?.revision !== previous.revision
        ? undefined : previous);
    }, error => {
      if (retired) return;
      const denied = error instanceof ApiError && ([401, 403, 404, 409, 410].includes(error.status ?? 0)
        || error.code === 'NATIVE_PROGRESS_TARGET_MISMATCH');
      setObservation(previous => ({ key, stamp, version, error: denied ? 'denied' : 'failed',
        data: !denied && previous?.key === key ? previous.data : undefined }));
    });
    return () => { retired = true; };
  }, [connected, conversationId, key, presented, principal, sessionId, sessionKey, stamp, version]);

  const current = observation?.key === key ? observation : undefined;
  const card = current?.data?.card;
  const pending = command?.key === key ? command : undefined;
  useEffect(() => {
    if (!presented || !connected || pending?.state !== 'accepted' || !pending.until) return;
    const job = setTimeout(() => {
      if (Date.now() >= (pending.until ?? 0)) setCommand(previous => previous === pending ? { ...pending, state: 'uncertain' } : previous);
      else setVersion(value => value + 1);
    }, 2500);
    return () => clearTimeout(job);
  }, [connected, pending, presented, version]);

  const canClear = Boolean(current?.data?.can_clear && !readOnly && !current.error);
  const canRefresh = Boolean(current?.data?.can_refresh && !readOnly && !current.error);
  const available = Boolean(connected && presented && !pending && current?.stamp === stamp && current.version === version);
  const check = () => {
    if (pending?.state === 'uncertain' && pending.action === 'clear') setCommand(undefined);
    retry();
  };
  const act = async (action: 'clear' | 'refresh') => {
    if (!scope || !key || !card || !available || writeOwner.current === key || !(action === 'clear' ? canClear : canRefresh)) return;
    const ownsScope = () => {
      const { user, sessionGeneration } = useAuthStore.getState();
      return `${user?.id}:${sessionGeneration}` === scope.principal && !useChatWorkspaceStore.getState().byConversation[scope.conversationId]?.revoked;
    };
    if (!ownsScope()) return;
    writeOwner.current = key;
    setCommand({ key, revision: card.revision, action, state: 'sending' });
    try {
      await changeChatProgress(scope, card.revision, action);
      if (!ownsScope()) return;
      invalidateSharedChatProgress(scope);
      setCommand(previous => previous?.key === key ? { ...previous, state: 'accepted', until: Date.now() + 25_000 } : previous);
    } catch {
      if (ownsScope()) setCommand(previous => previous?.key === key ? { ...previous, state: 'uncertain' } : previous);
    } finally {
      if (writeOwner.current === key) writeOwner.current = undefined;
    }
    if (ownsScope()) retry();
  };
  const setShown = () => {
    setTranscriptView('progress', !transcript.progress);
    if (!transcript.progress) setHidden(undefined);
  };
  return { card, error: current?.error !== undefined, denied: current?.error === 'denied', connected, pending: pending?.state, canClear, canRefresh, available,
    check, act, shown: transcript.progress, setShown, showInline: transcript.progress && hidden !== key, hide: () => setHidden(key),
    collapsed: transcript.collapseProgress, toggleCollapsed: () => setTranscriptView('collapseProgress', !transcript.collapseProgress) };
}

export type ChatProgressModel = ReturnType<typeof useChatSessionProgress>;

type MarkdownNode = { type: string; value?: string; children?: MarkdownNode[]; tagName?: string; properties?: object };

function projectProgressElement(raw: string): MarkdownNode | undefined {
  const bar = /^\s*<progress\s+([^<>]{1,1024})>\s*(?:<\/progress>)?\s*$/iu.exec(raw);
  if (!bar?.[1]) return undefined;
  const attributes = new Map([...bar[1].matchAll(/(?:^|\s)(aria-label|value|max)\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)'|([\d.]+))/giu)]
    .map(match => [match[1]?.toLowerCase(), match[2] ?? match[3] ?? match[4]]));
  const value = Number(attributes.get('value'));
  const max = Number(attributes.get('max') ?? 1);
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0 || value < 0 || value > max) return undefined;
  return { type: 'element', tagName: 'progress', children: [],
    properties: { value, max, ariaLabel: attributes.get('aria-label') || 'Progreso medido' } };
}

// Keep Markdown and fenced code intact. Project only numeric progress
// elements from raw tokens, without running a general HTML parser.
function allowProgressMarkdown() {
  function visit(node: MarkdownNode) {
    if (node.children) node.children = node.children.flatMap(child => {
      if (child.type === 'raw') return projectProgressElement(child.value ?? '') ?? [];
      visit(child);
      return child;
    });
  }
  return visit;
}

export function progressSummary(card: ChatProgressCard) {
  const steps = card.steps ?? [];
  const active = steps.findIndex(step => step.status === 'in_progress');
  const waiting = active < 0 ? steps.findIndex(step => step.status === 'pending') : active;
  const index = waiting < 0 ? steps.length - 1 : waiting;
  return {
    label: steps[index]?.step || 'Nota de progreso',
    position: steps.length ? `${index + 1} / ${steps.length}` : undefined,
    completion: steps.length ? `${steps.filter(step => step.status === 'completed').length}/${steps.length}` : undefined,
  };
}

const markdownComponents = { img: () => null };

export function ChatProgressDetails({ model, running }: { model: ChatProgressModel; running: boolean }) {
  const card = model.card;
  const steps = card?.steps ?? [];
  return <section className="task-progress-details" aria-label="Progreso guardado">
    {model.pending === 'sending' && <p role="status">Enviando la acción al Gateway…</p>}
    {model.pending === 'accepted' && <p role="status">Esperando el estado actualizado de la tarjeta…</p>}
    {(model.pending === 'uncertain' || model.error) && <div role="status" className="task-progress-details__notice">
      <span>{model.denied ? 'El progreso ya no está disponible para esta sesión.'
        : model.pending === 'uncertain' ? 'Consulta el estado antes de repetir la acción.' : 'No se pudo consultar el progreso.'}</span>
      <button type="button" className="btn" onClick={model.check}>Volver a consultar</button>
    </div>}
    {card && !running && <p className="task-progress-details__activity">{model.connected ? 'Sin trabajo activo' : 'Sin conexión'}</p>}
    {card?.markdown && <div className="chat-text"><MarkdownRenderer content={card.markdown} components={markdownComponents}
      rehypePlugins={[allowProgressMarkdown]} highlight={false} /></div>}
    {steps.length > 0 && <ol className="task-progress-details__steps">
      {steps.map((step, index) => {
        const Marker = step.status === 'completed' ? Check : step.status === 'in_progress' ? Clock3 : Circle;
        return <li key={`${index}:${step.step}`} data-status={step.status}>
          <Marker size={14} aria-hidden="true" />
          <span>{step.step}</span>
          <span className="sr-only">{step.status === 'completed' ? 'Completado' : step.status === 'pending' ? 'Pendiente'
            : !model.connected ? 'Estado sin conexión' : running ? 'En curso' : 'En pausa'}</span>
        </li>;
      })}
    </ol>}
    {!card && !model.error && <p role="status">{card === null ? 'La sesión no tiene progreso guardado.' : 'Consultando el progreso…'}</p>}
  </section>;
}

export function ChatProgressControls({ model, running, desktop = false }: { model: ChatProgressModel; running: boolean; desktop?: boolean }) {
  const position = !desktop && model.card && progressSummary(model.card).position;
  return <div className="task-progress-details__controls" data-desktop={desktop}>
    {position && <output aria-label={`Posición en el plan: ${position}`}>{position}</output>}
    <div className="task-progress-details__actions">
      {model.card && model.canRefresh && <button type="button" className="btn btn--ghost btn--icon" aria-label="Actualizar progreso"
        title="Actualizar progreso" disabled={!model.available || running} onClick={() => void model.act('refresh')}><RefreshCw size={16} aria-hidden="true" /></button>}
      <DropdownMenu>
        <DropdownMenuTrigger asChild><button type="button" className="btn btn--ghost btn--icon" aria-label="Opciones de progreso">
          <MoreHorizontal size={18} aria-hidden="true" />
        </button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top">
          <DropdownMenuItem role="menuitemcheckbox" aria-checked={model.shown} onSelect={model.setShown}>Mostrar progreso en Chat</DropdownMenuItem>
          {desktop && <DropdownMenuItem role="menuitemcheckbox" aria-checked={model.collapsed} onSelect={model.toggleCollapsed}>
            Contraer por defecto
          </DropdownMenuItem>}
          {model.card && model.canClear && <DropdownMenuItem disabled={!model.available} onSelect={() => void model.act('clear')}>
            <Trash2 size={16} aria-hidden="true" /> Borrar progreso guardado
          </DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  </div>;
}

export function ChatProgressPill({ model, running, open }: {
  model: ChatProgressModel; running: boolean; open?: (source: HTMLButtonElement) => void;
}) {
  const [chosen, setChosen] = useState<boolean>();
  const expanded = chosen ?? !model.collapsed;
  const card = model.card;
  if (!card || !model.showInline) return null;
  const { label, completion, position } = progressSummary(card);
  const finished = Boolean(card.steps?.length && card.steps.every(step => step.status === 'completed'));
  const Activity = running ? LoaderCircle : finished ? Check : Clock3;
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return <div className="chat-session-progress" data-compact={Boolean(open)} data-expanded={!open && expanded}>
    <div className="chat-session-progress__pill">
      <button type="button" className="chat-session-progress__trigger" aria-label="Progreso de la tarea"
        aria-haspopup={open ? 'dialog' : undefined} title={label}
        aria-expanded={open ? undefined : expanded} onClick={event => open ? open(event.currentTarget) : setChosen(!expanded)}>
        {open ? <span className="chat-session-progress__glyph" aria-hidden="true">
          <ListChecks size={16} /><Activity size={9} data-status={running ? 'running' : finished ? 'completed' : 'waiting'} />
        </span> : !expanded && <ListChecks size={16} aria-hidden="true" />}
        <span className="chat-session-progress__label" title={label}>{expanded && !open ? 'Progreso de la tarea' : label}</span>
        {open && completion && <small>{completion}</small>}
        {!open && <>{!expanded && position && <small>{position.replaceAll(' ', '')}</small>}<Chevron size={15} aria-hidden="true" /></>}
      </button>
      {!open && <button type="button" className="btn btn--ghost btn--icon" aria-label="Ocultar progreso de esta tarea" onClick={model.hide}><X size={15} aria-hidden="true" /></button>}
    </div>
    {expanded && !open && <ChatProgressDetails model={model} running={running} />}
  </div>;
}
