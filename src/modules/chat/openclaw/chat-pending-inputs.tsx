/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/pages/chat/chat-pending-inputs.ts, chat-system-notice.ts and components/chat-divider.tsx.
 */
import type { NativeChatPendingInput, NativeChatStartup } from '@/services/openclaw-react-chat.service';
import { stripInternalRuntimeContext } from './chat-display-text';
import { FramedMessageGroup } from './chat-message-group-view';
import { groupChatHistory } from './chat-thread-grouping';

export function projectPendingInputs(snapshot?: NativeChatStartup) {
  const visible = snapshot?.pending_inputs?.items ?? [];
  if (!visible.length || !snapshot) return visible;
  // Match only the persisted user-message receipt; identical text can be a distinct turn.
  const recorded = new Set<string>();
  for (const message of snapshot.history.messages) {
    if (!message || typeof message !== 'object') continue;
    const row = message as { role?: unknown; idempotencyKey?: unknown; __openclaw?: { idempotencyKey?: unknown } };
    const receipt = row.__openclaw?.idempotencyKey ?? row.idempotencyKey;
    if (row.role === 'user' && typeof receipt === 'string') recorded.add(receipt);
  }
  return visible.filter(item => !item.run_id || (!recorded.has(item.run_id) && !recorded.has(`${item.run_id}:user`)))
    .toSorted((left, right) => left.accepted_at - right.accepted_at);
}

function describe(input: NativeChatPendingInput) {
  return stripInternalRuntimeContext(input.text).trim() || 'Mensaje sin texto';
}

export function ChatPendingInputNotice({ item, dismiss, disabled }: { item: NativeChatPendingInput; dismiss?: () => void; disabled: boolean }) {
  const [group] = groupChatHistory([{ role: 'user', content: describe(item), senderLabel: item.sender_label, timestamp: item.accepted_at }]);
  return <section data-state={item.state} aria-label="Mensaje retenido">
    {group && <FramedMessageGroup group={group} />}
    {item.state === 'cancelled' && <div className="chat-notice">
      <div className="chat-notice__body">El mensaje se canceló antes de que el agente lo procesara. Puedes copiarlo y volver a enviarlo.</div>
      {dismiss && <div className="chat-notice__actions">
        <button type="button" className="btn btn--sm" disabled={disabled} onClick={dismiss}>Ocultar mensaje cancelado</button>
      </div>}
    </div>}
  </section>;
}

export function ChatPendingQueue({ items }: { items: readonly NativeChatPendingInput[] }) {
  const queued = items.filter(item => item.state === 'queued' && item.queued && item.run_id);
  if (!queued.length) return null;
  return <section className="agent-chat__queue" aria-label="Cola en Gateway">
    <header>Cola en Gateway</header>
    <ol>{queued.map(item => <li key={item.id}><span className="agent-chat__queue-text">{describe(item)}</span></li>)}</ol>
  </section>;
}
