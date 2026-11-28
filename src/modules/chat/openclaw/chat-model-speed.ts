/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · lib/chat/model-select-state.ts and lib/model-runtime-choice.ts.
 */
import type { ChatModelChoice, NativeChatConfiguration } from '@/services/openclaw-react-chat.service';

type Speed = boolean | 'auto' | 'ultrafast';
export type SpeedOption = { value: boolean | 'ultrafast' | null; label: string; disabled?: boolean };

const mappedProviders = new Set(['anthropic', 'minimax', 'minimax-portal', 'openai', 'xai']);

function speed(value: NativeChatConfiguration['fastMode']): Speed | undefined {
  if (typeof value === 'boolean' || value === 'auto' || value === 'ultrafast') return value;
}

export function formatChatFastModeStatus(config: NativeChatConfiguration) {
  const mode = speed(config.effectiveFastMode) ?? speed(config.fastMode);
  const value = mode === 'auto' ? `Automática (${config.fastAutoOnSeconds ?? 60} s)`
    : mode === 'ultrafast' ? 'Ultrarrápida' : mode === true ? 'Rápida' : 'Estándar';
  const source = { session: 'Sesión', agent: 'Agente', config: 'Modelo', default: 'Predeterminado' };
  const origin = config.effectiveFastModeSource;
  return `Velocidad actual · ${value}${origin && Object.hasOwn(source, origin) ? ` · ${source[origin as keyof typeof source]}` : ''}`;
}

export function resolveChatModelSpeed(config: NativeChatConfiguration, choices: ChatModelChoice[]) {
  const provider = config.modelProvider?.toLowerCase();
  const model = config.model?.toLowerCase();
  const qualifiedModel = model && (model.startsWith(`${provider}/`) ? model : `${provider}/${model}`);
  const runtimeId = config.agentRuntime?.id;
  const selected = choices.filter(choice => {
    const id = choice.id.toLowerCase();
    const catalogProvider = choice.provider.toLowerCase();
    return provider === catalogProvider && (id.startsWith(`${provider}/`) ? id : `${provider}/${id}`) === qualifiedModel;
  }).map(choice => ({ choice, runtime: !runtimeId || choice.agentRuntime?.id === runtimeId
    ? choice : choice.runtimeChoices?.find(candidate => candidate.agentRuntime.id === runtimeId) }));
  const offeredSupport = new Set(selected.map(({ choice, runtime }) => (runtime ?? choice).supportsFastMode));
  const supported = (offeredSupport.size === 1 ? [...offeredSupport][0] : undefined) ?? mappedProviders.has(provider ?? '');
  const every = (match: (runtime: (typeof selected)[number]['runtime']) => boolean) =>
    selected.length > 0 && selected.every(({ runtime }) => match(runtime));
  const canRecover = every(runtime => runtime?.supportsServiceTierRecovery === true);
  const standardOnly = every(runtime => Boolean(runtime?.serviceTiers && !runtime.serviceTiers.some(tier =>
    tier === 'priority' || tier === 'ultrafast') && (canRecover || runtime.supportsFastMode === false &&
    runtime.serviceTiers.length === 1 && runtime.serviceTiers[0] === 'default')));
  const ultraUnavailable = every(runtime => runtime?.serviceTiers !== undefined && !runtime.serviceTiers.includes('ultrafast'));
  const ultraOffered = supported && every(runtime => runtime?.available === true && runtime.serviceTiers?.includes('ultrafast') === true);
  const saved = speed(config.fastMode);
  const observed = speed(config.effectiveFastMode) ?? saved;
  const effective = standardOnly ? false : observed === 'ultrafast' && canRecover && ultraUnavailable && supported ? true : observed;
  const active = effective === true || effective === 'auto' || effective === 'ultrafast';
  const selectedMode = provider === 'openai' || standardOnly ? effective : saved;
  const current = selectedMode === 'auto' || selectedMode === 'ultrafast' ? selectedMode : active;
  const label = effective === 'auto' ? 'Automática' : effective === 'ultrafast' ? 'Ultrarrápida' : active ? 'Rápida'
    : provider === 'openai' || saved === false || standardOnly ? 'Estándar' : 'Predeterminada';
  const requestedTier = effective === 'ultrafast' ? 'ultrafast' : active ? 'priority' : undefined;
  const observation = selected.flatMap(({ runtime }) => runtime?.serviceTierObservations ?? [])
    .find(value => value.requestedTier === requestedTier);
  const options: SpeedOption[] = [{ value: supported || standardOnly ? false : null, label: 'Estándar' }];
  if (supported || standardOnly) options.push({ value: true, label: 'Rápida' });
  if (ultraOffered || ultraUnavailable || current === 'ultrafast') {
    options.push({ value: 'ultrafast', label: 'Ultrarrápida', disabled: ultraUnavailable || !ultraOffered });
  }
  return {
    visible: standardOnly || supported || saved !== undefined, locked: standardOnly, active, label, current, options,
    hint: observation ? observation.responseTier
      ? `El proveedor respondió con el nivel ${observation.responseTier} para la velocidad ${label.toLowerCase()}.`
      : `El proveedor rechazó la velocidad ${label.toLowerCase()} en el último intento.` : undefined,
  };
}
