import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Brain, Loader2, Play } from 'lucide-react';
import { toast } from 'sonner';
import {
  getAgentDecisionModel,
  listDecisionModels,
  testAgentDecisionModel,
  updateAgentDecisionModel,
  DECISION_MODELS_CHANGED,
  type AgentDecisionModelState,
  type DecisionModelEntry,
} from '@/services/agents-admin.service';

const EXAMPLES = {
  choice: 'Necesito cambiar la fecha de una reunión con el equipo.',
  score: 'La pasarela de pagos falla desde las 08:00 y hay clientes sin poder pagar.',
  boolean: 'El proveedor pide confirmar hoy el cambio de dirección de entrega.',
};

export function AgentDecisionModel({ agentId }: { agentId: string }) {
  const activeAgent = useRef(agentId);
  const activeGeneration = useRef(0);
  activeAgent.current = agentId;
  const [state, setState] = useState<AgentDecisionModelState | null>(null);
  const [models, setModels] = useState<DecisionModelEntry[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [selection, setSelection] = useState('inherit');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testOpen, setTestOpen] = useState(false);
  const [text, setText] = useState(EXAMPLES.choice);
  const [testType, setTestType] = useState<'choice' | 'score' | 'boolean'>('choice');
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    activeGeneration.current++;
    setState(null); setResult(null); setSelection('inherit'); setLoadError(null);
    setSaving(false); setTesting(false); setTestOpen(false); setModels([]); setCatalogLoaded(false); setCatalogError(null);
    getAgentDecisionModel(agentId).then((next) => {
      if (!active) return;
      setState(next);
      setSelection(next.mode === 'model' ? `model:${next.model}` : next.mode);
    }).catch((error) => { if (active) setLoadError(error instanceof Error ? error.message : 'No se pudo cargar el modelo de decisión'); });
    listDecisionModels().then((catalog) => {
      if (!active) return;
      setModels(catalog.models ?? []);
      setCatalogLoaded(true);
      setCatalogError(null);
    }).catch((error) => { if (active) setCatalogError(error instanceof Error ? error.message : 'No se pudo cargar el catálogo'); });
    return () => { active = false; activeGeneration.current++; };
  }, [agentId]);

  useEffect(() => {
    let active = true;
    const refresh = (event: Event) => {
      const changedId = (event as CustomEvent<{ agentId?: string }>).detail?.agentId;
      if (changedId && changedId !== agentId) return;
      void Promise.all([getAgentDecisionModel(agentId), listDecisionModels()]).then(([next, catalog]) => {
        if (!active) return;
        // Refresh effective state; never discard an unsaved selector draft.
        setState(next); setModels(catalog.models ?? []); setCatalogLoaded(true); setCatalogError(null);
      }).catch(error => { if (active) setCatalogError(error instanceof Error ? error.message : 'No se pudo actualizar el catálogo'); });
    };
    window.addEventListener(DECISION_MODELS_CHANGED, refresh);
    return () => { active = false; window.removeEventListener(DECISION_MODELS_CHANGED, refresh); };
  }, [agentId]);

  const retryCatalog = async () => {
    setCatalogError(null);
    try {
      const catalog = await listDecisionModels();
      setModels(catalog.models ?? []);
      setCatalogLoaded(true);
    } catch (error) { setCatalogError(error instanceof Error ? error.message : 'No se pudo cargar el catálogo'); }
  };

  const refs = useMemo(() => new Set(models.map((model) => `${model.provider}/${model.id}`)), [models]);
  const savedUnavailable = state?.mode === 'model' && state.model && !refs.has(state.model) ? state.model : null;

  const save = async () => {
    const generation = activeGeneration.current;
    setSaving(true);
    try {
      const body = selection.startsWith('model:')
        ? { mode: 'model' as const, model: selection.slice(6) }
        : { mode: selection as 'inherit' | 'disabled' };
      const next = await updateAgentDecisionModel(agentId, body);
      if (activeAgent.current !== agentId || activeGeneration.current !== generation) return;
      setState(next);
      toast.success('Modelo de decisión guardado');
    } catch (error) { if (activeAgent.current === agentId && activeGeneration.current === generation) toast.error(error instanceof Error ? error.message : 'No se pudo guardar'); }
    finally { if (activeAgent.current === agentId && activeGeneration.current === generation) setSaving(false); }
  };

  const runTest = async () => {
    if (!text.trim() || !state?.effective_model || saving || testing) return;
    const generation = activeGeneration.current;
    setTesting(true); setResult(null);
    try {
      const next = await testAgentDecisionModel(agentId, {
        type: testType, text,
        criteria: testType === 'choice'
          ? { Calendario: 'Reuniones, fechas y agenda', Correo: 'Lectura y gestión de mensajes', Tareas: 'Seguimiento del trabajo' }
          : testType === 'score'
            ? ['No prioritario', 'Prioridad media', 'Urgente']
            : { true: 'Sí, requiere actuación', false: 'No requiere actuación' },
      });
      if (activeAgent.current !== agentId || activeGeneration.current !== generation) return;
      setResult(next);
    } catch (error) { if (activeAgent.current === agentId && activeGeneration.current === generation) toast.error(error instanceof Error ? error.message : 'La evaluación ha fallado'); }
    finally { if (activeAgent.current === agentId && activeGeneration.current === generation) setTesting(false); }
  };

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, border: '1px solid var(--border)', borderRadius: 10, background: 'var(--surface)' }}>
      <div>
        <div className="agent-section-heading">
          <strong className="flex items-center gap-1.5 text-[.82rem]"><Brain size={14} /> Modelo de decisión</strong>
          <details className="text-[.72rem] text-[var(--text-muted)]">
            <summary className="cursor-pointer text-[var(--amber)]">¿Cómo funciona?</summary>
            <p>Heredar usa el ajuste global. Desactivar lo inhabilita para este agente. La asistencia automática depende del runtime y puede enviar contexto al proveedor.</p>
          </details>
        </div>
        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 2 }}>Clasifica textos, puntúa prioridades o responde sí/no con criterios definidos.</div>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        <select aria-label="Modelo de decisión" value={selection} onChange={(event) => setSelection(event.target.value)} style={{ flex: '1 1 155px', minWidth: 0, background: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 7, padding: '4px 7px' }}>
          <option value="inherit">Heredar configuración global</option>
          <option value="disabled">Desactivado para este agente</option>
          {savedUnavailable && <option value={`model:${savedUnavailable}`}>{savedUnavailable} · {catalogLoaded ? 'No disponible' : 'Catálogo pendiente'}</option>}
          {models.map((model) => {
            const ref = `${model.provider}/${model.id}`;
            return <option key={ref} value={`model:${ref}`} disabled={model.availability === false}>{model.label ?? model.name ?? ref}{model.availability === false ? ' · No disponible' : ''}</option>;
          })}
        </select>
        <button disabled={saving || testing || !state} onClick={() => void save()} style={buttonStyle}>{saving ? <Loader2 size={14} className="animate-spin" /> : 'Guardar'}</button>
        <button disabled={!state?.effective_model} aria-expanded={testOpen} onClick={() => setTestOpen((value) => !value)} style={buttonStyle}><Play size={14} /> Probar</button>
      </div>
      <div className="agent-decision-status">
        <span>Efectivo: {state ? state.effective_model ?? 'Desactivado' : 'Sin comprobar'}</span>
        {state?.assistance && <>
          <span title="Herramienta de decisión nativa">
            {state.assistance.native_tool_available === true ? 'Tool nativa disponible' : state.assistance.native_tool_available === false ? 'Tool nativa no disponible' : 'Tool nativa sin comprobar'}
          </span>
          <span title="Asistencia automática">
            {state.assistance.effective === true ? 'Asistencia activa' : state.assistance.reason === 'disabled' ? 'Asistencia desactivada' : state.assistance.reason === 'decision-model-missing' ? 'Falta un modelo efectivo' : state.assistance.reason === 'unsupported-runtime' ? 'Runtime incompatible' : 'Compatibilidad pendiente'}
          </span>
        </>}
      </div>
      {state?.assistance?.configured && <p className="m-0 text-[.69rem] text-[var(--text-muted)]">
        La asistencia usa la petición y hasta dos intercambios recientes. Puede enviar contexto al proveedor y generar coste.
      </p>}
      {loadError && <p role="alert" style={{ fontSize: '0.72rem', color: 'var(--error)', margin: 0 }}>{loadError}</p>}
      {catalogError && <div role="status" style={{ fontSize: '0.72rem', color: 'var(--amber)' }}>Catálogo temporalmente no disponible. La selección guardada sigue visible. <button onClick={() => void retryCatalog()} style={buttonStyle}>Reintentar catálogo</button></div>}
      {testOpen && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
          {selection !== (state?.mode === 'model' ? `model:${state.model}` : state?.mode) && <div style={{ padding: 8, borderRadius: 6, background: 'color-mix(in srgb, var(--amber) 12%, transparent)', color: 'var(--amber)', fontSize: '0.72rem' }}>La prueba usa el modelo guardado; hay cambios sin guardar.</div>}
          <label style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>Modalidad
            <select value={testType} disabled={testing} onChange={(event) => {
              const next = event.target.value as typeof testType;
              if (text === EXAMPLES[testType]) setText(EXAMPLES[next]);
              setTestType(next);
              setResult(null);
            }} style={{ ...buttonStyle, marginLeft: 8 }}><option value="choice">Clasificación</option><option value="score">Puntuación</option><option value="boolean">Sí / no</option></select>
          </label>
          <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>{testType === 'choice' ? 'Calendario, Correo o Tareas' : testType === 'score' ? 'No prioritario → Prioridad media → Urgente' : 'Requiere actuación o no'}</span>
          <p className="m-0 text-[.68rem] text-[var(--text-muted)]">La prueba envía el texto al modelo efectivo y puede generar coste si es alojado.</p>
          <textarea aria-label="Texto de prueba" value={text} onChange={(event) => setText(event.target.value)} rows={3} style={{ resize: 'vertical', background: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 7, padding: 9 }} />
          <button disabled={testing || saving || !state?.effective_model || !text.trim()} onClick={() => void runTest()} style={{ ...buttonStyle, alignSelf: 'flex-start' }}>{testing ? <Loader2 size={14} className="animate-spin" /> : 'Evaluar'}</button>
          {result && <DecisionResult result={result} />}
        </div>
      )}
    </section>
  );
}

