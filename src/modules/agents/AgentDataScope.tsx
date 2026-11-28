import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/services/api';

type AccessMode = 'standard' | 'restricted';
async function readMode(agentId: string, signal: AbortSignal): Promise<AccessMode> {
  const response = await api.get<{data:{access_mode?:AccessMode}}>(`/managed-agents/${agentId}`,undefined,{signal});
  const mode = response.data.access_mode;
  if (mode !== 'standard' && mode !== 'restricted') throw new Error('Alcance de datos sin comprobar.');
  return mode;
}

export function AgentDataScope({agentId,onChanged}: {agentId:string;onChanged?:()=>void}) {
  const [mode,setMode] = useState<AccessMode | null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState<string | null>(null);
  const [notice,setNotice] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    const initial = new AbortController();
    request.current = initial;
    void readMode(agentId,initial.signal).then(value => {
      if (!initial.signal.aborted) setMode(value);
    }).catch(cause => {
      if (!initial.signal.aborted) setError(cause instanceof Error ? cause.message : 'No se pudo leer el alcance.');
    }).finally(() => {
      if (request.current === initial) request.current = null;
    });
    return () => request.current?.abort();
  },[agentId]);

  const change = async (selected:AccessMode) => {
    if (!mode || selected===mode || request.current) return;
    const active = new AbortController();
    request.current = active;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      let interrupted: unknown;
      try {
        await api.patch(`/managed-agents/${agentId}`,{access_mode:selected},{signal:active.signal,timeout:150_000});
      } catch (cause) {
        if (active.signal.aborted || cause instanceof ApiError && cause.status && cause.status < 500) throw cause;
        interrupted = cause;
      }
      const observed = await readMode(agentId,active.signal);
      if (active.signal.aborted) return;
      setMode(observed);
      if (observed !== selected) throw interrupted ?? new Error('No se pudo confirmar el alcance guardado.');
      setNotice('Alcance guardado');
      onChanged?.();
    } catch (cause) {
      if (!active.signal.aborted) setError(cause instanceof Error ? cause.message : 'No se pudo confirmar el alcance.');
    } finally {
      if (!active.signal.aborted) setBusy(false);
      if (request.current === active) request.current = null;
    }
  };

  return <section aria-label="Alcance de datos" aria-busy={busy} className="rounded border border-[var(--border)] bg-[var(--surface)] p-3 text-xs">
    <label className="flex flex-wrap items-center gap-2 font-semibold">
      Alcance de datos
      <select aria-label="Alcance de datos del agente" value={mode ?? ''} disabled={busy || mode === null}
        onChange={event => void change(event.target.value as AccessMode)}
        className="rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-[var(--text)] disabled:opacity-50">
        {mode === null && <option value="">Sin comprobar</option>}
        <option value="standard">Standard · datos del propietario</option>
        <option value="restricted">Restricted · apps asignadas</option>
      </select>
    </label>
    <p className="mt-1 text-[var(--text-muted)]">Restricted bloquea Intelligence System, incluida la búsqueda. Los permisos de cada app se gestionan por separado.</p>
    {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
    {notice && <p role="status" className="text-emerald-400">{notice}</p>}
  </section>;
}
