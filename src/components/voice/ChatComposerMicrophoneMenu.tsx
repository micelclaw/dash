/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-composer-microphone-menu.tsx and composer-microphone-picker.ts.
 */
import { useEffect, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, Mic, Settings, Waves } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { readVoiceInput, rememberVoiceInput } from '@/lib/voice-input';
import { readDraftDictationStatus, readLocalRealtimeStatus, readPersonalDictationStatus, type LocalRealtimeStatus } from '@/services/voice.service';

type Device = { deviceId: string; label: string };
type Devices = { items: Device[]; loading?: boolean; issue?: string; denied?: boolean };
type Capability = 'checking' | 'unknown' | 'unavailable' | 'ready';
type RealtimeCapability = LocalRealtimeStatus | 'checking';
const realtimeLabels: Record<RealtimeCapability, string> = {
  checking: 'Comprobando el perfil de voz…',
  configured: 'Perfil configurado. Al iniciar se comprobarán el acceso y el modelo de esta conversación.',
  not_configured: 'El perfil local de voz todavía no está configurado.',
  not_applied: 'La configuración de voz aún no está aplicada en Gateway.',
  relay_unreachable: 'El servicio de voz local no responde.',
  unavailable: 'No se pudo comprobar el servicio de voz.',
};
const initialDevices: Devices = { items: [], loading: true };

function useMicrophoneDevices(open: boolean) {
  const [devices, setDevices] = useState<Devices>(initialDevices);
  useEffect(() => {
    if (!open) return;
    const media = navigator.mediaDevices;
    const lifetime = new AbortController();
    let permission: PermissionStatus | undefined;
    let sequence = 0;
    const read = async () => {
      const request = ++sequence;
      const retain = (result: Devices) => {
        if (!lifetime.signal.aborted && request === sequence) setDevices(result);
      };
      if (!media?.enumerateDevices) {
        retain({ items: [], issue: 'El navegador no puede mostrar las entradas de micrófono.' });
        return;
      }
      try {
        const inputs = (await media.enumerateDevices()).filter(device => device.kind === 'audioinput');
        const unique = new Map<string, Device>();
        for (const item of inputs) {
          if (item.deviceId && item.deviceId !== 'default' && item.deviceId !== 'communications' && !unique.has(item.deviceId)) {
            unique.set(item.deviceId, { deviceId: item.deviceId, label: item.label || `Micrófono ${unique.size + 1}` });
          }
        }
        const denied = permission?.state === 'denied';
        const issue = denied ? 'El navegador bloqueó el micrófono. Revisa el permiso de este sitio.'
          : !inputs.length ? 'No se encontraron entradas de micrófono.'
          : !inputs.some(input => input.label) ? 'Los nombres de las entradas estarán disponibles cuando el navegador permita el micrófono.' : undefined;
        retain({ items: [...unique.values()], issue, denied });
      } catch {
        retain({ items: [], issue: 'No se pudieron consultar las entradas de micrófono.' });
      }
    };
    // Discovery stays passive. Only admitted captures may call getUserMedia.
    if (navigator.permissions) {
      void navigator.permissions.query({ name: 'microphone' as PermissionName }).then(result => {
        if (lifetime.signal.aborted) return;
        permission = result;
        result.addEventListener('change', read, { signal: lifetime.signal });
        void read();
      }).catch(() => undefined);
    }
    media?.addEventListener('devicechange', read, { signal: lifetime.signal });
    void read();
    return () => lifetime.abort();
  }, [open]);
  return devices;
}

export function ChatComposerMicrophoneMenu({ open, setOpen, actorId, conversationId, sessionId, draftAgent, disabled, active,
  holdEnabled, toggleHold, dictation, talk, realtime, configure, classicVoice }: {
  open: boolean;
  setOpen: (open: boolean) => void;
  actorId: string;
  conversationId: string | null;
  sessionId?: string;
  draftAgent?: string;
  disabled: boolean;
  active: boolean;
  holdEnabled: boolean;
  toggleHold?: () => void;
  dictation: () => void;
  talk?: () => void;
  realtime?: () => void;
  configure: () => void;
  classicVoice?: () => void;
}) {
  return <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
    <div className="chat-talk-input-picker" data-open={open || undefined}>
      <DropdownMenuTrigger className="chat-talk-input-picker__trigger" aria-label="Opciones del micrófono" title="Entrada de micrófono">
        <ChevronDown size={12} aria-hidden="true" />
      </DropdownMenuTrigger>
    </div>
    {/* Keep the interactive menu reachable above Sonner's fixed notification layer. */}
    <DropdownMenuContent side="top" align="end" aria-label="Opciones del micrófono" className="chat-talk-input-picker__menu"
      style={{ zIndex: 1_000_000_000 }}>
      {open && <MicrophoneMenuEntries {...{ actorId, conversationId, sessionId, draftAgent, disabled, active, holdEnabled, toggleHold, dictation, talk, realtime,
        configure, classicVoice }} />}
    </DropdownMenuContent>
  </DropdownMenu>;
}

