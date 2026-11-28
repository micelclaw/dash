import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, Search, X } from 'lucide-react';
import { answerChannelSetup, cancelChannelSetup, installWhatsAppPlugin, linkWhatsApp, readChannelCatalogue, readWhatsAppPlugin,
  startChannelSetup, type ChannelEntry, type ChannelPlugin, type ChannelWizardResult, type ChannelWizardStep, type WhatsAppPluginState } from './channel-api';
import { ApiError } from '@/services/api';
import { ChannelDocs, ChannelIcon } from './ChannelPresentation';
import type { EditorControl } from './ChannelEditor';

type Choice = NonNullable<ChannelWizardStep['options']>[number]['value'];
const equal = (a: Choice | undefined, b: Choice | undefined) => JSON.stringify(a) === JSON.stringify(b);
function httpsLink(value: string | undefined) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

export function WhatsAppLink({ accountId, onLinked }: { accountId: string; onLinked: () => void }) {
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState<string>();
  const [linked, setLinked] = useState(false);
  const [error, setError] = useState<string>();
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => request.current?.abort(), []);
  async function run() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      let data = await linkWhatsApp(accountId, 'start', controller.signal);
      while (!controller.signal.aborted && data.state === 'waiting') {
        if (data.qr_data_url) setQr(data.qr_data_url);
        data = await linkWhatsApp(accountId, 'wait', controller.signal);
      }
      if (controller.signal.aborted) return;
      if (data.state === 'linked') {
        setLinked(true);
        onLinked();
      } else if (data.state === 'expired') {
        setError('El código caducó. Obtén un nuevo QR cuando tengas el móvil a mano.');
      } else if (data.state === 'stopped') {
        const reason = {
          logged_out: 'WhatsApp cerró la sesión del código. Obtén un nuevo QR para continuar.',
          timeout: 'WhatsApp agotó el tiempo de conexión. Obtén un nuevo QR cuando puedas escanearlo.',
          already_linked: 'WhatsApp informa de un vínculo existente. Comprueba el estado de esta cuenta.',
          unconfirmed: 'WhatsApp terminó el intento sin confirmar la conexión. Comprueba el estado de la cuenta antes de volver a intentarlo.',
        } as const;
        setError(reason[data.reason]);
        if (data.reason === 'already_linked') onLinked();
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'No se pudo comprobar el código.');
    } finally {
      if (request.current === controller) request.current = undefined;
      if (!controller.signal.aborted) {
        setQr(undefined);
        setBusy(false);
      }
    }
  }
  return <section className="channel-card wizard-step">
    <h3>Vincular WhatsApp · {accountId}</h3>
    {linked ? <p role="status">WhatsApp vinculado.</p> : <>
      <p>En WhatsApp, abre Dispositivos vinculados y elige Vincular un dispositivo.</p>
      {qr && <img src={qr} width="224" height="224" alt="Código QR de vinculación de WhatsApp" />}
      {busy && <p role="status">{qr ? 'Esperando el escaneo…' : 'Obteniendo un código de WhatsApp…'}</p>}
      {error && <p className="channel-notice warn" role="status">{error}</p>}
      <div className="channel-actions">
        <button className="channel-button" type="button" disabled={busy} onClick={() => void run()}>
          {error ? 'Obtener otro QR' : 'Mostrar QR'}
        </button>
      </div>
    </>}
  </section>;
}

