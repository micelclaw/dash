import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  readLocalDictationSettings, saveLocalDictationLanguage, type DictationLanguage, type LocalDictationSettings,
} from '@/services/voice.service';

export function LocalDictationLanguage({ resourceReady }: { resourceReady: boolean }) {
  const [state, setState] = useState<LocalDictationSettings | null>(null);
  const [language, setLanguage] = useState<DictationLanguage | ''>('');
  const [reading, setReading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [readGeneration, setReadGeneration] = useState(0);
  const lifetime = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void readLocalDictationSettings(controller.signal).then(snapshot => {
      if (controller.signal.aborted) return;
      setState(snapshot);
      setLanguage(snapshot.language ?? (!snapshot.selected || !snapshot.enabled ? 'es' : ''));
      setReading(false);
    }, () => {
      if (controller.signal.aborted) return;
      setState(null);
      setError('No se pudo comprobar la configuración actual de Dictado.');
      setReading(false);
    });
    return () => controller.abort();
  }, [readGeneration]);

  function reload() {
    setReading(true);
    setReadGeneration(value => value + 1);
  }

  const needsSelection = state !== null && (!state.selected || !state.enabled);

  async function apply() {
    const controller = lifetime.current;
    if (!controller || controller.signal.aborted || !state || !language || pending || reading
      || (needsSelection && !resourceReady)) return;
    setPending(true);
    setError('');
    try {
      await saveLocalDictationLanguage(state.revision, language, needsSelection);
    } catch {
      if (!controller.signal.aborted) setError('No se confirmó el cambio. Comprueba el valor guardado antes de volver a aplicar.');
    } finally {
      if (!controller.signal.aborted) {
        setPending(false);
        reload();
      }
    }
  }

  if (reading) return <p role="status">Leyendo configuración de Dictado…</p>;
  return <div className="space-y-2">
    {error && <p role="alert">{error}</p>}
    {!state ? <Button variant="outline" size="sm" onClick={() => { setError(''); reload(); }}>Releer configuración</Button>
      : <>
          {needsSelection && !resourceReady && <p>Prepara Whisper antes de aplicar el perfil de dictado.</p>}
          <label className="block space-y-1">
            <span className="block font-medium">Idioma del dictado</span>
            <select value={language} disabled={pending} onChange={event => {
              const next = event.currentTarget.value;
              if (next === 'es' || next === 'en') setLanguage(next);
            }} className="w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--card)] p-2 text-[var(--text)]">
              {!language && <option disabled value="">Otro idioma o automático</option>}
              <option value="es">Español</option>
              <option value="en">Inglés</option>
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={pending || !language
              || (needsSelection ? !resourceReady : state.language === language)} onClick={() => void apply()}>
              {pending ? 'Aplicando cambios…' : needsSelection ? 'Aplicar perfil local' : 'Aplicar idioma'}
            </Button>
            {!state.applied && <Button variant="outline" size="sm" disabled={pending} onClick={() => { setError(''); reload(); }}>
              Releer configuración
            </Button>}
          </div>
          <p role="status">{needsSelection ? 'El perfil local todavía no está seleccionado y habilitado.'
            : state.applied ? 'Revisión de configuración aplicada en Gateway.' : 'Aplicación en Gateway aún sin confirmar.'}</p>
        </>}
  </div>;
}
