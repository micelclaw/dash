import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { applyLocalSpeech, readLocalSpeechSettings, requestLocalSpeechPreview, type LocalSpeechSettings as SpeechPlacement } from '@/services/voice.service';

function SpeechPreview() {
  const [url, setUrl] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    const audio = player.current;
    return () => {
      audio?.pause();
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);

  async function prepare() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setWorking(true);
    setUrl(null);
    setError('');
    try {
      const audio = await requestLocalSpeechPreview(controller.signal);
      if (!controller.signal.aborted) setUrl(URL.createObjectURL(audio));
    } catch {
      if (!controller.signal.aborted) setError('El motor local no pudo preparar la muestra.');
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setWorking(false);
    }
  }

  function stop() {
    request.current?.abort();
    request.current = null;
    player.current?.pause();
    setWorking(false);
    setUrl(null);
  }

  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" disabled={working} onClick={() => void prepare()}>Probar lectura</Button>
      {(working || url) && <Button size="sm" variant="ghost" onClick={stop}>{working ? 'Cancelar prueba' : 'Detener muestra'}</Button>}
    </div>
    {working && <p role="status">Preparando muestra local…</p>}
    {url && <audio ref={player} src={url} controls aria-label="Muestra de lectura local" className="w-full"
      onError={() => setError('El navegador no pudo reproducir la muestra.')} />}
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function LocalSpeechSettings({ resourceReady }: { resourceReady: boolean }) {
  const [settings, setSettings] = useState<SpeechPlacement | null>(null);
  const [pending, setPending] = useState(false);
  const [reading, setReading] = useState(true);
  const [error, setError] = useState('');
  const [generation, setGeneration] = useState(0);
  const lifetime = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void readLocalSpeechSettings(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setSettings(result);
      setReading(false);
    }, () => {
      if (controller.signal.aborted) return;
      setSettings(null);
      setError('No se pudo leer el estado actual de la lectura.');
      setReading(false);
    });
    return () => controller.abort();
  }, [generation]);

  function reload() {
    setReading(true);
    setGeneration(value => value + 1);
  }
  async function apply() {
    const controller = lifetime.current;
    if (pending || reading || !controller || controller.signal.aborted || !resourceReady
      || !settings?.announced || settings.conflict || settings.selected) return;
    setPending(true);
    setError('');
    try {
      await applyLocalSpeech(settings.revision);
    } catch {
      if (!controller.signal.aborted) setError('No se confirmó el cambio. Comprueba el estado antes de volver a aplicarlo.');
    } finally {
      if (!controller.signal.aborted) {
        setPending(false);
        reload();
      }
    }
  }

  if (reading) return <p role="status">Leyendo configuración de lectura…</p>;
  return <div className="space-y-2">
    {error && <p role="alert">{error}</p>}
    {settings && <p role="status">{
      settings.conflict ? 'La definición reservada de voz requiere revisión.'
        : settings.available ? 'Perfil local efectivo en Gateway.'
          : settings.selected ? 'Perfil guardado. Disponibilidad aún sin confirmar.'
            : !settings.announced ? 'Gateway aún no anuncia el proveedor local de lectura.'
              : !resourceReady ? 'El motor local aún no confirma la voz del perfil.'
                : 'Perfil local listo para seleccionar como lectura de la instalación.'
    }</p>}
    <div className="flex flex-wrap gap-2">
      {settings?.announced && resourceReady && !settings.selected && !settings.conflict && (
        <Button size="sm" disabled={pending} onClick={() => void apply()}>
          {pending ? 'Aplicando perfil…' : 'Aplicar perfil de lectura'}
        </Button>
      )}
      {!settings?.available && <Button size="sm" variant="outline" disabled={pending} onClick={() => {
        setError('');
        reload();
      }}>Releer configuración</Button>}
    </div>
    {settings?.available && <SpeechPreview />}
  </div>;
}
