import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { readVoiceInput, rememberVoiceInput, voiceInputConstraints } from '@/lib/voice-input';

const permissionError = (error: unknown) => {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return 'El navegador denegó el permiso del micrófono.';
    if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') {
      return 'La entrada elegida no está disponible. Selecciona otra entrada.';
    }
    if (error.name === 'NotReadableError') return 'No se pudo abrir la entrada elegida.';
  }
  return 'No se pudo comprobar el micrófono.';
};

export function VoiceInputPicker({ actorId }: { actorId: string }) {
  const media = navigator.mediaDevices;
  const [selected, setSelected] = useState(() => readVoiceInput(actorId));
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [revision, setRevision] = useState(0);
  const check = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!media?.enumerateDevices) return;
    let current = true;
    const refresh = async () => {
      try {
        const list = await media.enumerateDevices();
        if (current) setDevices(list.filter(device => device.kind === 'audioinput' && device.deviceId
          && device.deviceId !== 'default' && device.deviceId !== 'communications'));
      } catch {
        if (current) setDevices([]);
      }
    };
    void refresh();
    media.addEventListener('devicechange', refresh);
    return () => {
      current = false;
      media.removeEventListener('devicechange', refresh);
    };
  }, [media, revision]);
  useEffect(() => () => check.current?.abort(), []);

  async function checkInput() {
    if (!media?.getUserMedia || check.current) return;
    const controller = new AbortController();
    check.current = controller;
    setMessage(null);
    setChecking(true);
    try {
      const stream = await media.getUserMedia({ audio: voiceInputConstraints(selected) });
      stream.getTracks().forEach(track => track.stop());
      if (controller.signal.aborted) return;
      setRevision(value => value + 1);
      setMessage({ error: false, text: 'Entrada comprobada.' });
    } catch (error) {
      if (!controller.signal.aborted) setMessage({ error: true, text: permissionError(error) });
    } finally {
      if (check.current === controller) check.current = null;
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  if (!media?.getUserMedia) return <p>Este navegador no permite acceder al micrófono.</p>;
  const selectedMissing = Boolean(selected && !devices.some(device => device.deviceId === selected));
  return <div className="space-y-2">
    <label className="block space-y-1">
      <span className="block font-medium">Entrada de micrófono</span>
      <select value={selected} disabled={checking}
        className="w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--card)] p-2 text-[var(--text)]"
        onChange={event => {
          const next = event.currentTarget.value;
          if (!rememberVoiceInput(actorId, next)) {
            setMessage({ error: true, text: 'El navegador no pudo guardar la entrada.' });
            return;
          }
          setSelected(next);
          setMessage(null);
        }}>
        <option value="">Predeterminada del sistema</option>
        {selectedMissing && <option value={selected} disabled>Entrada guardada sin detectar</option>}
        {devices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>
          {device.label || `Micrófono ${index + 1}`}
        </option>)}
      </select>
    </label>
    <Button variant="outline" size="sm" disabled={checking} onClick={() => void checkInput()}>
      {checking ? 'Comprobando entrada' : 'Comprobar entrada'}
    </Button>
    {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
  </div>;
}
