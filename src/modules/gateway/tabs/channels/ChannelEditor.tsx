import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/services/api';
import { useAuthStore } from '@/stores/auth.store';
import { ChannelConfigFields } from './ChannelConfigFields';
import { readChannelEditor, writeChannelEditor, type ChannelEditorSnapshot, type ConfigObject, type ConfigValue } from './channel-api';

const debounceMs = 800;
const same = (a: ConfigObject, b: ConfigObject) => JSON.stringify(a) === JSON.stringify(b);
const isObject = (value: ConfigValue | undefined): value is ConfigObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
function preserveLaterEdits(submitted: ConfigObject, current: ConfigObject, observed: ConfigObject): ConfigObject {
  const next = { ...observed };
  for (const key of new Set([...Object.keys(submitted), ...Object.keys(current)])) {
    const before = submitted[key], after = current[key], persisted = observed[key];
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    if (after === undefined) delete next[key];
    else if (isObject(before) && isObject(after) && isObject(persisted)) next[key] = preserveLaterEdits(before, after, persisted);
    else next[key] = after;
  }
  return next;
}
function matchesChangedValues(base: ConfigObject, submitted: ConfigObject, observed: ConfigObject): boolean | undefined {
  if (same(base, submitted)) return undefined;
  let comparable = true;
  for (const key of new Set([...Object.keys(base), ...Object.keys(submitted)])) {
    const before = base[key], desired = submitted[key], actual = observed[key];
    if (JSON.stringify(before) === JSON.stringify(desired)) continue;
    if (isObject(before) && isObject(desired) && isObject(actual)) {
      const match = matchesChangedValues(before, desired, actual);
      if (match === false) return false;
      if (match === undefined) comparable = false;
    } else if (JSON.stringify(actual)?.includes('"__OPENCLAW_REDACTED__"')) {
      comparable = false;
    } else if (JSON.stringify(desired) !== JSON.stringify(actual)) return false;
  }
  return comparable || undefined;
}
type Phase = 'loading' | 'ready' | 'saving' | 'conflict' | 'uncertain' | 'error';
type Method = 'config.set' | 'config.apply' | 'channel.disable';
type UncertainWrite = {
  method: Method;
  base: ChannelEditorSnapshot & { value: ConfigObject };
  submitted: ConfigObject;
  receiptHash?: string;
  observed?: { hash: string; revision: string };
};
export type EditorControl = { leave(): Promise<boolean>; hasPending(): boolean };

