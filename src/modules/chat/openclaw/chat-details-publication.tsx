/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-github-publication-mobile.tsx and github-publication-owner.ts (options read).
 */
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '@/services/api';

const sharedReasons = {
  unavailable: 'Gateway no dispone de una credencial de GitHub utilizable.',
  changed: 'La cuenta compartida ha cambiado.',
  rate_limited: 'GitHub ha limitado las consultas.',
  unverified: 'No se ha podido verificar la cuenta compartida.',
  unsupported_workspace: 'Esta sesión no tiene un espacio de trabajo compatible con la publicación en GitHub.',
};
const receiptStatuses = {
  requested: 'Solicitada', publishing: 'Publicando', published: 'Publicada',
  needs_confirmation: 'Pendiente de confirmación', failed: 'Con error',
};
type PublicationOptions = {
  session_id: string;
  stale?: boolean;
  personal: { state: 'connected' | 'disconnected' | 'unavailable'; account: { login: string } | null;
    refreshState: 'available' | 'refreshing' | 'expired' | 'failed' | 'not_applicable' } | null;
  shared: { login: string } | null;
  sharedUnavailableReason?: keyof typeof sharedReasons;
  pendingPersonal: keyof typeof receiptStatuses | null;
  latestShared: keyof typeof receiptStatuses | null;
};

export function DetailsPublication({ conversationId, sessionId }: { conversationId: string; sessionId: string }) {
  const [revision, setRevision] = useState(0);
  const [read, setRead] = useState<{ revision: number; options?: PublicationOptions }>();
  useEffect(() => {
    const abort = new AbortController();
    void Promise.resolve().then(() => {
      abort.signal.throwIfAborted();
      return api.get<{ data: PublicationOptions }>(
        `/conversations/threads/${encodeURIComponent(conversationId)}/github-publication`,
        { session_id: sessionId }, { signal: abort.signal },
      );
    }).then(({ data }) => {
      if (data.session_id !== sessionId) throw new Error('La sesión de publicación ha cambiado.');
      if (!abort.signal.aborted) setRead({ revision, options: data });
    }).catch(() => { if (!abort.signal.aborted) setRead({ revision }); });
    return () => abort.abort();
  }, [conversationId, revision, sessionId]);
  const pending = read?.revision !== revision;
  const options = !pending ? read?.options : undefined;
  const personal = options?.personal;
  const accountAvailable = Boolean(options?.shared || personal?.state === 'connected' && personal.account);
  return <section className="chat-details-publication" aria-label="Publicación en GitHub" aria-busy={pending}>
    <div className="chat-details-publication__heading">
      <h3>Publicación</h3>
      <button type="button" className="chat-mobile-host__action" aria-label="Actualizar opciones de publicación"
        disabled={pending} onClick={() => setRevision(value => value + 1)}><RefreshCw size={16} aria-hidden="true" /></button>
    </div>
    {pending && <p role="status">Consultando las opciones de publicación…</p>}
    {!pending && !options && <p role="alert">No se pudieron consultar las opciones de publicación.</p>}
    {options && <>
      {options.stale && <p role="status">GitHub devolvió opciones guardadas. Actualiza antes de continuar.</p>}
      {(accountAvailable || options.pendingPersonal || options.latestShared) && <dl className="chat-details__facts">
        {personal?.account && <><dt>Cuenta personal</dt><dd>{personal.account.login}</dd></>}
        {personal?.refreshState === 'expired' && <><dt>Acceso personal</dt><dd>Caducado</dd></>}
        {options.shared && <><dt>Cuenta compartida</dt><dd>{options.shared.login}</dd></>}
        {options.pendingPersonal && <><dt>Publicación personal</dt><dd>{receiptStatuses[options.pendingPersonal]}</dd></>}
        {options.latestShared && <><dt>Publicación compartida</dt><dd>{receiptStatuses[options.latestShared]}</dd></>}
      </dl>}
      {!accountAvailable && !options.pendingPersonal && !options.latestShared && <>
        <p className="chat-details-publication__notice">{sharedReasons[options.sharedUnavailableReason ?? 'unavailable']}
          {personal?.state === 'disconnected' && ' La cuenta personal de GitHub tampoco está vinculada.'}</p>
        <button type="button" className="chat-details-publication__publish" disabled>Publicar solicitud</button>
      </>}
    </>}
  </section>;
}
