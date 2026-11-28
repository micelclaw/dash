import { useCallback, useEffect, useRef, useState } from 'react';
import { assignWhatsAppAgent, readWhatsAppAgent, type WhatsAppAgentAssignment } from './channel-api';

export function WhatsAppAgent({ accountId }: { accountId: string }) {
  const [saved, setSaved] = useState<WhatsAppAgentAssignment>();
  const [choice, setChoice] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(true);
  const lifetime = useRef<AbortController | null>(null);
  const inFlight = useRef(false);

  const refresh = useCallback(async (signal: AbortSignal) => {
    const data = await readWhatsAppAgent(accountId, signal);
    if (signal.aborted) return;
    setSaved(data);
    setChoice(data.agent_id ?? '');
  }, [accountId]);

  const run = useCallback(async (assignment?: { id: string; revision: string }) => {
    const signal = lifetime.current?.signal;
    if (!signal || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (assignment) {
        const result = await assignWhatsAppAgent(accountId, assignment.id, assignment.revision, signal);
        if (signal.aborted) return;
        setMessage(result.changed ? 'Asignación guardada.' : 'El agente ya estaba asignado.');
      }
      await refresh(signal);
    } catch (error) {
      if (!signal.aborted) {
        setSaved(undefined);
        setMessage(error instanceof Error ? error.message : 'Gateway no confirmó la asignación.');
      }
    } finally {
      inFlight.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }, [accountId, refresh]);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void run();
    return () => { controller.abort(); inFlight.current = false; };
  }, [run]);

  return <section className="channel-section" aria-label="Agente de destino">
    <header className="channel-section-head"><h3>Agente de destino</h3>
      <button className="channel-button" type="button" disabled={busy} onClick={() => void run()}>Comprobar asignación</button>
    </header>
    {saved && <>
      <p>Agente guardado: <strong>{saved.agent_label}</strong>{saved.applied ? ' · Aplicado en Gateway' : ' · Pendiente de aplicar en Gateway'}</p>
      <label>Responder con <select value={choice} disabled={busy || !saved.options.length} onChange={event => setChoice(event.target.value)}>
        <option value="" disabled>Seleccionar agente</option>
        {saved.options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select></label>
      <button className="channel-button primary" type="button"
        disabled={busy || !saved.applied || !choice || choice === saved.agent_id}
        onClick={() => void run({ id: choice, revision: saved.revision })}>Guardar agente</button>
    </>}
    {message && <p role="status">{message}</p>}
    {busy && <p role="status">Consultando asignación…</p>}
  </section>;
}