export function ChannelSetup({ catalogue, initialChannel, onClose, onFinished, register }: {
  catalogue: ChannelEntry[]; initialChannel?: string; onClose: () => void;
  onFinished: (account?: { channel: string; accountId: string }) => void;
  register: (control: EditorControl | undefined) => void;
}) {
  const [result, setResult] = useState<ChannelWizardResult>();
  const [channel, setChannel] = useState(initialChannel);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [fault, setFault] = useState<string>();
  const [uncertainAccount, setUncertainAccount] = useState<{ channel: string; accountId: string }>();
  const [plugin, setPlugin] = useState<WhatsAppPluginState>();
  const [installing, setInstalling] = useState(false);
  const [installResult, setInstallResult] = useState<{ kind: 'confirmed'; restartRequired: boolean } | { kind: 'uncertain' }>();
  const [plugins, setPlugins] = useState<ChannelPlugin[]>([]);
  const [catalogueError, setCatalogueError] = useState<string>();
  const [catalogueLoading, setCatalogueLoading] = useState(!initialChannel);
  const [input, setInput] = useState<Choice>();
  const ref = useRef<{ currentId?: string; busy: boolean; active: boolean; startEpoch: number }>({ busy: false, active: true, startEpoch: 0 });
  const started = useRef(false);
  const all = [...catalogue.map(entry => ({ ...plugins.find(plugin => plugin.id === entry.id), ...entry })),
    ...plugins.filter(plugin => !catalogue.some(entry => entry.id === plugin.id))];
  const label = all.find(entry => entry.id === channel)?.label ?? channel;
  const step = result?.step;
  const signalNumberHelp = useId();
  const signalNumber = channel === 'signal' && step?.type === 'text' && step.message === 'Signal bot number (E.164)';
  const openUrl = httpsLink(step?.externalUrl);
  const canConfigureAccount = (state: WhatsAppPluginState['state']) => state === 'ready' ||
    (state === 'setup_available' && !(installResult?.kind === 'confirmed' && installResult.restartRequired));
  const selected = (value: Choice) => step?.type === 'multiselect' && Array.isArray(input)
    ? input.some(entry => equal(entry, value)) : equal(input, value);

  function adopt(response: ChannelWizardResult) {
    ref.current.currentId = response.done ? undefined : response.sessionId;
    setResult(response);
    setInput(response.step?.sensitive ? undefined : response.step?.initialValue);
    setFault(response.validationError ?? response.error);
    if (response.done && response.status === 'done') onFinished();
  }

  async function start(next: string) {
    if (ref.current.busy || ref.current.currentId) return;
    const epoch = ++ref.current.startEpoch;
    ref.current.busy = true;
    setBusy(true);
    setChannel(next);
    setResult(undefined);
    setFault(undefined);
    try {
      if (next === 'whatsapp') {
        const state = await readWhatsAppPlugin();
        if (!ref.current.active || ref.current.startEpoch !== epoch) return;
        if (!canConfigureAccount(state.state)) {
          setPlugin(state);
          return;
        }
      }
      const response = await startChannelSetup(next);
      if (!ref.current.active || ref.current.startEpoch !== epoch) {
        if (response.sessionId && !response.done) await cancelChannelSetup(response.sessionId).catch(() => {});
        return;
      }
      setPlugin(undefined);
      adopt(response);
    } catch (error) {
      if (ref.current.active && ref.current.startEpoch === epoch) setFault(error instanceof Error ? error.message : 'No se pudo iniciar el asistente.');
    } finally {
      if (ref.current.startEpoch === epoch) { ref.current.busy = false; if (ref.current.active) setBusy(false); }
    }
  }

  async function checkPlugin() {
    if (ref.current.busy) return;
    ref.current.busy = true;
    setBusy(true);
    setFault(undefined);
    try {
      const state = await readWhatsAppPlugin();
      if (ref.current.active) setPlugin(state);
    } catch {
      if (ref.current.active) setFault('No se pudo comprobar el estado de WhatsApp en Gateway.');
    } finally {
      ref.current.busy = false;
      if (ref.current.active) setBusy(false);
    }
  }

  async function installPlugin() {
    if (ref.current.busy || installResult || plugin?.state !== 'available' || !plugin.confirmation_id) return;
    ref.current.busy = true;
    setBusy(true);
    setInstalling(true);
    setFault(undefined);
    try {
      const data = await installWhatsAppPlugin(plugin.confirmation_id);
      if (!ref.current.active) return;
      if (!data.receipt?.operation_id) throw new Error('Falta el recibo de instalación.');
      setInstallResult({ kind: 'confirmed', restartRequired: data.receipt.restart_required });
    } catch (cause) {
      if (!ref.current.active) return;
      const rejected = cause instanceof ApiError && (cause.code === 'CHANNEL_PLUGIN_INSTALL_NOT_SENT' ||
        [400, 401, 403, 409].includes(cause.status ?? 0));
      if (!rejected) setInstallResult({ kind: 'uncertain' });
      setFault(rejected ? cause.message : 'Gateway no confirmó la instalación. Comprueba el estado antes de continuar.');
    } finally {
      try {
        if (ref.current.active) {
          const state = await readWhatsAppPlugin();
          if (ref.current.active) setPlugin(state);
        }
      } catch { /* The manual check remains available. */ }
      ref.current.busy = false;
      if (ref.current.active) { setBusy(false); setInstalling(false); }
    }
  }

  async function answer(value = input) {
    const id = ref.current.currentId;
    if (!id || ref.current.busy || !step) return;
    ref.current.busy = true;
    setBusy(true);
    setFault(undefined);
    if (step.sensitive) setInput(undefined);
    try {
      const response = await answerChannelSetup(id, step.id, value);
      if (!ref.current.active) {
        if (!response.done) await cancelChannelSetup(id).catch(() => {});
        return;
      }
      adopt(response);
    } catch (error) {
      if (ref.current.active) {
        const finalConfirmation = value === true ? step.coreChannelCommit : undefined;
        if (finalConfirmation || !(error instanceof ApiError && error.status === 400)) {
          ref.current.currentId = undefined;
          setResult(undefined);
          onFinished();
        }
        if (finalConfirmation) {
          setUncertainAccount({ channel: finalConfirmation.channel, accountId: finalConfirmation.accountId });
          setFault('No se recibió confirmación de la escritura. Relee la cuenta antes de iniciar otra configuración.');
        } else setFault(error instanceof Error ? error.message : 'No se pudo confirmar el paso.');
      }
    } finally { ref.current.busy = false; if (ref.current.active) setBusy(false); }
  }

  useEffect(() => {
    register({
      hasPending: () => ref.current.busy || !!ref.current.currentId,
      leave: async () => {
        const current = ref.current;
        if (current.busy) return !current.currentId;
        if (!current.currentId) return true;
        try {
          await cancelChannelSetup(current.currentId);
          current.currentId = undefined;
          return true;
        } catch {
          setFault('No se pudo confirmar la cancelación. Revisa el estado del asistente.');
          return false;
        }
      },
    });
    return () => register(undefined);
  }, [register]);

  useEffect(() => {
    if (initialChannel) return;
    const controller = new AbortController();
    void readChannelCatalogue(controller.signal).then(entries => {
      if (!controller.signal.aborted) setPlugins(entries);
    }).catch(() => {
      if (!controller.signal.aborted) setCatalogueError('No se pudo completar el catálogo de plugins de Gateway.');
    }).finally(() => {
      if (!controller.signal.aborted) setCatalogueLoading(false);
    });
    return () => controller.abort();
  }, [initialChannel]);

  useEffect(() => {
    const lifecycle = ref.current;
    lifecycle.active = true;
    if (initialChannel && !started.current) {
      started.current = true;
      void start(initialChannel);
    }
    return () => {
      lifecycle.active = false;
      const id = lifecycle.currentId;
      if (id && !lifecycle.busy) void cancelChannelSetup(id).catch(() => {});
    };
    // One instance is keyed to the panel intent by the workspace.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (step?.type !== 'progress' || busy) return;
    const timer = window.setTimeout(() => { void answer(undefined); }, 400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step?.id, step?.type, busy]);

  async function close() {
    if (ref.current.busy && ref.current.currentId) return;
    const id = ref.current.currentId;
    if (id) {
      ref.current.busy = true;
      setBusy(true);
      try { await cancelChannelSetup(id); }
      catch { setFault('No se pudo confirmar la cancelación del asistente.'); return; }
      finally { ref.current.busy = false; setBusy(false); }
      ref.current.currentId = undefined;
    }
    ref.current.active = false;
    onClose();
  }

  const committed = result?.scopedChannelCommit;
  const accounts = committed?.accounts ?? result?.accounts ?? [];
  const missingReceipt = result?.done && result.status === 'done' && accounts.length > 0 && !committed;
  const showCatalogue = !result && !busy && !initialChannel && !uncertainAccount && !plugin;
  const matchingChannels = all.filter(entry => `${entry.label} ${entry.id} ${entry.detail_label ?? ''}`.toLowerCase().includes(filter.trim().toLowerCase()));
  return <>
    <header className="channels-panel-head">
      <button className="channel-button icon back" type="button" aria-label="Volver al listado" onClick={() => void close()} disabled={busy && !!result}><ArrowLeft size={18} /></button>
      <h2>{label ? `Configurar ${label}` : 'Añadir un canal'}</h2>
      <button className="channel-button icon" type="button" aria-label="Cerrar asistente" onClick={() => void close()} disabled={busy && !!result}><X size={18} /></button>
    </header>
    <div className="channels-panel-body">
      <div className="channel-hero">
        <ChannelIcon id={channel ?? ''} cover />
        <div><h3>{label ? `Configuración guiada de ${label}` : 'Selecciona un canal'}</h3>
          {channel && <ChannelDocs id={channel} />}
        </div>
      </div>
      {channel === 'whatsapp' && !result?.done && <p className="channel-muted">
        Para cambiar el agente de una cuenta ya configurada, usa «Agente de destino» en el detalle de la cuenta.
      </p>}
      {fault && <p className="channel-notice warn" role="alert">{fault}</p>}
      {busy && !step && <p className="channel-muted" role="status">{installing
        ? 'Instalando y comprobando la activación de WhatsApp…' : 'Consultando Gateway…'}</p>}
      {plugin && <section className="channel-card wizard-step">
        <h3>{plugin.artifact.name}@{plugin.artifact.version}</h3>
        {plugin.state === 'available' && <p>Versión oficial de npm compatible con OpenClaw 11.7. Los orígenes que exigen 11.10 son incompatibles.</p>}
        {plugin.state === 'installing' && <p role="status">Gateway tiene una instalación en curso.</p>}
        {plugin.state === 'installed' && <p role="status">El paquete figura instalado. Gateway todavía no confirma que esté activo.</p>}
        {plugin.state === 'setup_available' && <p role="status">WhatsApp está instalado. Puedes configurar una cuenta. La conexión se comprueba al vincularla.</p>}
        {plugin.state === 'blocked' && <p role="status">Gateway no permite instalar el paquete o no acredita que el existente sea la versión revisada.</p>}
        {plugin.state === 'ready' && <p role="status">Gateway muestra la versión compatible de WhatsApp activa.</p>}
        {installResult?.kind === 'confirmed' && <p role="status">Gateway confirmó la instalación del plugin. El guardado de la cuenta se confirma después.</p>}
        {installResult?.kind === 'confirmed' && installResult.restartRequired && plugin.state !== 'ready' &&
          <p role="status">Gateway indica que necesita recargarse para activar WhatsApp.</p>}
        {installResult?.kind === 'uncertain' && <p role="status">El recibo original de instalación sigue sin confirmarse.</p>}
        <div className="channel-actions">
          {plugin.state === 'available' && !installResult && <button className="channel-button primary" type="button"
            disabled={busy || !plugin.confirmation_id} onClick={() => void installPlugin()}>Instalar y activar</button>}
          {canConfigureAccount(plugin.state) && <button className="channel-button primary" type="button" disabled={busy}
            onClick={() => void start('whatsapp')}>Continuar con la cuenta</button>}
          <button className="channel-button" type="button" disabled={busy} onClick={() => void checkPlugin()}>Comprobar instalación</button>
        </div>
      </section>}
      {showCatalogue && <div className="channel-card channel-catalogue">
        {catalogueLoading && <p className="channel-empty" role="status">Consultando catálogo de Gateway…</p>}
        {catalogueError && <p className="channel-empty" role="status">{catalogueError}</p>}
        <label className="channel-search"><Search size={16} /><input placeholder="Buscar un canal" aria-label="Buscar un canal"
          value={filter} onChange={event => setFilter(event.target.value)} /></label>
        {matchingChannels.map(entry => <button className="channel-row channel-item" key={entry.id} type="button" data-channel-id={entry.id}
          onClick={() => void start(entry.id)}>
            <ChannelIcon id={entry.id} /><span className="channel-row-copy"><strong>{entry.label}</strong><small>{entry.detail_label}</small></span>
            {'installed' in entry && <small>{entry.installed ? entry.plugin_state === 'disabled' ? 'Desactivado' : 'Instalado' : 'Sin instalar'}</small>}
          </button>)}
        {!catalogueLoading && !matchingChannels.length && <p className="channel-empty" role="status">No hay canales que coincidan con la búsqueda.</p>}
      </div>}
      {initialChannel && !result && !busy && fault && !uncertainAccount && !plugin && <button className="channel-button" type="button" onClick={() => void start(initialChannel)}>Reintentar</button>}
      {uncertainAccount && <button className="channel-button" type="button" onClick={() => onFinished(uncertainAccount)}>
        Revisar {uncertainAccount.channel} · {uncertainAccount.accountId}
      </button>}
      {result?.done && <div className="channel-card wizard-step">
        <strong>{result.status === 'done' ? committed ? 'Configuración guardada'
          : missingReceipt ? 'No se confirmó la escritura' : 'Asistente finalizado'
          : result.status === 'cancelled' ? 'Asistente cancelado' : 'El asistente no se completó'}</strong>
        {missingReceipt && <p>Comprueba la configuración actual de la cuenta antes de repetir el asistente.</p>}
        {accounts.map(account => <p key={`${account.channel}:${account.accountId}`}>{account.channel} · {account.accountId}</p>)}
      </div>}
      {result?.done && result.status === 'done' && !missingReceipt && accounts.filter(account => account.channel === 'whatsapp')
        .map(account => <WhatsAppLink key={account.accountId} accountId={account.accountId} onLinked={() => onFinished()} />)}
      {step && !result?.done && <div className="channel-card wizard-step" aria-busy={busy}>
        {step.title && <h3>{step.title}</h3>}
        {step.message && !signalNumber && <p className="wizard-message">{step.message}</p>}
        {step.progressMessage && <p className="channel-muted" role="status">{step.progressMessage}</p>}
        {step.coreChannelCommit && <strong>{step.coreChannelCommit.channel} · {step.coreChannelCommit.accountId}</strong>}
        {step.deviceCode && <p><code>{step.deviceCode.code}</code> {step.deviceCode.message}</p>}
        {openUrl && <a className="channel-button" target="_blank" rel="noreferrer" href={openUrl}>Abrir enlace de autorización</a>}
        {step.type === 'text' && <label>
          {signalNumber ? 'Número de Signal que usará OpenClaw' : step.sensitive ? 'Credencial' : 'Respuesta'}
          <input type={signalNumber ? 'tel' : step.sensitive ? 'password' : 'text'}
            aria-describedby={signalNumber ? signalNumberHelp : undefined}
            autoComplete={step.sensitive ? 'new-password' : 'off'} disabled={busy}
            value={typeof input === 'string' ? input : ''} placeholder={step.placeholder}
            onChange={event => setInput(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void answer(); }} />
        </label>}
        {signalNumber && <p className="channel-muted" id={signalNumberHelp}>
          Escribe el número con el prefijo internacional, empezando por «+». En España empieza por «+34».
          <br /><strong>Con un solo número no puedes hablar con tu agente desde tu propio Signal.</strong>
          {' '}Necesitas otro número para OpenClaw, porque ignora los mensajes que la cuenta se envía a sí misma.
          {' '}Con una sola cuenta sí puedes atender a otras personas autorizadas.
        </p>}
        {(step.type === 'select' || step.type === 'multiselect') && step.options?.map((option, index) => <label className="wizard-option" key={index}>
          <input type={step.type === 'select' ? 'radio' : 'checkbox'} name={`channel-setup-${step.id}`} checked={selected(option.value)}
            disabled={busy} onChange={() => {
              if (step.type === 'select') setInput(option.value);
              else setInput(values => {
                const previous = Array.isArray(values) ? values : [];
                return previous.some(value => equal(value, option.value)) ? previous.filter(value => !equal(value, option.value)) : [...previous, option.value];
              });
            }} />
          <span><strong>{option.label}</strong>{option.hint && <small>{option.hint}</small>}</span>
        </label>)}
      </div>}
    </div>
    <footer className="channels-panel-footer">
      <button type="button" className="channel-button" disabled={busy && !!result} onClick={() => void close()}>{result?.done ? 'Cerrar' : 'Cancelar'}</button>
      {result?.done && accounts.length === 1 && accounts[0] && <button type="button" className="channel-button primary" onClick={() => onFinished(accounts[0])}>
        {accounts[0].channel === 'whatsapp' ? 'Ver cuenta y agente de destino' : 'Ver configuración'}
      </button>}
      {step && !result?.done && !['progress', 'confirm'].includes(step.type) && <button type="button" className="channel-button primary"
        disabled={busy || step.type === 'select' && input === undefined || step.type === 'action' && step.executor === 'client' && !openUrl}
        onClick={() => void answer()}>{busy ? 'Comprobando…' : 'Continuar'}</button>}
      {step?.type === 'confirm' && !result?.done && <>
        <button className="channel-button" type="button" disabled={busy} onClick={() => void answer(false)}>No</button>
        <button className="channel-button primary" type="button" disabled={busy} onClick={() => void answer(true)}>{busy ? 'Confirmando…' : 'Sí'}</button>
      </>}
    </footer>
  </>;
}