function MicrophoneMenuEntries({ actorId, conversationId, sessionId, draftAgent, disabled, active, holdEnabled, toggleHold, dictation,
  talk, realtime, configure, classicVoice }: Omit<Parameters<typeof ChatComposerMicrophoneMenu>[0], 'open' | 'setOpen'>) {
  const { items, issue, loading, denied } = useMicrophoneDevices(true);
  const [selected, setSelected] = useState(() => readVoiceInput(actorId));
  const [problem, setProblem] = useState<string>();
  const supportsRealtime = Boolean(realtime);
  const [voice, setVoice] = useState<RealtimeCapability>('checking');
  const [transcription, setTranscription] = useState<Capability>(() => draftAgent || conversationId && sessionId ? 'checking' : 'unknown');
  useEffect(() => {
    const controller = new AbortController();
    const record = <T,>(fn: (status: T) => void, status: T) => {
      if (!controller.signal.aborted) fn(status);
    };
    void Promise.resolve().then(() => {
      if (controller.signal.aborted) return;
      if (draftAgent) {
        void readDraftDictationStatus(draftAgent, controller.signal)
          .then(state => record(setTranscription, state)).catch(() => record(setTranscription, 'unknown'));
      } else if (conversationId && sessionId) {
        void readPersonalDictationStatus(conversationId, sessionId, controller.signal)
          .then(state => record(setTranscription, state)).catch(() => record(setTranscription, 'unknown'));
      }
      if (supportsRealtime) {
        void readLocalRealtimeStatus(controller.signal).then(state => record(setVoice, state))
          .catch(() => record(setVoice, 'unavailable'));
      }
    });
    return () => controller.abort();
  }, [conversationId, sessionId, draftAgent, supportsRealtime]);
  const options = [{ deviceId: '', label: 'Predeterminada del sistema' }, ...items];
  const capabilityLabel = (state: Capability) => state === 'checking' ? 'Comprobando disponibilidad…'
    : state === 'unavailable' ? (draftAgent ? 'Aún no disponible en un borrador nuevo.' : 'El perfil local aún no está preparado.')
      : 'No se pudo comprobar la disponibilidad.';
  const realtimeUnavailable = voice === 'not_configured' || voice === 'not_applied' || voice === 'relay_unreachable';
  return <>
    <div className="chat-talk-input-picker__heading">Entrada de micrófono</div>
    {!denied && options.map(option => <DropdownMenuItem key={option.deviceId} className="chat-talk-input-picker__item"
      role="menuitemradio" aria-checked={option.deviceId === selected} onSelect={event => {
        if (!rememberVoiceInput(actorId, option.deviceId)) {
          event.preventDefault();
          setProblem('El navegador no pudo guardar la entrada.');
          return;
        }
        setSelected(option.deviceId);
      }}>
      <Mic size={14} aria-hidden="true" />
      <span className="chat-talk-input-picker__label">{option.label}</span>
      {option.deviceId === selected && <Check size={14} aria-hidden="true" />}
    </DropdownMenuItem>)}
    {selected && !loading && !items.some(item => item.deviceId === selected) &&
      <p className="chat-talk-input-picker__notice" role="status">Entrada guardada sin detectar.</p>}
    {(loading || issue || active) && <p className="chat-talk-input-picker__notice" data-warning={denied || undefined} role="status">{loading ? 'Consultando entradas…' :
      issue ?? 'La entrada elegida se usará en la próxima sesión.'}</p>}
    {problem && <p className="chat-talk-input-picker__notice" role="alert">{problem}</p>}
    <DropdownMenuSeparator />
    {realtime && (voice === 'configured' ? <p role="status" className="chat-talk-input-picker__notice">{realtimeLabels.configured}</p>
      : <DropdownMenuItem className="chat-talk-input-picker__capability" onSelect={configure}>
        <span><strong>{realtimeUnavailable && <AlertTriangle size={12} aria-hidden="true" />}Toca para hablar</strong>
          <small>{realtimeLabels[voice]}</small></span><span className="chat-talk-input-picker__settings"><Settings size={12} aria-hidden="true" /> Configurar</span>
      </DropdownMenuItem>)}
    {transcription !== 'ready' && <DropdownMenuItem className="chat-talk-input-picker__capability" onSelect={configure}>
      <span><strong>{transcription === 'unavailable' && <AlertTriangle size={12} aria-hidden="true" />}Dictado</strong>
        <small>{capabilityLabel(transcription)}</small></span><span className="chat-talk-input-picker__settings"><Settings size={12} aria-hidden="true" /> Configurar</span>
    </DropdownMenuItem>}
    <DropdownMenuItem disabled={disabled || active || transcription === 'unavailable'} onSelect={dictation}>
      <Mic size={14} aria-hidden="true" />Dictar al borrador
    </DropdownMenuItem>
    {talk && <DropdownMenuItem disabled={disabled || active} onSelect={talk}><Waves size={14} aria-hidden="true" />Conversación por turnos</DropdownMenuItem>}
    {realtime && <DropdownMenuItem disabled={disabled || active || realtimeUnavailable} onSelect={realtime}><Waves size={14} aria-hidden="true" />En tiempo real</DropdownMenuItem>}
    {classicVoice && <DropdownMenuItem onSelect={classicVoice}>Conversación por voz clásica</DropdownMenuItem>}
    <DropdownMenuItem onSelect={configure}><Settings size={14} aria-hidden="true" />Configurar voz</DropdownMenuItem>
    {toggleHold && <DropdownMenuItem role="menuitemcheckbox" aria-checked={holdEnabled} className="chat-talk-input-picker__preference"
      onSelect={event => { event.preventDefault(); toggleHold(); }}>
      Mantener pulsado para dictar <span className="chat-talk-input-picker__switch" data-enabled={holdEnabled} aria-hidden="true" />
    </DropdownMenuItem>}
  </>;
}