function DecisionResult({ result }: { result: Record<string, unknown> }) {
  const envelope = result.result && typeof result.result === 'object' ? result.result as Record<string, unknown> : result;
  const nested = envelope.result && typeof envelope.result === 'object' ? envelope.result as Record<string, unknown> : envelope;
  const answers = nested.answers && typeof nested.answers === 'object' ? nested.answers as Record<string, unknown> : {};
  const answer = answers.result && typeof answers.result === 'object' ? answers.result as Record<string, unknown> : {};
  const provenance = envelope.provenance && typeof envelope.provenance === 'object' ? envelope.provenance as Record<string, unknown> : {};
  const model = String(nested.model ?? provenance.provider_id ?? result.model ?? 'Modelo efectivo del agente');
  const duration = Number(result.duration_ms ?? nested.latency_ms ?? 0);
  const selected = answer.choice ?? answer.score;
  const probabilities = answer.probabilities && typeof answer.probabilities === 'object'
    ? Object.entries(answer.probabilities as Record<string, unknown>)
    : [];
  return <div style={{ display: 'grid', gap: 7, padding: 10, borderRadius: 7, background: 'var(--bg)', color: 'var(--text-dim)', fontSize: '0.72rem' }}>
    <strong style={{ color: 'var(--text)' }}>Resultado: {selected === undefined ? 'Respuesta recibida' : String(selected)}</strong>
    <span>Modelo: {model} · Duración: {duration ? `${duration} ms` : 'no informada'}</span>
    {probabilities.length > 0 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{probabilities.map(([key, value]) => <span key={key} style={{ padding: '3px 6px', border: '1px solid var(--border)', borderRadius: 5 }}>{key}: {typeof value === 'number' ? `${Math.round(value * 100)} %` : String(value)}</span>)}</div>}
    {typeof answer.probability_true === 'number' && <span>Probabilidad de “sí”: {Math.round(answer.probability_true * 100)} %</span>}
    <span>Las probabilidades son estimaciones: no garantizan acierto ni conceden permisos.</span>
    <details><summary style={{ cursor: 'pointer' }}>Respuesta técnica</summary><pre style={{ margin: '8px 0 0', overflow: 'auto', whiteSpace: 'pre-wrap' }}>{JSON.stringify(result, null, 2)}</pre></details>
  </div>;
}

const buttonStyle: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
  background: 'var(--surface-hover)', color: 'var(--text)', border: '1px solid var(--border)',
  borderRadius: 7, padding: '4px 8px', cursor: 'pointer', fontSize: '0.75rem', fontWeight: 600,
};
