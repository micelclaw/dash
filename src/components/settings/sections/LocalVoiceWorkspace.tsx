import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { AudioLines, ChevronDown, ChevronRight, Mic, Radio, RefreshCw, Volume2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { VoiceInputPicker } from '@/components/voice/VoiceInputPicker';
import {
  loadVoiceWhisper, prepareVoiceModel, readLocalRealtimeStatus, readVoiceResources,
  type LocalRealtimeStatus, type SpeachesModel, type VoiceResources,
} from '@/services/voice.service';
import { useAuthStore } from '@/stores/auth.store';
import { LocalDictationLanguage } from './LocalDictationLanguage';
import { LocalSpeechSettings } from './LocalSpeechSettings';

const capabilities = {
  dictation: { icon: Mic, title: 'Dictado', description: 'Convierte voz en texto para el borrador.' },
  speech: { icon: Volume2, title: 'Lectura en voz alta', description: 'Reproduce el texto de un mensaje.' },
  conversation: { icon: AudioLines, title: 'Conversación', description: 'Habla con el agente por turnos o en tiempo real.' },
  activation: { icon: Radio, title: 'Activación', description: 'Controla cómo empieza la captura de voz.' },
};
type Capability = keyof typeof capabilities;
type Pane = Capability | 'resources';
type ResourceResult = VoiceResources | { state: 'loading' | 'request_failed' | 'restricted' };

const resourceLabels: Record<ResourceResult['state'], string> = {
  loading: 'Consultando recursos',
  observed: 'Inventario del motor disponible',
  credential_missing: 'Falta la credencial local',
  credential_unavailable: 'No se pudo leer la credencial local',
  credential_rejected: 'El motor rechazó la credencial local',
  engine_unavailable: 'Motor local inaccesible',
  invalid_catalog: 'El motor devolvió un catálogo no válido',
  request_failed: 'No se pudo consultar el inventario',
  restricted: 'Inventario reservado a administración',
};
const cardClass = 'min-w-0 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--card)] p-4';

function VoiceResourcesList({ resources, capability }: { resources: ResourceResult; capability?: 'dictation' | 'speech' }) {
  if (resources.state !== 'observed') return <p>{resourceLabels[resources.state]}</p>;
  const models = [
    ...(capability !== 'speech' ? [{ ...resources.transcription, voices: [] }] : []),
    ...(capability !== 'dictation' ? [resources.synthesis] : []),
  ];
  return <ul className="space-y-4">
    {models.map(model => <li key={model.model} className="space-y-1 break-words">
      <p className="font-medium">{model.model}</p>
      <p>{model.downloaded ? 'Descargado' : 'Sin descargar'} · {
        model.resident === null ? 'Residencia sin confirmar' : model.resident ? 'Residencia informada por el motor' : 'Fuera de memoria'
      }</p>
      {model.voices.length > 0 && (
        <p>Voces detectadas: {model.voices.map(voice => `${voice.id} (${voice.language})`).join(', ')}</p>
      )}
    </li>)}
  </ul>;
}

function voiceCardStatus(capability: Capability, resources: ResourceResult): string {
  if (capability === 'conversation') return 'Por turnos en Chat';
  if (capability === 'activation') return 'Micrófono de este navegador';
  if (resources.state !== 'observed') return resourceLabels[resources.state];
  return (capability === 'dictation' ? resources.transcription : resources.synthesis).downloaded
    ? 'Modelo descargado' : 'Modelo sin descargar';
}

const realtimeStatusLabels: Record<LocalRealtimeStatus | 'checking', string> = {
  checking: 'Consultando el perfil en tiempo real…',
  not_configured: 'El perfil local en tiempo real todavía no está configurado.',
  not_applied: 'El perfil está guardado. Gateway aún no confirma la ruta local.',
  configured: 'Gateway confirma la ruta local. Abre una conversación compatible para probar el micrófono.',
  relay_unreachable: 'Gateway confirma la ruta, pero el relay local no responde.',
  unavailable: 'No se pudo confirmar el estado del perfil en tiempo real.',
};

function RealtimeProfileStatus() {
  const [status, setStatus] = useState<LocalRealtimeStatus | 'checking'>('checking');
  useEffect(() => {
    const controller = new AbortController();
    void readLocalRealtimeStatus(controller.signal).then(state => {
      if (!controller.signal.aborted) setStatus(state);
    }, () => {
      if (!controller.signal.aborted) setStatus('unavailable');
    });
    return () => controller.abort();
  }, []);
  return <p role="status"><strong>En tiempo real.</strong> {realtimeStatusLabels[status]}</p>;
}

function WhisperMemoryAction({ resources, refresh }: { resources: ResourceResult; refresh: () => void }) {
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const ready = resources.state === 'observed' && resources.transcription.downloaded
    && resources.transcription.resident === false;
  async function load() {
    if (pending.current || !ready) return;
    const controller = new AbortController();
    pending.current = controller;
    setNotice('');
    setLoading(true);
    try {
      const result = await loadVoiceWhisper(controller.signal);
      if (controller.signal.aborted) return;
      setNotice(result.state === 'resident' ? 'Whisper cargado en memoria.'
        : result.state === 'listed' ? 'El motor lista a Whisper en memoria. La carga de esta solicitud no quedó confirmada.'
        : result.state === 'not_ready' ? 'Whisper debe estar descargado y su residencia debe poder consultarse.'
          : 'Carga sin confirmar. Comprueba el inventario antes de volver a intentarlo.');
    } catch {
      if (!controller.signal.aborted) setNotice('No se pudo confirmar la carga de Whisper.');
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setLoading(false);
        refresh();
      }
    }
  }
  return <div className="space-y-2">
    <Button variant="outline" size="sm" disabled={!ready || loading} onClick={() => void load()}>
      {loading ? 'Cargando Whisper…' : 'Cargar Whisper en memoria'}
    </Button>
    {notice && <p role="status">{notice}</p>}
    <p>El motor libera la memoria por inactividad.</p>
  </div>;
}

