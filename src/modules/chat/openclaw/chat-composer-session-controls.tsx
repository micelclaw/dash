/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-model-picker-panel.tsx, chat-effort-picker.tsx and chat-permission-picker.tsx.
 */
import { Check, ChevronDown, Cpu, Gauge, Lock, RotateCcw, Search, Settings2, ShieldAlert, ShieldCheck, ShieldEllipsis, ShieldQuestion, Zap } from 'lucide-react';
import { createElement, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { getProviderIcon } from '@/config/provider-icons';
import { PROVIDER_COLORS, PROVIDER_LABELS } from '@/modules/gateway/tabs/models/constants';
import { nativeManagementHref } from '@/services/native-shell-contract';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ApiError } from '@/services/api';
import { useAuthStore } from '@/stores/auth.store';
import { useWebSocket } from '@/hooks/use-websocket';
import {
  chatConversationModelChoices, chatModelRef, commitChatSessionSettings, conversationModelUnavailableLabel,
  readChatModelCatalog, readNativeChatConfiguration, readPreparedChatConfiguration,
  type ChatModelAccount, type ChatModelCatalog, type ChatModelChoice, type ChatSettingsPatch, type NativeChatConfiguration,
} from '@/services/openclaw-react-chat.service';
import type { ChatSendScope } from './chat-send-contract';
import { resolveChatModelSpeed, type SpeedOption } from './chat-model-speed';
import { ChatModelAccounts } from './chat-model-accounts';
import './chat-composer-session-controls.css';

type Kind = 'model' | 'thinking' | 'permission';
type Current = {
  config: NativeChatConfiguration;
  choices?: ChatModelChoice[];
  modelCatalog?: ChatModelCatalog;
  speedCatalogFailed?: boolean;
};
type State = 'reading' | 'saving' | 'denied' | 'failed' | 'conflict' | 'uncertain';
const permissionOptions = [
  { id: null, label: 'Predeterminado', description: 'Usa los permisos configurados para el agente.', icon: ShieldCheck },
  { id: 'read-only', label: 'Solo lectura', description: 'Las herramientas pueden leer en el espacio de la sesión. La escritura y la ejecución quedan restringidas.', icon: ShieldEllipsis },
  { id: 'guarded', label: 'Supervisado', description: 'Una persona revisa las solicitudes que exceden los permisos del espacio de la sesión.', icon: ShieldQuestion },
  { id: 'workspace', label: 'Espacio de trabajo', description: 'Un revisor de IA evalúa las solicitudes que salen del espacio de la sesión, sujeto a la política de Micelclaw.', icon: ShieldCheck },
  { id: 'full', label: 'Acceso total', description: 'La política de Micelclaw restringe esta opción del chat.', icon: ShieldAlert },
] as const;

const lookup: Record<Kind, { title: string; icon: typeof Cpu }> = {
  permission: { title: 'Permisos', icon: ShieldCheck },
  model: { title: 'Modelo', icon: Cpu },
  thinking: { title: 'Razonamiento', icon: Gauge },
};

function modelIdentifier(choice: ChatModelChoice) {
  return chatModelRef(choice.id, choice.provider);
}

function modelContextLabel(choice: ChatModelChoice) {
  const windows = choice.contextWindows ?? [];
  return windows.find(window => window.id === choice.contextWindowDefault)?.label ??
    (windows.length === 1 ? windows[0]?.label : undefined);
}

export function ModelProviderIcon({ provider, size }: { provider: string; size: number }) {
  const color = PROVIDER_COLORS[provider.toLowerCase()] ?? 'var(--text-dim)';
  const Icon = getProviderIcon(provider);
  return Icon ? createElement(Icon, { size, style: { color, flexShrink: 0 } })
    : <Cpu size={size} style={{ color, flexShrink: 0 }} aria-hidden="true" />;
}

type PickerPatch = Exclude<ChatSettingsPatch, { verboseLevel: unknown }>;
export type CompanionPickerPatch = Exclude<PickerPatch, { permissionMode: unknown }>;
export type CompanionPickerControls = {
  config: NativeChatConfiguration;
  choices?: ChatModelChoice[];
  utilityModel?: string;
  usesUtility: boolean;
  unavailable?: boolean;
  refreshing?: boolean;
  refresh: () => void;
  select: (patch: CompanionPickerPatch) => void;
};

