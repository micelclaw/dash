/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-history-branches.ts, chat-pane-versions-menu.tsx and chat-session-versions-mobile.tsx.
 */
import { History, MoreHorizontal } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { switchChatSessionVersion, type ChatSessionVersions } from '@/services/openclaw-react-chat.service';
import { useAuthStore } from '@/stores/auth.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { invalidateSharedChatVersions, notifySharedChatHistory, sharedChatVersions } from './chat-history-registry';
import type { ChatSendScope } from './chat-send-contract';
import './chat-session-versions.css';

type Observation = { key: string; leaf?: string | null; version: number; data?: ChatSessionVersions; error?: true };

export function useChatSessionVersions(scope: ChatSendScope | undefined, leaf: string | null | undefined, presented: boolean, readOnly: boolean) {
  const { principal, conversationId, sessionId, sessionKey } = scope ?? {};
  const key = scope ? JSON.stringify([principal, conversationId, sessionKey, sessionId]) : undefined;
  const connected = useWebSocketStore(state => state.status === 'connected');
  const [observation, setObservation] = useState<Observation>();
  const [version, setVersion] = useState(0);
  const [write, setWrite] = useState<{ key: string; before: string; phase: 'pending' | 'unconfirmed' }>();
  const writeOwner = useRef<string | undefined>(undefined);
  const verification = useRef<{ key: string; version: number; before: string } | undefined>(undefined);
  const retry = () => {
    if (scope) invalidateSharedChatVersions(scope);
    setVersion(value => value + 1);
  };
  useEffect(() => {
    if (!connected || !key || !presented || !principal || !conversationId || !sessionId || !sessionKey) return;
    let retired = false;
    // The pane enables this only after committing the initial transcript.
    void sharedChatVersions({ principal, conversationId, sessionId, sessionKey }, leaf).then(result => {
      if (retired) return;
      setObservation(previous => {
        const known = new Map(result.branches.map(branch => [branch.leaf_entry_id, branch]));
        const retained = previous?.key === key ? previous.data?.branches.flatMap(branch => {
          const fresh = known.get(branch.leaf_entry_id);
          known.delete(branch.leaf_entry_id);
          return fresh ? [fresh] : [];
        }) ?? [] : [];
        return { key, leaf, version, data: { ...result, branches: [...retained, ...known.values()] } };
      });
      const check = verification.current;
      const activeBranches = result.branches.filter(branch => branch.active);
      if (check?.key === key && check.version === version && activeBranches.length === 1) {
        verification.current = undefined;
        setWrite(previous => previous?.key === key && previous.phase === 'unconfirmed' ? undefined : previous);
        if (activeBranches[0]!.leaf_entry_id !== check.before) {
          notifySharedChatHistory({ principal, conversationId }, 'reset');
        }
      }
    }, () => {
      if (!retired) setObservation(previous => ({
        key, leaf, version, error: true, data: previous?.key === key ? previous.data : undefined,
      }));
    });
    return () => { retired = true; };
  }, [connected, conversationId, key, leaf, presented, principal, sessionId, sessionKey, version]);
  const current = observation?.key === key ? observation : undefined;
  const phase = write?.key === key ? write?.phase : undefined;
  const loading = !current || current.leaf !== leaf || current.version !== version;
  const disabled = !connected || !current?.data?.can_switch || readOnly || loading || current.error === true || phase !== undefined;
  const active = current?.data?.branches.find(branch => branch.active)?.leaf_entry_id;
  const select = async (next: string) => {
    if (!key || !scope || disabled || !active || next === active || !presented || writeOwner.current === key ||
        !current?.data?.branches.some(branch => branch.leaf_entry_id === next)) return;
    const ownsScope = () => {
      const { user, sessionGeneration } = useAuthStore.getState();
      return `${user?.id}:${sessionGeneration}` === scope.principal &&
        !useChatWorkspaceStore.getState().byConversation[scope.conversationId]?.revoked;
    };
    if (!ownsScope()) return;
    writeOwner.current = key;
    setWrite({ key, before: active, phase: 'pending' });
    try {
      await switchChatSessionVersion(scope, active, next);
      if (!ownsScope()) return;
      notifySharedChatHistory(scope, 'reset');
      setWrite(previous => previous?.key === key ? undefined : previous);
      retry();
    } catch {
      if (ownsScope()) setWrite(previous => previous?.key === key ? { ...previous, phase: 'unconfirmed' } : previous);
    } finally {
      if (writeOwner.current === key) writeOwner.current = undefined;
    }
  };
  const check = () => {
    if (!scope || !key || loading || (verification.current?.key === key && verification.current.version > version)) return;
    if (write?.key === key && write.phase === 'unconfirmed') {
      verification.current = { key, version: version + 1, before: write.before };
    }
    retry();
  };
  return { branches: current?.data?.branches ?? [], loading, error: current?.error === true, phase, disabled, check, select };
}