export function ChannelEditor({ channel, account, canRemove, owner, offline, register, onChanged }: {
  channel: string; account?: string; canRemove: boolean; owner: string; offline: boolean;
  register: (value: EditorControl | undefined) => void;
  onChanged: (removed: boolean) => void;
}) {
  const [snapshot, setSnapshot] = useState<ChannelEditorSnapshot>();
  const [draft, setDraft] = useState<ConfigObject>();
  const [phase, setPhase] = useState<Phase>('loading');
  const [message, setMessage] = useState('');
  const [remove, setRemove] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [applyingRevision, setApplyingRevision] = useState<string>();
  const [applyBlocked, setApplyBlocked] = useState(false);
  const lease = useRef<AbortController | null>(null);
  const current = useRef<{ base?: ChannelEditorSnapshot; draft?: ConfigObject; phase: Phase }>({ phase: 'loading' });
  const inFlight = useRef<Promise<boolean> | undefined>(undefined);
  const savingMethod = useRef<Method | undefined>(undefined);
  const unavailable = useRef(offline);
  unavailable.current = offline;
  const uncertainIntent = useRef<UncertainWrite | undefined>(undefined);
  const readInFlight = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const inputGroup = useRef<HTMLDivElement>(null);
  const isCurrent = useCallback((signal: AbortSignal) => {
    const auth = useAuthStore.getState();
    return !signal.aborted && auth.logoutState === 'idle' && [auth.user?.id, auth.sessionGeneration, auth.user?.role].join(':') === owner;
  }, [owner]);
  const updatePhase = useCallback((phase: Phase, message = '') => {
    current.current.phase = phase;
    setPhase(phase);
    setMessage(message);
  }, []);
  const install = useCallback((next: ChannelEditorSnapshot, nextDraft = next.value) => {
    current.current.base = next;
    current.current.draft = nextDraft;
    setSnapshot(next);
    setDraft(nextDraft);
  }, []);

  const load = useCallback(async (checkApplication = false) => {
    const signal = lease.current?.signal;
    if (!signal) return;
    window.clearTimeout(timer.current);
    setApplyingRevision(undefined);
    updatePhase('loading');
    try {
      const next = await readChannelEditor(channel, account, signal);
      if (!isCurrent(signal)) return;
      uncertainIntent.current = undefined;
      install(next);
      const applied = !!next.configRevisionHash && next.configRevisionHash === next.appliedConfigHash;
      if (applied) setApplyBlocked(false);
      updatePhase('ready', checkApplication && applied ? 'Gateway confirma que la revisión guardada está aplicada.' : '');
    } catch (cause) {
      if (isCurrent(signal)) updatePhase('error', cause instanceof Error ? cause.message : 'No se pudo cargar la configuración.');
    }
  }, [account, channel, install, isCurrent, updatePhase]);

  useEffect(() => {
    const controller = new AbortController();
    lease.current = controller;
    void load();
    return () => {
      window.clearTimeout(timer.current);
      controller.abort();
      if (lease.current === controller) lease.current = null;
    };
  }, [load]);

  const submit = useCallback((method: Method): Promise<boolean> => {
    if (inFlight.current) return inFlight.current;
    const signal = lease.current?.signal;
    const { base, draft: submitted, phase } = current.current;
    const before = base?.value;
    if (!signal || !isCurrent(signal) || unavailable.current || phase !== 'ready' || !base || !before || base.inheritedDefault || !submitted) return Promise.resolve(false);
    if (method === 'config.set' && same(before, submitted)) return Promise.resolve(true);
    if (method !== 'channel.disable' && [...(inputGroup.current?.querySelectorAll('input,select') ?? [])].some(input =>
      !(input as HTMLInputElement | HTMLSelectElement).checkValidity())) {
      setMessage('Revisa los campos marcados antes de guardar.');
      return Promise.resolve(false);
    }
    window.clearTimeout(timer.current);
    setApplyingRevision(undefined);
    savingMethod.current = method;
    updatePhase('saving', method === 'config.apply' ? 'Aplicando configuración…' : 'Guardando…');
    const work = (async () => {
      let receiptHash: string | undefined;
      try {
        const receipt = await writeChannelEditor(channel, base.scopeAccountId, method, base.hash, method === 'channel.disable' ? undefined : submitted);
        if (!isCurrent(signal)) return false;
        if (!receipt.hash) throw new Error('Gateway no devolvió la revisión de la escritura.');
        receiptHash = receipt.hash;
        const observed = await readChannelEditor(channel, account, signal, false);
        if (!isCurrent(signal)) return false;
        if (observed.hash !== receipt.hash || !observed.value) {
          updatePhase('conflict', 'Gateway confirmó la escritura y ya tiene otra revisión. Revisa la configuración actual.');
          return false;
        }
        const latest = current.current.draft ?? submitted;
        const next = preserveLaterEdits(submitted, latest, observed.value);
        install({ ...observed, schema: base.schema, hints: base.hints }, next);
        if (method === 'config.apply' && observed.configRevisionHash && observed.configRevisionHash !== observed.appliedConfigHash) {
          setApplyingRevision(observed.configRevisionHash);
        }
        updatePhase('ready', method === 'channel.disable' ? 'Cuenta desactivada.'
          : method === 'config.apply' ? observed.configRevisionHash === observed.appliedConfigHash && !!observed.appliedConfigHash
            ? 'Configuración aplicada.' : 'Cambio guardado. Gateway todavía no confirma la aplicación de la revisión.'
            : 'Configuración guardada.');
        onChanged(method === 'channel.disable');
        if (method === 'config.set' && !same(next, observed.value)) {
          timer.current = window.setTimeout(() => { void submit('config.set'); }, debounceMs);
        }
        return true;
      } catch (cause) {
        if (!isCurrent(signal)) return false;
        if (method === 'config.apply' && cause instanceof ApiError && cause.code === 'NATIVE_CHANNEL_PENDING_OUTSIDE_SCOPE') {
          setApplyBlocked(true);
          updatePhase('ready');
          return false;
        }
        const definitive = !receiptHash && cause instanceof ApiError && (cause.code === 'NATIVE_CHANNEL_CONFIGURATION_NOT_SENT'
          || (cause.code !== 'NATIVE_CHANNEL_CONFIGURATION_UNCERTAIN' && [400, 401, 403, 409, 422].includes(cause.status ?? 0)));
        if (!definitive) uncertainIntent.current = { method, base: { ...base, value: before }, submitted, receiptHash };
        updatePhase(definitive ? 'conflict' : 'uncertain', definitive ? cause.message : receiptHash
          ? 'Gateway confirmó el guardado. Comprueba si esa revisión está aplicada.'
          : 'No se recibió el recibo. Comprueba qué revisión está guardada y cuál está aplicada.');
        return false;
      } finally { inFlight.current = undefined; savingMethod.current = undefined; }
    })();
    inFlight.current = work;
    return work;
  }, [account, channel, install, isCurrent, onChanged, updatePhase]);

  async function reconcile() {
    const signal = lease.current?.signal;
    const intent = uncertainIntent.current;
    if (!signal || !intent || readInFlight.current || !isCurrent(signal)) return;
    readInFlight.current = true;
    setReconciling(true);
    try {
      const observed = await readChannelEditor(channel, account, signal, false);
      if (!isCurrent(signal)) return;
      const receipt = intent.receiptHash ? 'El recibo de guardado está confirmado.' : 'El recibo original sigue sin confirmarse.';
      const revision = observed.configRevisionHash;
      if (!observed.value || !revision || observed.inheritedDefault || observed.scopeAccountId !== intent.base.scopeAccountId) {
        setMessage(`La lectura no permite comprobar la revisión de esta cuenta. ${receipt} Se conserva el borrador.`);
        return;
      }
      const match = intent.method === 'channel.disable'
        ? observed.value.enabled === false
        : matchesChangedValues(intent.base.value, intent.submitted, observed.value);
      // The first matching read is evidence of a persisted state only. It is
      // never assigned to the write and a later global revision cannot replace it.
      const expectedHash = intent.receiptHash ?? intent.observed?.hash;
      if (expectedHash && (observed.hash !== expectedHash || intent.observed && revision !== intent.observed.revision)) {
        setMessage(`Gateway muestra otra revisión. No se puede confirmar la anterior con esta lectura. ${receipt} Se conserva el borrador.`);
        return;
      }
      const unchangedApply = intent.method === 'config.apply' && same(intent.base.value, intent.submitted)
        && observed.hash === intent.base.hash && same(intent.base.value, observed.value);
      if (!intent.receiptHash && match !== true && !unchangedApply) {
        setMessage(`${match === false ? 'La revisión actual difiere del cambio solicitado.' : 'Gateway no permite comprobar todos los valores.'} ${receipt} Se conserva el borrador.`);
        return;
      }
      intent.observed ??= { hash: observed.hash, revision };
      const applied = !observed.appliedConfigHash ? 'Gateway no informa qué revisión está aplicada.'
        : observed.appliedConfigHash === revision ? 'La revisión observada está aplicada.'
          : 'La revisión observada todavía está pendiente de aplicar.';
      setMessage(`Gateway muestra la revisión persistida de esta cuenta. ${applied} ${receipt}`);
    } catch (cause) {
      if (!isCurrent(signal)) return;
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
        uncertainIntent.current = undefined;
        current.current.base = undefined;
        current.current.draft = undefined;
        setSnapshot(undefined);
        setDraft(undefined);
        updatePhase('error', 'El acceso a la configuración de esta cuenta ya no está disponible.');
      } else setMessage('No se pudo leer la revisión actual. Se conserva el borrador.');
    } finally {
      readInFlight.current = false;
      if (isCurrent(signal)) setReconciling(false);
    }
  }

  useEffect(() => {
    if (!applyingRevision) return;
    const controller = new AbortController();
    let timer: number | undefined;
    let count = 0;
    let pending = false;
    const poll = async () => {
      if (pending || document.hidden || !isCurrent(controller.signal)) return;
      pending = true;
      try {
        const observed = await readChannelEditor(channel, account, controller.signal, false);
        if (!isCurrent(controller.signal)) return;
        const model = current.current;
        if (model.phase !== 'ready' || model.base?.hash !== observed.hash || observed.configRevisionHash !== applyingRevision) {
          setApplyingRevision(undefined);
          return;
        }
        if (observed.appliedConfigHash === applyingRevision) {
          install({ ...model.base, appliedConfigHash: applyingRevision }, model.draft);
          setMessage('Configuración aplicada.');
          setApplyingRevision(undefined);
          return;
        }
      } catch {
        // Keep the persisted and applied states separate on an unreadable result.
      } finally { pending = false; }
      if (isCurrent(controller.signal) && !document.hidden && ++count < 8) timer = window.setTimeout(() => void poll(), 1500);
    };
    const visible = () => {
      window.clearTimeout(timer);
      if (!pending && !document.hidden && count < 8) timer = window.setTimeout(() => void poll(), 1500);
    };
    visible();
    document.addEventListener('visibilitychange', visible);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [account, applyingRevision, channel, install, isCurrent]);

  useEffect(() => {
    register({
      hasPending: () => {
        const { phase, base, draft } = current.current;
        return !!inFlight.current || phase === 'uncertain' || !!base?.value && !!draft && !same(base.value, draft);
      },
      leave: async () => {
        window.clearTimeout(timer.current);
        if (inFlight.current && !await inFlight.current) return false;
        const { phase, base, draft } = current.current;
        if (phase !== 'ready') return !draft || !!base?.value && same(base.value, draft) && phase !== 'uncertain';
        return base?.value && draft && !same(base.value, draft) ? submit('config.set') : true;
      },
    });
    return () => register(undefined);
  }, [register, submit]);

  const dirty = !!snapshot?.value && !!draft && !same(snapshot.value, draft);
  const awaitingApply = !!snapshot?.configRevisionHash && snapshot.configRevisionHash !== snapshot.appliedConfigHash;
  const applied = !!snapshot?.configRevisionHash && snapshot.configRevisionHash === snapshot.appliedConfigHash;
  const blockedApply = applyBlocked && awaitingApply;
  const inherited = snapshot?.inheritedDefault === true;
  const locked = offline || inherited;
  const scopeAccount = inherited ? undefined : snapshot?.scopeAccountId;
  const path = ['channels', channel, ...(scopeAccount ? ['accounts', scopeAccount] : [])];
  if (phase === 'loading') return <p className="channel-muted" role="status">Cargando configuración del canal…</p>;
  return <section className="channel-section">
    <header className="channel-section-head"><h3>Configuración</h3>
      <button className="channel-button" type="button" disabled={phase === 'saving' || reconciling} onClick={() => {
        if (dirty && !window.confirm('¿Descartar el borrador y leer la configuración actual de Gateway?')) return;
        void load();
      }}>Recargar</button>
    </header>
    {message && <p className={`channel-notice ${phase === 'conflict' || phase === 'uncertain' || phase === 'error' ? 'warn' : ''}`} role="status">{message}</p>}
    {phase === 'ready' && awaitingApply && <p className="channel-notice" role="status">
      {dirty ? 'La revisión guardada sigue pendiente de aplicar. Puedes guardar los cambios del borrador.' :
        'Configuración guardada. Gateway aún tiene pendiente aplicar la revisión.'}
      {blockedApply && ' La aplicación conjunta requiere verificar los demás cambios de Gateway.'}
    </p>}
    {phase === 'ready' && applied && !dirty && !offline && !message &&
      <p className="channel-notice" role="status">Configuración aplicada en Gateway.</p>}
    {phase === 'ready' && awaitingApply && !dirty && !offline &&
      <button type="button" className="channel-button" onClick={() => void load(true)}>Comprobar aplicación</button>}
    {offline && <p className="channel-notice warn" role="status">Gateway no está disponible. Se conserva el borrador.</p>}
    {phase === 'uncertain' && <button className="channel-button" type="button" disabled={reconciling} onClick={() => void reconcile()}>
      {reconciling ? 'Comprobando…' : 'Comprobar revisión actual'}
    </button>}
    {inherited && <p className="channel-muted">Esta cuenta hereda la configuración común. El asistente puede configurar una cuenta propia.</p>}
    {channel === 'whatsapp' && account && snapshot?.value && <section aria-label="Usar WhatsApp" className="channel-notice">
      <h4>Usar WhatsApp</h4>
      {snapshot.value.dmPolicy === 'disabled' && <p><strong>Esta cuenta ignora los mensajes directos.</strong></p>}
      <p><strong>Si tienes un solo número.</strong> Activa «selfChatMode» en Ajustes avanzados, guarda y aplica la configuración.
        En el móvil, abre WhatsApp, pulsa «Nuevo chat», busca tu propio nombre y escríbete un mensaje.
        Con «pairing» puedes dejar «allowFrom» vacío para este uso.</p>
      <p><strong>Si alguien escribe desde otro número.</strong> Con «pairing», su primera solicitud se aprueba en «Solicitudes de acceso a mensajes directos».</p>
      <p><strong>Quién responde.</strong> En «Agente de destino» se muestra la asignación de esta cuenta. Puedes cambiarla
        ahí mismo y guardar el agente.</p>
      <p><strong>Enviar un mensaje nuevo.</strong> Canales no tiene un cuadro de envío. Puedes solicitar el envío desde
        el chat de un agente que tenga habilitada la herramienta de mensajes, indicando el destinatario y la cuenta de WhatsApp.</p>
    </section>}
    {snapshot?.schema && snapshot.value && draft ?
      <div ref={inputGroup}><ChannelConfigFields path={path} schema={snapshot.schema} hints={snapshot.hints} value={draft}
        baseline={snapshot.value} separateAccounts={!scopeAccount}
        readOnly={locked || phase !== 'ready' && savingMethod.current !== 'config.set' && savingMethod.current !== 'config.apply'}
        onChange={next => {
          current.current.draft = next;
          setDraft(next);
          if (inFlight.current) return;
          setMessage('');
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => { void submit('config.set'); }, debounceMs);
        }} /></div>
      : phase === 'ready' && <p className="channel-muted">La configuración editable de esta cuenta no está disponible.</p>}
    <div className="channel-actions">
      {!inherited && canRemove && snapshot?.value && <button type="button" className="channel-button danger" disabled={offline || phase !== 'ready' || dirty}
        onClick={() => setRemove(true)}>Quitar</button>}
      <button type="button" className="channel-button" disabled={locked || phase !== 'ready' || !dirty}
        onClick={() => void submit('config.set')}>Guardar</button>
      <button type="button" className="channel-button primary" disabled={locked || phase !== 'ready' || blockedApply || (!dirty && !awaitingApply)}
        onClick={() => void submit('config.apply')}>Aplicar</button>
    </div>
    {remove && <div className="channel-confirm" role="region" aria-label="Confirmar retirada">
      <p>¿Quitar {account ?? 'la cuenta principal'} de {channel}? La cuenta se desactivará en Gateway.</p>
      <div className="channel-actions">
        <button className="channel-button" type="button" onClick={() => setRemove(false)}>Cancelar</button>
        <button className="channel-button danger" type="button" disabled={offline} onClick={() => { setRemove(false); void submit('channel.disable'); }}>Quitar cuenta</button>
      </div>
    </div>}
  </section>;
}