function VoicePreparationActions({ resources, refresh, model }: {
  resources: ResourceResult;
  refresh: () => void;
  model?: SpeachesModel;
}) {
  const [working, setWorking] = useState<SpeachesModel | null>(null);
  const [notice, setNotice] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  if (resources.state !== 'observed' && resources.state !== 'loading') return null;
  const models = [
    { key: 'whisper' as const, label: 'Whisper', downloaded: resources.state === 'observed' && resources.transcription.downloaded },
    { key: 'kokoro' as const, label: 'Kokoro', downloaded: resources.state === 'observed' && resources.synthesis.downloaded },
  ].filter(entry => !model || entry.key === model);
  async function prepare(key: SpeachesModel, label: string) {
    if (pending.current || resources.state !== 'observed') return;
    const controller = new AbortController();
    pending.current = controller;
    setWorking(key);
    setNotice('');
    try {
      const result = await prepareVoiceModel(key, controller.signal);
      if (controller.signal.aborted) return;
      setNotice(result.state === 'unconfirmed' ? `El motor aún no confirma ${label} en su inventario.`
        : `${label}: revisión verificada y disponible en el motor.`);
    } catch {
      if (!controller.signal.aborted) setNotice(`Preparación de ${label} sin confirmar. Comprueba el inventario.`);
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setWorking(null);
        refresh();
      }
    }
  }
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">
      {models.map(({ key, label, downloaded }) => (
        <Button key={key} variant="outline" size="sm" disabled={working !== null || resources.state !== 'observed'}
          onClick={() => void prepare(key, label)}>
          {working === key ? `Verificando ${label}…` : downloaded ? `Verificar pesos de ${label}` : `Preparar ${label}`}
        </Button>
      ))}
    </div>
    {notice && <p role="status">{notice}</p>}
  </div>;
}

/** Voice resource inventory is installation-scoped. Never carry its result
 * across an account or auth generation as the Settings page is retained. */