export type ChatVersions = ReturnType<typeof useChatSessionVersions>;

const time = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
function relativeTime(value: string | undefined) {
  const timestamp = value && Date.parse(value);
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) return;
  const minutes = Math.round((timestamp - Date.now()) / 60_000);
  if (Math.abs(minutes) < 60) return time.format(minutes, 'minute');
  if (Math.abs(minutes) < 1440) return time.format(Math.round(minutes / 60), 'hour');
  return time.format(Math.round(minutes / 1440), 'day');
}

export function ChatVersionsBody({ model }: { model: ChatVersions }) {
  const noteId = useId();
  const message = model.phase === 'pending' ? 'Cambiando versión…' : model.phase === 'unconfirmed'
    ? 'El cambio no se pudo confirmar. Comprueba la versión activa.' : model.disabled && !model.loading && !model.error
      ? 'Cambiar de versión requiere permiso de administración en Gateway.' : undefined;
  const move = (event: KeyboardEvent<HTMLOListElement>) => {
    if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) return;
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]')];
    const index = items.findIndex(item => item === event.target);
    if (index < 0) return;
    event.preventDefault();
    const delta = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1;
    const next = items[(index + delta + items.length) % items.length];
    next?.focus();
    if (!model.disabled) next?.click();
  };
  return <div className="chat-session-versions">
    <p className="chat-session-versions__help">Versiones guardadas al retroceder o reparar la conversación. Aquí puedes volver a una versión anterior.</p>
    {message && <p id={noteId} className="chat-session-versions__note" role="status">{message}</p>}
    {model.loading && !model.branches.length && <p role="status">Consultando versiones…</p>}
    {model.error && <p role="alert">No se pudieron comprobar las versiones.</p>}
    {(model.error || model.phase === 'unconfirmed') && <button type="button" className="btn"
      aria-disabled={model.loading} onClick={model.check}>Volver a consultar</button>}
    {!model.loading && !model.error && !model.branches.length && <p>Esta sesión no tiene versiones guardadas.</p>}
    {model.branches.length > 0 && <ol className="chat-session-versions__list" role="radiogroup" aria-label="Versiones"
      aria-describedby={message ? noteId : undefined} aria-busy={model.loading} onKeyDown={move}>
      {model.branches.map((branch, index) => {
        const updated = !branch.active && relativeTime(branch.updated_at);
        return <li key={branch.leaf_entry_id} role="none">
          <button type="button" role="radio" aria-checked={branch.active} aria-disabled={model.disabled}
            tabIndex={branch.active || index === 0 && !model.branches.some(row => row.active) ? 0 : -1}
            onClick={() => void model.select(branch.leaf_entry_id)}>
            <span className="chat-session-versions__radio" aria-hidden="true" />
            <span className="chat-session-versions__copy"><strong>{branch.headline || 'Sin título'}</strong>
              <small>{branch.active && 'Versión actual · '}{branch.message_count} {branch.message_count === 1 ? 'mensaje' : 'mensajes'}
                {updated && ` · ${updated}`}</small></span>
            {!branch.active && <MoreHorizontal size={16} aria-hidden="true" />}
          </button>
        </li>;
      })}
    </ol>}
  </div>;
}

export function ChatVersionsMenu({ model }: { model: ChatVersions }) {
  if (model.branches.length < 2) return null;
  return <Popover>
    <PopoverTrigger asChild><button type="button" className="btn btn--ghost btn--icon" aria-label="Versiones" title="Versiones">
      <History size={16} aria-hidden="true" />
    </button></PopoverTrigger>
    <PopoverContent className="chat-session-versions__popover" align="start" aria-label="Versiones">
      <ChatVersionsBody model={model} />
    </PopoverContent>
  </Popover>;
}