function observesPatch(config: NativeChatConfiguration, patch: PickerPatch) {
  if ('model' in patch) return patch.model === null ? config.modelOverrideSource !== 'user'
    : config.modelOverrideSource === 'user' && config.modelProvider && config.model && chatModelRef(config.model, config.modelProvider) === patch.model;
  if ('thinkingLevel' in patch) return (config.thinkingLevel ?? null) === patch.thinkingLevel;
  if ('fastMode' in patch) return (config.fastMode ?? null) === patch.fastMode;
  return (config.permissionMode ?? null) === patch.permissionMode && !config.permissionModePending;
}

function SpeedSegments({ options, current, locked, pending, onSelect }: { options: SpeedOption[];
  current: boolean | 'auto' | 'ultrafast'; locked: boolean; pending: boolean; onSelect: (value: SpeedOption['value']) => void }) {
  const selected = (option: SpeedOption) => (option.value ?? false) === current;
  const tabStop = options.find(option => !option.disabled && selected(option)) ?? options.find(option => !option.disabled);
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (pending || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
      !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'));
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + direction + buttons.length) % buttons.length;
    buttons[next]?.focus();
    buttons[next]?.click();
  };
  return <div className="chat-session-picker__speed">
    <span>Velocidad</span>
    <div role="radiogroup" aria-label="Velocidad" onKeyDown={move}>
      {options.map(option => <button key={option.label} type="button" role="radio" aria-checked={selected(option)}
        aria-disabled={pending || undefined} disabled={locked || option.disabled} tabIndex={option === tabStop ? 0 : -1}
        title={option.disabled ? 'Esta velocidad no está disponible para el modelo y la cuenta actuales' : undefined}
        onClick={() => { if (!pending) onSelect(option.value); }}>
        {option.value && <Zap size={11} aria-hidden="true" />}{option.label}
      </button>)}
    </div>
  </div>;
}

function errorState(error: unknown, write: boolean): State {
  if (error instanceof ApiError) {
    if (error.status === 403 || error.status === 404 || error.code === 'NATIVE_CHAT_READ_ONLY') return 'denied';
    if (error.status === 409) return 'conflict';
    if (error.status && error.status < 500) return 'failed';
  }
  return write ? 'uncertain' : 'failed';
}

export function ChatSessionPicker(props: { kind: Kind; scope: ChatSendScope; readOnly?: boolean; observedLabel?: string;
  observedProvider?: string; observedModelRevision?: string; initiallyOpen?: boolean; initiallySpeedOnly?: boolean;
  onSettingsObserved?: (configuration: NativeChatConfiguration) => void;
  companion?: CompanionPickerControls }) {
  const { scope } = props;
  return <Picker key={JSON.stringify([scope.principal, scope.sessionKey, scope.sessionId, props.kind])} {...props} />;
}