export function LocalVoiceWorkspace({ legacy }: { legacy: ReactNode }) {
  const actor = useAuthStore(state => state.user);
  const generation = useAuthStore(state => state.sessionGeneration);
  const canReadResources = actor?.role === 'admin' || actor?.role === 'owner';
  const location = useLocation();
  const origin = location.state?.voiceReturn;
  const returnOwned = actor && origin?.actorId === actor.id && origin.generation === generation;
  const previousConversation = returnOwned
    && typeof origin.conversationId === 'string'
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(origin.conversationId)
    ? origin.conversationId : undefined;
  const previousDraft = returnOwned && origin.draft === true ? (typeof origin.draftRouteAgent === 'string' &&
    /^[a-z0-9][a-z0-9_-]{0,63}$/iu.test(origin.draftRouteAgent) ? origin.draftRouteAgent : '') : undefined;
  return <VoiceWorkspace key={`${actor?.id}:${generation}:${canReadResources}:${location.key}`}
    actorId={actor?.id} canReadResources={canReadResources} legacy={legacy} previousConversation={previousConversation} previousDraft={previousDraft} />;
}

function VoiceWorkspace({ actorId, canReadResources, legacy, previousConversation, previousDraft }: {
  actorId?: string; canReadResources: boolean; legacy: ReactNode; previousConversation?: string; previousDraft?: string;
}) {
  const [resources, setResources] = useState<ResourceResult>({ state: canReadResources ? 'loading' : 'restricted' });
  const [reload, setReload] = useState(0);
  const [pane, setPane] = useState<Pane | null>(previousConversation || previousDraft !== undefined ? 'dictation' : null);
  const [showLegacy, setShowLegacy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!canReadResources) return;
    const controller = new AbortController();
    void readVoiceResources(controller.signal).then(result => {
      if (!controller.signal.aborted) setResources(result ?? { state: 'request_failed' });
    }, () => {
      if (!controller.signal.aborted) setResources({ state: 'request_failed' });
    });
    return () => controller.abort();
  }, [canReadResources, reload]);
  useEffect(() => {
    if (pane) heading.current?.focus();
    else trigger.current?.focus({ preventScroll: true });
  }, [pane]);

  function openPane(next: Pane, button: HTMLButtonElement) {
    trigger.current = button;
    setPane(next);
  }
  function refreshResources() {
    setResources({ state: 'loading' });
    setReload(value => value + 1);
  }

  const editorName = pane === 'resources' ? 'Recursos y proveedores' : pane ? capabilities[pane].title : '';
  return <div className="@container space-y-4 pb-8">
    <header className="flex items-start justify-between gap-3">
      <div>
        <h1 className="text-lg font-semibold">Voz</h1>
        <p className="text-sm text-[var(--text-muted)]">Configura cómo escuchan y hablan tus agentes.</p>
      </div>
      {canReadResources && <Button variant="outline" size="sm" disabled={resources.state === 'loading'} onClick={refreshResources}>
        <RefreshCw size={14} aria-hidden /> Actualizar
      </Button>}
    </header>
    {previousConversation && <Button asChild variant="outline" size="sm">
      <Link to={`/chat?conversation=${encodeURIComponent(previousConversation)}`} replace>Volver a la conversación</Link>
    </Button>}
    {previousDraft !== undefined && <Button asChild variant="outline" size="sm">
      <Link to={`/chat?new=1${previousDraft ? `&agent=${encodeURIComponent(previousDraft)}` : ''}`} replace>Volver al borrador</Link>
    </Button>}
    <div className={pane ? 'grid gap-4 @min-[740px]:grid-cols-[minmax(0,1fr)_minmax(15rem,20rem)]' : ''}>
      <div className={pane ? 'hidden min-w-0 space-y-4 @min-[740px]:block' : 'min-w-0 space-y-4'}>
        <div className={`${cardClass} flex flex-wrap items-center justify-between gap-3`}>
          <div>
            <p className="text-sm font-medium">Speaches · CPU</p>
            <p className="text-sm text-[var(--text-muted)]" role="status">{resourceLabels[resources.state]}</p>
          </div>
          <Button variant="outline" size="sm" aria-expanded={pane === 'resources'}
            onClick={event => openPane('resources', event.currentTarget)}>Recursos<ChevronRight size={14} aria-hidden /></Button>
        </div>
        <section className="grid gap-3 @min-[480px]:grid-cols-2" aria-label="Capacidades de voz">
          {(Object.keys(capabilities) as Capability[]).map(capability => {
            const { icon: Icon, title, description } = capabilities[capability];
            return <article key={capability} className={`${cardClass} flex flex-col gap-3`}>
              <div className="flex items-center gap-2">
                <Icon size={18} className="text-[var(--amber)]" aria-hidden />
                <h2 className="text-sm font-semibold">{title}</h2>
              </div>
              <p className="grow text-sm text-[var(--text-muted)]">{description}</p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant="outline">{voiceCardStatus(capability, resources)}</Badge>
                <Button variant="outline" size="sm" aria-label={`Abrir ${title}`} aria-expanded={pane === capability}
                  onClick={event => openPane(capability, event.currentTarget)}>Abrir<ChevronRight size={14} aria-hidden /></Button>
              </div>
            </article>;
          })}
        </section>
        <details className={cardClass} onToggle={event => {
          if (!event.currentTarget.open) setShowLegacy(false);
        }}>
          <summary className="cursor-pointer text-sm font-medium">Opciones avanzadas</summary>
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-medium">Recursos locales</p>
                <p className="text-sm text-[var(--text-muted)]">Preparación, disponibilidad y memoria del motor.</p>
              </div>
              <Button variant="outline" size="sm" aria-expanded={pane === 'resources'}
                onClick={event => openPane('resources', event.currentTarget)}>Abrir recursos</Button>
            </div>
            <details open={showLegacy} onToggle={event => setShowLegacy(event.currentTarget.open)}>
              <summary className="cursor-pointer text-sm font-medium">Configuración de Wyoming</summary>
              {showLegacy && <section className="mt-4" aria-label="Configuración de Wyoming">{legacy}</section>}
            </details>
          </div>
        </details>
      </div>
      {pane && <aside className={`${cardClass} space-y-4`} aria-labelledby="voice-editor-title" onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); setPane(null); }
      }}>
        <div className="flex justify-between gap-2">
          <h2 id="voice-editor-title" tabIndex={-1} ref={heading} className="text-sm font-semibold">{editorName}</h2>
          <Button variant="ghost" size="icon" aria-label="Cerrar panel de voz" onClick={() => setPane(null)}>
            <X size={16} aria-hidden />
          </Button>
        </div>
        <div className="space-y-3 text-sm text-[var(--text-muted)]">
          {pane === 'dictation' || pane === 'speech' ? (
            <>
              <VoiceResourcesList resources={resources} capability={pane} />
              {canReadResources && <VoicePreparationActions resources={resources} refresh={refreshResources}
                model={pane === 'dictation' ? 'whisper' : 'kokoro'} />}
            </>
          ) : pane === 'resources' ? (
            <>
              <VoiceResourcesList resources={resources} />
              {canReadResources && <>
                <VoicePreparationActions resources={resources} refresh={refreshResources} />
                <WhisperMemoryAction resources={resources} refresh={refreshResources} />
              </>}
              {canReadResources && <div className="flex flex-wrap gap-2">
                <Button asChild variant="outline" size="sm"><Link to="/settings/gpu-vram">GPU y VRAM</Link></Button>
                <Button asChild variant="outline" size="sm"><Link to="/processes">Procesos</Link></Button>
              </div>}
            </>
          ) : pane === 'conversation' ? (
            <>
              <p><strong>Por turnos.</strong> En Chat, abre el menú del micrófono. Se pausa la captura mientras el agente responde y se reproduce el audio local. Puedes terminar la conversación desde el mismo control.</p>
              <RealtimeProfileStatus />
            </>
          ) : null}
          {actorId && (pane === 'dictation' || pane === 'activation') && <VoiceInputPicker actorId={actorId} />}
          {canReadResources && pane === 'dictation' && <LocalDictationLanguage resourceReady={
            resources.state === 'observed' && resources.transcription.downloaded
          } />}
          {canReadResources && pane === 'speech' && <LocalSpeechSettings resourceReady={
            resources.state === 'observed' && resources.synthesis.downloaded
              && resources.synthesis.voices.some(voice => voice.id === 'ef_dora' && voice.language === 'es')
          } />}
        </div>
        <Button variant="outline" size="sm" onClick={() => setPane(null)}>
          <ChevronDown size={14} aria-hidden /> Volver
        </Button>
      </aside>}
    </div>
  </div>;
}
