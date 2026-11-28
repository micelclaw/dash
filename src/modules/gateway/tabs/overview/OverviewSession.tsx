import { useEffect, useRef, useState } from 'react';
import { SectionHead } from './OverviewParts';
import type { GatewayOverviewData } from './use-gateway-overview';

export function OverviewSession({ ownerId, connection, validateSession }: Pick<GatewayOverviewData, 'connection' | 'validateSession'> & { ownerId: string }) {
  const { phase, url, sessionKey, connectionId } = connection;
  const storageKey = url ? `micelclaw:gateway:default-session:${JSON.stringify([ownerId, url])}` : undefined;
  const host = url ? new URL(url).host : undefined;
  const owner = useRef(0);
  const draftRef = useRef('');
  const [baseline, setBaseline] = useState('');
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [checkingSaved, setCheckingSaved] = useState(false);
  const dirty = draft.trim() !== baseline;

  useEffect(() => {
    if (!connectionId || !storageKey) return;
    const epoch = ++owner.current;
    const initial = sessionKey ?? '';
    let stored: string | null = null;
    try { stored = localStorage.getItem(storageKey); } catch { /* local storage is optional */ }
    setError('');
    setSaved(false);
    setSaving(false);
    setBaseline(initial);
    setDraft(initial);
    draftRef.current = initial;
    if (stored && stored !== initial) {
      setCheckingSaved(true);
      void validateSession(stored).then(key => {
        if (owner.current !== epoch) return;
        setBaseline(key);
        draftRef.current = key;
        setDraft(key);
      }).catch(() => {
        if (owner.current === epoch) setError('No se pudo recuperar la sesión guardada para este navegador.');
      }).finally(() => {
        if (owner.current === epoch) setCheckingSaved(false);
      });
    } else setCheckingSaved(false);
    return () => { owner.current++; };
  }, [connectionId, sessionKey, storageKey, validateSession]);

  async function save() {
    if (phase !== 'connected' || !storageKey || !dirty || !draft.trim()) return;
    const epoch = owner.current;
    const proposed = draft;
    setSaving(true);
    setError('');
    try {
      const validated = await validateSession(draft.trim());
      if (owner.current !== epoch || draftRef.current !== proposed) return;
      try { localStorage.setItem(storageKey, validated); }
      catch { throw new Error('Este navegador no permite guardar la sesión predeterminada.'); }
      setBaseline(validated);
      setDraft(validated);
      setSaved(true);
    } catch (cause) {
      if (owner.current === epoch) setError(cause instanceof Error ? cause.message : 'No se pudo guardar la sesión.');
    } finally {
      if (owner.current === epoch) setSaving(false);
    }
  }

  return <section className="session" aria-labelledby="overview-session-title">
    <SectionHead id="overview-session-title" title="Sesión" description={host ? `Para ${host} en este navegador.` : 'Para este navegador.'} />
    <div className="card">
      <form onSubmit={event => { event.preventDefault(); void save(); }}>
        <div className="card-row stack">
          <div className="row-label">
            <label htmlFor="overview-default-session">Sesión predeterminada</label>
            <span className="help">Guarda la sesión para abrirla en este navegador sin volver a configurarla.</span>
          </div>
          <div className="row-control">
            <input id="overview-default-session" value={phase === 'connected' ? draft : ''} autoComplete="off"
              placeholder={phase === 'connected' ? (checkingSaved ? 'Comprobando…' : 'Sin clave guardada') : 'No disponible'}
              spellCheck={false} maxLength={486} disabled={phase !== 'connected' || saving || checkingSaved}
              onChange={event => {
                draftRef.current = event.target.value;
                setDraft(event.target.value);
                setError('');
                setSaved(false);
              }} />
          </div>
        </div>
        {dirty && phase === 'connected' && <div className="feedback-row">
          <span>{saving ? 'Comprobando la sesión…' : 'Cambios sin guardar.'}</span>
          <div className="actions">
            <button className="btn" type="button" disabled={saving} onClick={() => {
              draftRef.current = baseline;
              setDraft(baseline);
              setError('');
              setSaved(false);
            }}>Descartar</button>
            <button className="btn primary" type="submit" disabled={saving || !draft.trim()}>Guardar</button>
          </div>
        </div>}
      </form>
      {saved && !dirty && phase === 'connected' && <div className="session-note" role="status">Sesión guardada en este navegador.</div>}
      {error && phase === 'connected' && <div className="session-note bad" role="status">{error}</div>}
    </div>
  </section>;
}