function Picker({ kind, scope, readOnly: viewer, observedLabel, observedProvider, observedModelRevision, initiallyOpen = false, initiallySpeedOnly = false,
  onSettingsObserved, companion }: Parameters<typeof ChatSessionPicker>[0]) {
  const role = useAuthStore(state => state.user?.role);
  const canManageProviders = role === 'admin' || role === 'owner';
  const { conversationId, sessionKey, sessionId, initialAgent } = scope;
  const [open, setOpen] = useState(initiallyOpen);
  const membershipChanged = useWebSocket('gateway.conversation_models.changed');
  const [request, setRequest] = useState(0);
  const [search, setSearch] = useState('');
  const [expandedProviders, setExpandedProviders] = useState<Record<string, boolean>>({});
  const [previewEffort, setPreviewEffort] = useState<number>();
  const [sessionCurrent, setCurrent] = useState<Current>();
  const [sessionState, setState] = useState<State | undefined>(initiallyOpen ? 'reading' : undefined);
  const current: Current | undefined = companion ? { config: companion.config, choices: companion.choices } : sessionCurrent;
  const state = companion ? companion.unavailable ? 'failed' : (companion.refreshing && !companion.choices ? 'reading' : undefined) : sessionState;
  const usesCompanion = Boolean(companion);
  const write = useRef<AbortController | undefined>(undefined);
  const modelSearch = useRef<HTMLInputElement>(null);
  const effortDrag = useRef(false);
  useEffect(() => {
    if ((!open && kind !== 'model') || usesCompanion) return;
    const controller = new AbortController();
    const expected = { session_key: sessionKey, session_id: sessionId };
    const observe = initialAgent ? readPreparedChatConfiguration({ sessionKey, sessionId }, controller.signal)
      : readNativeChatConfiguration(conversationId, expected, controller.signal);
    void observe.then(async config => {
      let speedCatalogFailed = false;
      const catalog = (kind === 'model' || kind === 'thinking') && config.agentId && !config.runtimeSelectionLocked
        ? await readChatModelCatalog({ key: sessionKey, sessionId, agentId: config.agentId }, controller.signal)
          .catch(error => {
            if (kind === 'model' && error instanceof ApiError && (error.status === 403 || error.status === 409)) throw error;
            speedCatalogFailed = true;
            return undefined;
          })
        : undefined;
      if (!controller.signal.aborted) {
        if (catalog?.sessionModelRevision && catalog.sessionModelRevision !== config.sessionModelRevision) {
          setState('conflict');
          return;
        }
        const verified = catalog?.catalogStatus === 'confirmed' && catalog.membershipStatus !== 'unavailable';
        setCurrent(previous => ({
          config, choices: verified ? catalog.models : previous?.config.sessionModelRevision === config.sessionModelRevision ? previous?.choices : undefined,
          modelCatalog: catalog && { ...catalog,
            members: catalog.membershipStatus === 'unavailable' && previous?.modelCatalog?.members ? previous.modelCatalog.members : catalog.members,
            accountSelection: catalog.accountSelection ??
              (previous?.config.sessionModelRevision === config.sessionModelRevision ? previous?.modelCatalog?.accountSelection : undefined) },
          speedCatalogFailed: speedCatalogFailed || !verified,
        }));
        setState(kind === 'model' && speedCatalogFailed ? 'failed' : undefined);
      }
    }).catch(error => {
      if (!controller.signal.aborted) {
        setCurrent(undefined);
        setState(errorState(error, false));
      }
    });
    return () => controller.abort();
  }, [conversationId, initialAgent, kind, open, observedModelRevision, request, sessionId, sessionKey, usesCompanion, membershipChanged]);
  useEffect(() => () => write.current?.abort(), []);

  const commit = async (patch: PickerPatch, account?: ChatModelAccount) => {
    if (!current || state || viewer || write.current || current.config.archived ||
        current.config.sharingRole === 'viewer' || kind === 'model' && current.config.runtimeSelectionLocked ||
        account && current.config.hasActiveRun || 'fastMode' in patch && (current.speedCatalogFailed || current.config.hasActiveRun || current.config.runtimeSelectionLocked)) return;
    if (companion) {
      if ('permissionMode' in patch || account) return;
      companion.select(patch);
      if (kind !== 'thinking') setOpen(false);
      return;
    }
    if (!account && observesPatch(current.config, patch)) {
      if (kind !== 'thinking') setOpen(false);
      return;
    }
    const controller = new AbortController();
    write.current = controller;
    const before = current.config;
    setState('saving');
    let confirmed = false;
    try {
      await commitChatSessionSettings(before, patch, controller.signal, account && { authProfileId: account.authProfileId, cursor: account.cursor });
      confirmed = true;
      const config = scope.initialAgent ? await readPreparedChatConfiguration(scope, controller.signal)
        : await readNativeChatConfiguration(conversationId, { session_key: sessionKey, session_id: sessionId }, controller.signal);
      const catalog = 'model' in patch ? await readChatModelCatalog({ key: sessionKey, sessionId, agentId: config.agentId }, controller.signal) : undefined;
      if (controller.signal.aborted) return;
      setCurrent({ ...current, config, ...(catalog && { choices: catalog.models, modelCatalog: catalog }) });
      const selectedAccount = catalog?.accountSelection;
      const selectedModel = config.model && config.modelProvider && chatModelRef(config.model, config.modelProvider);
      const observed = account ? 'model' in patch && patch.model === `${selectedModel}@${account.authProfileId}` &&
        selectedAccount?.kind === 'personal' && selectedAccount.authProfileId === account.authProfileId : observesPatch(config, patch);
      setState(observed ? undefined : 'uncertain');
      onSettingsObserved?.(config);
      if (observed && kind !== 'thinking') setOpen(false);
    } catch (error) {
      if (!controller.signal.aborted) setState(confirmed ? 'uncertain' : errorState(error, true));
    } finally {
      if (write.current === controller) write.current = undefined;
    }
  };

  const config = current?.config;
  const inheritedModel = companion ? companion.usesUtility : config?.modelOverrideSource !== 'user';
  const modelCatalog = current?.modelCatalog;
  const selectedModel = modelCatalog?.currentModel ??
    (config?.model && config.modelProvider ? chatModelRef(config.model, config.modelProvider) : undefined);
  const effectiveProvider = selectedModel?.split('/')[0] ?? observedProvider;
  const defaultModel = modelCatalog?.agentDefaultModel ?? (inheritedModel ? selectedModel : undefined);
  const modelName = (ref: string | undefined) => (modelCatalog?.catalog ?? current?.choices)?.find(choice =>
    modelIdentifier(choice) === ref)?.name ?? ref;
  const defaultModelName = modelName(defaultModel);
  const missingCurrent = modelCatalog?.currentModelStatus === 'not_selectable';
  const catalogUnavailable = modelCatalog?.catalogStatus === 'unavailable' || modelCatalog?.membershipStatus === 'unavailable';
  const controls = lookup[kind];
  const modelSpeed = kind === 'thinking' && config ? resolveChatModelSpeed(config, current?.choices ?? []) : undefined;
  const speedOnly = config ? Boolean(modelSpeed?.visible && !config.thinkingLevels?.length) : initiallySpeedOnly;
  const pickerTitle = speedOnly ? 'Velocidad' : controls.title;
  const TriggerIcon = kind === 'permission'
    ? (permissionOptions.find(option => option.id === (config?.permissionMode ?? null))?.icon ?? controls.icon)
    : speedOnly ? Zap : controls.icon;
  const thinking = config?.thinkingLevel ?? config?.thinkingDefault;
  const triggerLabel = (kind === 'model' ? modelName(selectedModel)
    : kind === 'thinking' ? speedOnly ? 'Velocidad' : config?.thinkingLevels?.find(level => level.id === thinking)?.label
      : undefined) ?? observedLabel;
  const triggerTitle = [triggerLabel, modelSpeed?.active || speedOnly ? modelSpeed?.label : undefined, modelSpeed?.hint].filter(Boolean).join(' · ');
  const locked = kind === 'model' && config?.runtimeSelectionLocked || config?.archived || config?.sharingRole === 'viewer' || viewer;
  const disabled = Boolean(state || locked);
  const stops = config?.thinkingLevels ?? [];
  const observedEffortIndex = stops.findIndex(level => level.id === thinking);
  const effortIndex = Math.max(0, observedEffortIndex);
  const choiceFilter = search.trim().toLowerCase();
  const modelGroups = new Map<string, ChatModelChoice[]>();
  if (kind === 'model') for (const model of modelCatalog ? chatConversationModelChoices(modelCatalog) : current?.choices ?? []) {
    if (!`${model.provider} ${model.name} ${model.id}`.toLowerCase().includes(choiceFilter)) continue;
    const values = modelGroups.get(model.provider) ?? [];
    values.push(model);
    modelGroups.set(model.provider, values);
  }
  const providerGroups = [...modelGroups].sort(([a], [b]) => Number(b === config?.modelProvider) - Number(a === config?.modelProvider));
  const onPickerKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-picker-choice]:enabled')];
    if (kind === 'permission' && /^[1-5]$/u.test(event.key)) {
      const button = rows.find(row => row.dataset.pickerChoice === event.key);
      if (button) { event.preventDefault(); button.click(); }
      return;
    }
    if (target === modelSearch.current && event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return;
    if (target === modelSearch.current && event.key === 'Enter' && choiceFilter && rows[0]) {
      event.preventDefault(); rows[0].click(); return;
    }
    const index = rows.findIndex(row => row === target);
    if (!rows.length || (index < 0 && target !== modelSearch.current) ||
        !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'ArrowUp' && index === 0 && modelSearch.current) { modelSearch.current.focus(); return; }
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 :
      index < 0 ? (event.key === 'ArrowDown' ? 0 : rows.length - 1) :
        (index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
    rows[next]?.focus();
  };
  const selectEffort = (index: number) => {
    const level = stops[index];
    setPreviewEffort(undefined);
    if (level && index !== observedEffortIndex) void commit({ thinkingLevel: level.id });
  };
  const refresh = () => {
    modelSearch.current?.focus();
    if (companion) { companion.refresh(); return; }
    setState('reading');
    setRequest(value => value + 1);
  };

  return <Popover open={open} onOpenChange={value => {
    if (write.current) return;
    setOpen(value);
    if (value) {
      setSearch('');
      setExpandedProviders({});
      if (!companion) setState('reading');
      else if (!companion.choices && !companion.refreshing) companion.refresh();
    }
  }}>
    <PopoverTrigger asChild>
      <button type="button" className="btn btn--ghost" data-chat-picker={kind} aria-label={pickerTitle} title={triggerTitle || pickerTitle}>
        {kind === 'model' && effectiveProvider ? <ModelProviderIcon provider={effectiveProvider} size={15} />
          : <TriggerIcon size={16} aria-hidden="true" />}
        {kind === 'thinking' && !speedOnly && modelSpeed?.active && <Zap size={10} className="chat-session-picker__speed-indicator" aria-hidden="true" />}
        {kind !== 'permission' && <><span className="chat-composer-picker-label">{triggerLabel ?? pickerTitle}</span><ChevronDown size={12} aria-hidden="true" /></>}
      </button>
    </PopoverTrigger>
    <PopoverContent className="chat-session-picker" data-kind={kind} aria-label={pickerTitle} align={kind === 'permission' ? 'start' : 'end'}
      side="top" collisionPadding={12} sideOffset={6} onKeyDown={onPickerKey}
      onOpenAutoFocus={event => {
        if (kind !== 'model') return;
        event.preventDefault();
        modelSearch.current?.focus();
      }}
      style={{ width: `min(${kind === 'permission' ? 440 : kind === 'model' ? 340 : 330}px, calc(100vw - 24px))`,
        padding: kind === 'permission' ? 6 : 8, borderRadius: 14, background: 'var(--surface)',
        boxShadow: '0 3px 12px color-mix(in srgb, var(--text) 10%, transparent)' }}>
      {kind === 'permission' && <header><h3>Permisos de ejecución</h3>
        <a href="https://docs.openclaw.ai/gateway/permission-modes" target="_blank" rel="noopener noreferrer">Más información</a></header>}
      {state === 'reading' && <p role="status">{companion ? 'Consultando los modelos…' : 'Consultando la sesión…'}</p>}
      {state === 'saving' && <p role="status">Guardando en la sesión…</p>}
      {state === 'denied' && <p role="alert">Esta sesión no permite cambiar esta opción.</p>}
      {state === 'conflict' && <p role="alert">La sesión cambió. Consulta sus valores actuales.</p>}
      {state === 'uncertain' && <p role="alert">El cambio no se pudo comprobar. Consulta el estado antes de repetirlo.</p>}
      {state === 'failed' && <p role="alert">No se pudo consultar o cambiar esta opción.</p>}
      {state && !['reading','saving','denied'].includes(state) && <button className="btn" type="button" onClick={refresh}>Comprobar estado</button>}
      {kind === 'model' && <label className="chat-session-picker__search"><Search size={14} aria-hidden="true" />
        <input ref={modelSearch} type="search" aria-label="Buscar modelos" placeholder="Buscar modelos" value={search}
          onChange={event => setSearch(event.currentTarget.value)} /></label>}
      {config && kind === 'model' && <div className="chat-session-picker__models">
        {(!companion || companion.utilityModel) &&
          (!choiceFilter || (companion ? `modelo auxiliar predeterminado ${companion.utilityModel}` :
            `modelo predeterminado del agente ${defaultModelName ?? ''}`)
            .toLowerCase().includes(choiceFilter)) &&
          <button className="chat-session-picker__option" data-picker-choice="default" type="button" aria-pressed={inheritedModel}
            disabled={disabled} onClick={() => void commit({ model: null })}><span>{companion
              ? 'Modelo auxiliar predeterminado' : 'Predeterminado del agente'}</span>
            {(companion?.utilityModel ?? defaultModelName) && <small>{companion?.utilityModel ?? defaultModelName}</small>}
            {inheritedModel && <Check size={14} aria-hidden="true" />}</button>}
        {missingCurrent && (!choiceFilter || selectedModel?.toLowerCase().includes(choiceFilter)) &&
          <p className="chat-session-picker__current-model" role="status">Modelo actual · ya no seleccionable
            {selectedModel && <small>{selectedModel}</small>}</p>}
        {providerGroups.map(([provider, group]) => {
          const expanded = Boolean(choiceFilter) || (expandedProviders[provider] ?? (provider === config.modelProvider || providerGroups.length === 1));
          const ordered = [...group].sort((a, b) => Number(modelIdentifier(b) === selectedModel) - Number(modelIdentifier(a) === selectedModel));
          return <section key={provider} aria-label={provider}><div className="chat-session-picker__provider">
            <button type="button" aria-expanded={expanded} onClick={() => setExpandedProviders(previous => ({ ...previous, [provider]: !expanded }))}>
              <ModelProviderIcon provider={provider} size={14} /> <span>{PROVIDER_LABELS[provider] ?? provider}</span>
              {group.length} <ChevronDown size={11} aria-hidden="true" />
            </button>
            {!companion && (canManageProviders ? <Link className="btn btn--ghost btn--icon" aria-label={`Configurar proveedor ${provider}`}
            to={nativeManagementHref({ kind: 'models', section: 'advanced', provider })} state={{ fromChat: conversationId }}>
            <Settings2 size={15} aria-hidden="true" />
          </Link> : <button type="button" className="btn btn--ghost btn--icon" disabled
            title="Sólo los administradores pueden configurar proveedores" aria-label={`Configurar proveedor ${provider}`}>
            <Settings2 size={15} aria-hidden="true" /></button>)}
          </div>
          {expanded && ordered.map(choice => {
            const id = modelIdentifier(choice);
            const selected = id === selectedModel;
            const selectable = companion ? choice.available !== false && choice.manualSelectionAllowed !== false
              : !catalogUnavailable && choice.available === true && choice.manualSelectionAllowed === true;
            return <button key={id} data-picker-choice={id} type="button" className="chat-session-picker__option chat-session-picker__model"
              aria-pressed={selected && !inheritedModel} disabled={disabled || !selectable} onClick={() => void commit({ model: id })}>
              <span className="chat-session-picker__model-title" title={choice.name}>
                <ModelProviderIcon provider={choice.provider} size={14} /><span>{choice.name}</span>
              </span>
              {modelContextLabel(choice) && <small>{modelContextLabel(choice)}</small>}
              {!selectable && <small>{conversationModelUnavailableLabel(catalogUnavailable ? 'availability_unknown' : choice.unavailableReason)}</small>}
              {selected && !inheritedModel && <Check size={14} aria-hidden="true" />}
            </button>;
          })}</section>;
        })}
        {catalogUnavailable && <p role="status">Disponibilidad de modelos sin comprobar.
          <button type="button" className="btn" onClick={refresh}>Volver a consultar</button></p>}
        {!catalogUnavailable && !modelGroups.size && !state && <p>{choiceFilter ? 'No hay modelos que coincidan.' : 'No hay modelos seleccionables.'}</p>}
        {selectedModel && modelCatalog?.accountSelection && <ChatModelAccounts
          key={`${selectedModel}:${config.sessionModelRevision ?? ''}`}
          target={{ key: sessionKey, sessionId, agentId: config.agentId, modelRevision: config.sessionModelRevision }}
          selection={modelCatalog.accountSelection} search={choiceFilter} disabled={disabled || Boolean(config.hasActiveRun)}
          manage={canManageProviders && config.modelProvider ? { url: nativeManagementHref({ kind: 'models', section: 'advanced', provider: config.modelProvider }), conversationId } : undefined}
          onInvalidated={setState}
          onSelect={account => { void commit({ model: `${selectedModel}@${account.authProfileId}` }, account); }} />}
      </div>}
      {config && kind === 'thinking' && stops.length > 0 && <>
        <header className="chat-session-picker__effort-header"><span>Esfuerzo</span>
          <span><strong>{stops[previewEffort ?? effortIndex]?.label}</strong>
            {config.thinkingLevel && <button className="btn btn--ghost btn--icon" type="button" disabled={disabled}
              onClick={() => void commit({ thinkingLevel: null })} title={companion
                ? 'Restaurar el nivel predeterminado del modelo' : 'Restaurar el nivel predeterminado del agente'}
              aria-label={companion ? 'Restaurar el nivel predeterminado del modelo' : 'Restaurar el nivel predeterminado del agente'}>
              <RotateCcw size={13} aria-hidden="true" /></button>}</span>
        </header>
        {stops.length > 1 ? <div className="chat-session-picker__effort">
          <div className="chat-session-picker__effort-track" aria-hidden="true" style={{
            '--effort-fill': `${100 * (previewEffort ?? effortIndex) / (stops.length - 1)}%`,
          } as CSSProperties}>{stops.map(stop => <i key={stop.id} />)}</div>
          <input type="range" min={0} max={stops.length - 1} step={1} value={previewEffort ?? effortIndex}
            aria-label="Nivel de razonamiento" aria-valuetext={stops[previewEffort ?? effortIndex]?.label} disabled={disabled}
            onPointerDown={() => { effortDrag.current = true; }}
            onPointerCancel={() => { effortDrag.current = false; setPreviewEffort(undefined); }}
            onPointerUp={event => { effortDrag.current = false; selectEffort(event.currentTarget.valueAsNumber); }}
            onChange={event => {
              if (effortDrag.current) setPreviewEffort(event.currentTarget.valueAsNumber);
              else selectEffort(event.currentTarget.valueAsNumber);
            }} />
        </div> : stops.map(level => <button className="chat-session-picker__option" type="button" key={level.id}
          aria-pressed={config.thinkingLevel === level.id} disabled={disabled} onClick={() => void commit({ thinkingLevel: level.id })}>{level.label}</button>)}
      </>}
      {config && modelSpeed?.visible && <>
        <SpeedSegments options={modelSpeed.options} current={modelSpeed.current}
          locked={modelSpeed.locked || Boolean(locked || current?.speedCatalogFailed || config.hasActiveRun || config.runtimeSelectionLocked)} pending={Boolean(state)}
          onSelect={value => { void commit({ fastMode: value }); }} />
        {modelSpeed.hint && <p role="status">{modelSpeed.hint}</p>}
      </>}
      {kind === 'thinking' && current?.speedCatalogFailed && !state && <p role="status">No se pudo consultar la velocidad disponible.
        <button className="btn" type="button" onClick={refresh}>Volver a consultar</button></p>}
      {config && kind === 'permission' && <>
        {permissionOptions.map(({ id, label, description, icon: Icon }, index) => {
          const selected = id === (config.permissionMode ?? null);
          return <button className="chat-session-picker__option chat-session-picker__permission" data-picker-choice={index + 1}
            key={label} type="button" aria-pressed={selected} disabled={disabled || id === 'full' || config.permissionModePending}
            onClick={() => { if (id !== 'full') void commit({ permissionMode: id, expectedPermissionMode: config.permissionMode ?? null }); }}>
            <Icon size={16} aria-hidden="true" /><span><strong>{label}</strong><small>{description}</small></span>
            {id === 'full' ? <Lock size={14} aria-hidden="true" /> : selected && <Check size={14} aria-hidden="true" />}
          </button>;
        })}
        {config.permissionModePending && <p role="status">Hay un cambio de permisos pendiente.</p>}
      </>}
    </PopoverContent>
  </Popover>;
}
