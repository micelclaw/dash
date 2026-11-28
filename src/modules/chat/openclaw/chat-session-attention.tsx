/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · session-attention.ts, app-sidebar-session-tree.ts and chat-subagent-wait.ts.
 */
import { useEffect, useState } from 'react';
import { CircleAlert, Flag, Hand, Hourglass, KeyRound, Lock, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { nativeGatewaySessionHref } from '@/modules/gateway/tabs/native-gateway-navigation';
import type { NativeSessionAttention } from '@/services/openclaw-react-chat.service';

const icons = { hand: Hand, key: KeyRound, alert: TriangleAlert, flag: Flag, lock: Lock, hourglass: Hourglass };

export function useAttentionClock(notices: readonly (NativeSessionAttention | undefined | null)[]) {
  const [now, setNow] = useState(() => Date.now());
  const expiry = notices.reduce((next, notice) => notice?.kind === 'agent' && notice.expiresAt > now
    ? Math.min(next, notice.expiresAt) : next, Infinity);
  useEffect(() => {
    if (!Number.isFinite(expiry)) return;
    const task = window.setTimeout(() => setNow(Date.now()), Math.max(1, Math.min(2 ** 31 - 1, expiry - Date.now())));
    return () => window.clearTimeout(task);
  }, [expiry, now]);
  return now;
}

export function isCurrentAttention(value: NativeSessionAttention | undefined | null, now: number): value is NativeSessionAttention {
  return Boolean(value && (value.kind === 'failure' || value.expiresAt > now));
}

function attentionTitle(notice: NativeSessionAttention) {
  if (notice.kind === 'agent') return notice.childLabel ? `${notice.childLabel} necesita atención` : 'El agente necesita atención';
  if (notice.childLabel) return notice.status === 'timeout' ? `${notice.childLabel} agotó el tiempo de ejecución` : `Falló la ejecución de ${notice.childLabel}`;
  return notice.status === 'timeout' ? 'La ejecución agotó el tiempo disponible' : 'Falló la ejecución';
}

export function ChatSessionAttentionBadge({ notice }: { notice: NativeSessionAttention }) {
  const Icon = notice.kind === 'agent' ? icons[notice.icon] ?? TriangleAlert : CircleAlert;
  const label = notice.child ? 'Aviso de una ejecución hija' : attentionTitle(notice);
  return <span role="img" aria-label={label} title={notice.detail || label}
    className={`inline-flex shrink-0 self-center ${notice.kind === 'failure' ? 'text-[var(--error)]' : 'text-[var(--amber)]'}`}>
    <Icon size={14} aria-hidden="true" />
  </span>;
}

export function ChatSessionNotices({ session, child }: { session?: NativeSessionAttention; child?: NativeSessionAttention | null }) {
  const now = useAttentionClock([session, child]);
  const list = [session, child].filter(notice => isCurrentAttention(notice, now));
  if (!list.length) return null;
  return <div className="grid gap-1 px-3 py-1">
    {list.map((notice, index) => {
      const Icon = notice.kind === 'agent' ? icons[notice.icon] ?? TriangleAlert : CircleAlert;
      return <div key={`${notice.source?.sessionId ?? 'session'}:${index}`} role={notice.kind === 'failure' ? 'alert' : 'status'}
        className="flex min-w-0 items-start gap-2 rounded-md border border-border bg-muted px-3 py-2 text-xs text-foreground">
        <Icon size={15} aria-hidden="true" className={notice.kind === 'failure' ? 'shrink-0 text-[var(--error)]' : 'shrink-0 text-[var(--amber)]'} />
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <p className="font-medium">{attentionTitle(notice)}</p>
          {notice.detail && <p className="text-muted-foreground">{notice.detail}</p>}
          {notice.source && <Link className="underline underline-offset-2" to={nativeGatewaySessionHref({
            session_key: notice.source.key, session_id: notice.source.sessionId,
          }, true)}>Ver ejecución en Sesiones</Link>}
        </div>
      </div>;
    })}
  </div>;
}
