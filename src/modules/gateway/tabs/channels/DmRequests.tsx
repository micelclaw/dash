import { useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { useAuthStore } from '@/stores/auth.store';
import { ChannelIcon } from './ChannelPresentation';
import { updateDmRequest, type PairingRequest, type PairingSnapshot } from './channel-api';

export type PairingFilter = { channel: string; accountId?: string };
const accountKey = (channel: string, account: string) => JSON.stringify([channel, account]);
const keyOf = (item: PairingRequest) => JSON.stringify([item.channel, item.account_id, item.request_id]);
const date = (value: string) => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('es-ES') : '—';

export function DmRequests({ owner, snapshot, loading, error, refresh, filter, onFilter }: {
  owner: string; snapshot?: PairingSnapshot; loading: boolean; error?: string;
  refresh: (options?: { invalidate: boolean }) => Promise<boolean>;
  filter: PairingFilter; onFilter: (filter: PairingFilter) => void;
}) {
  const [review, setReview] = useState<{ request: PairingRequest; action: 'approve' | 'dismiss' }>();
  const [notify, setNotify] = useState(false);
  const [commandOwner, setCommandOwner] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState<string>();
  const [resolved, setResolved] = useState<ReadonlySet<string>>(() => new Set());
  const pending = useRef(false);
  const channels = new Map((snapshot?.accounts ?? []).map(account => [account.channel, account.channel_label]));
  const accounts = snapshot?.accounts.filter(account => !filter.channel || account.channel === filter.channel) ?? [];
  const requests = snapshot?.requests.filter(entry => !resolved.has(keyOf(entry)) && (!filter.channel || entry.channel === filter.channel)
    && (!filter.accountId || entry.account_id === filter.accountId)) ?? [];
  const isCurrent = () => {
    const auth = useAuthStore.getState();
    return auth.logoutState === 'idle' && [auth.user?.id, auth.sessionGeneration, auth.user?.role].join(':') === owner;
  };
  const startReview = (request: PairingRequest, action: 'approve' | 'dismiss') => {
    setReview({ request, action });
    setNotify(false);
    setCommandOwner(false);
  };

  async function resolve() {
    if (!review || pending.current || resolved.has(keyOf(review.request)) ||
        !snapshot?.requests.some(current => keyOf(current) === keyOf(review.request))) return;
    pending.current = true;
    setBusy(true);
    try {
      const result = await updateDmRequest(review.action, review.request,
        review.action === 'approve' ? { notify: notify && review.request.notify_supported, owner: commandOwner && !snapshot.command_owner_configured } : undefined);
      if (!isCurrent() || result.request_id !== review.request.request_id) return;
      setResolved(previous => new Set(previous).add(keyOf(review.request)));
      setReview(undefined);
      if (result.notification === 'failed') toast.warning('Solicitud aprobada. No se pudo avisar al remitente.');
      else toast.success(review.action === 'approve' ? 'Solicitud aprobada.' : 'Solicitud descartada.');
      if (result.command_owner_bootstrap === 'unavailable') toast.warning('No se pudo configurar el propietario de comandos.');
      await refresh({ invalidate: true });
    } catch (cause) {
      if (isCurrent()) {
        setReview(undefined);
        setUnconfirmed(keyOf(review.request));
        toast.error(cause instanceof Error ? cause.message : 'No se pudo confirmar la resolución.');
        await refresh({ invalidate: true });
      }
    } finally {
      pending.current = false;
      if (isCurrent()) setBusy(false);
    }
  }

  return <section className="channel-section" id="channel-dm-requests">
    <header className="channel-section-head">
      <h2>Solicitudes de acceso a mensajes directos {snapshot && <span className="channel-count">{requests.length}</span>}</h2>
      <button type="button" className="channel-button icon" onClick={() => {
        void refresh({ invalidate: true }).then(read => { if (read) setUnconfirmed(undefined); });
      }} disabled={loading || busy} aria-label="Actualizar solicitudes"><RefreshCw size={15} /></button>
    </header>
    <p className="channel-muted">Revisa las solicitudes de vinculación de los remitentes desconocidos.</p>
    {error && <p className="channel-notice warn" role="status">{error}{snapshot && ' Se conserva la última lectura.'}</p>}
    <div className="channel-card">
      {snapshot && <div className="channel-filters">
        <label>Canal <select aria-label="Canal" value={filter.channel} onChange={event => onFilter({ channel: event.target.value })}>
          <option value="">Todos los canales</option>
          {Array.from(channels, ([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>Cuenta <select aria-label="Cuenta" value={filter.accountId && filter.channel ? accountKey(filter.channel, filter.accountId) : ''}
          onChange={event => {
            const account = accounts.find(entry => accountKey(entry.channel, entry.account_id) === event.target.value);
            onFilter(account ? { channel: account.channel, accountId: account.account_id } : { channel: filter.channel });
          }}>
          <option value="">Todas las cuentas</option>
          {accounts.map(entry => <option key={accountKey(entry.channel, entry.account_id)} value={accountKey(entry.channel, entry.account_id)}>
            {filter.channel ? '' : `${entry.channel_label} · `}{entry.account_label ?? entry.account_id}
          </option>)}
        </select></label>
      </div>}
      {!requests.length && <p className="channel-empty">{loading && !snapshot ? 'Consultando las solicitudes…'
        : snapshot ? 'No hay solicitudes pendientes para estos filtros.' : 'Solicitudes no disponibles.'}</p>}
      {requests.map(entry => {
        const key = keyOf(entry);
        const disabled = busy || !!error || unconfirmed === key;
        return <div className="channel-request" key={key}>
          <div className="channel-row">
            <ChannelIcon id={entry.channel} />
            <div className="channel-row-copy"><strong>{entry.sender_label}</strong>
              <small>{entry.channel_label} · {entry.account_label ?? entry.account_id} · Caduca {date(entry.expires_at)}</small>
            </div>
            <div className="channel-actions">
              <button className="channel-button" type="button" disabled={disabled || Date.parse(entry.expires_at) <= Date.now()}
                onClick={() => startReview(entry, 'approve')}>Aprobar</button>
              <button className="channel-button" type="button" disabled={disabled}
                onClick={() => startReview(entry, 'dismiss')}>Descartar</button>
            </div>
          </div>
          <details className="channel-request-details"><summary>Detalles de la solicitud</summary>
            <p>Remitente {entry.sender_id} · Creada {date(entry.created_at)} · Última actividad {date(entry.last_seen_at)}</p>
          </details>
        </div>;
      })}
      {review && <div className="channel-confirm" role="region" aria-label="Revisar solicitud">
        <strong>{review.action === 'approve' ? 'Aprobar' : 'Descartar'} la solicitud de {review.request.sender_label}</strong>
        {review.action === 'approve' && review.request.notify_supported && <label>
          <input type="checkbox" checked={notify} disabled={busy} onChange={event => setNotify(event.target.checked)} /> Avisar al remitente
        </label>}
        {review.action === 'approve' && !snapshot?.command_owner_configured && <label>
          <input type="checkbox" checked={commandOwner} disabled={busy} onChange={event => setCommandOwner(event.target.checked)} />
          Configurar este remitente como propietario de comandos
        </label>}
        <div className="channel-actions">
          <button type="button" className="channel-button" disabled={busy} onClick={() => setReview(undefined)}>Cancelar</button>
          <button type="button" className="channel-button primary" disabled={busy || !!error || !snapshot?.requests.some(entry => keyOf(entry) === keyOf(review.request))}
            onClick={() => void resolve()}>{busy ? 'Confirmando…' : 'Confirmar'}</button>
        </div>
      </div>}
    </div>
    {snapshot && <p className="channel-muted">Límite de {snapshot.limits.pending_per_account} por cuenta ·
      Caducidad {Math.round(snapshot.limits.ttl_ms / 60_000)} min</p>}
  </section>;
}
