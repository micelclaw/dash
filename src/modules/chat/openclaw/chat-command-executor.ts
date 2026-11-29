/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · executeHelp, executeAgents, executeUsage and local session directives.
 */
import { api } from '@/services/api';
import { chatConversationModelChoices, chatModelRef, commitChatSessionSettings, conversationModelUnavailableLabel,
  readChatModelCatalog, readNativeChatConfiguration, readPreparedChatConfiguration,
  type ChatSettingsPatch, type NativeChatCommand, type NativeChatConfiguration } from '@/services/openclaw-react-chat.service';
import type { ChatSendScope } from './chat-send-contract';
import { hidePresentedChatHistory } from './chat-history-registry';
import { formatChatFastModeStatus } from './chat-model-speed';
import { reportChatSubagents, type ChatSubagentObservation } from './chat-subagent-observation';

const localCommands = ['help', 'commands', 'agents', 'subagents', 'usage', 'clear', 'model', 'models', 'think', 'fast', 'verbose'] as const;
type LocalCommand = typeof localCommands[number];
const isNative = (command: NativeChatCommand) => command.source !== 'skill' && command.source !== 'plugin';
export const canSelectChatCommand = (command: NativeChatCommand) =>
  isNative(command) && (command.name === 'goal' || command.name === 'status' || command.name === 'stop' || command.name === 'btw' ||
    localCommands.some(name => name === command.name));

export function readChatStopCommand(text: string, commands: readonly NativeChatCommand[] | undefined) {
  return /^\/stop$/iu.test(text.trim()) && commands?.some(command => isNative(command) && command.name === 'stop') === true;
}

/** e31bbf0 · companion-question.ts. A blank question opens the rail. */
export function readChatCompanionCommand(text: string, commands: readonly NativeChatCommand[] | undefined) {
  const trimmed = text.trim();
  const match = /^\/(?:btw|side)(?::|\s|$)/iu.exec(trimmed);
  if (match && commands?.some(command => isNative(command) && command.name === 'btw')) {
    return trimmed.slice(match[0].length).trim();
  }
}

export function presentChatCommands(commands: readonly NativeChatCommand[] | undefined): NativeChatCommand[] | undefined {
  if (!commands) return;
  const description = 'Oculta los mensajes anteriores sólo en la vista. Conserva la conversación.';
  const clear = commands.find(command => isNative(command) && command.name === 'clear');
  if (clear) return commands.map(command => command === clear ? { ...command, description } : command);
  if (commands.some(command => !isNative(command) && command.name === 'clear')) return [...commands];
  return [...commands, { name: 'clear', description, source: 'native', category: 'session', acceptsArgs: false }];
}

export function readLocalChatCommand(text: string, commands: readonly NativeChatCommand[] | undefined): { name: LocalCommand; args: string } | undefined {
  const match = /^\s*\/([A-Za-z0-9_-]+)(?:\s+(.*))?\s*$/u.exec(text);
  const typed = match?.[1]?.toLowerCase();
  if (!typed) return;
  const matches = (command: NativeChatCommand) => command.name === typed ||
    command.textAliases?.some(alias => alias.replace(/^\//u, '').toLowerCase() === typed);
  const builtin = commands?.find(command => isNative(command) && matches(command));
  const name = localCommands.find(command => command === (builtin?.name ?? typed));
  if (!builtin && name !== 'help' && name !== 'commands' && name !== 'agents' && name !== 'usage' && name !== 'clear' &&
      name !== 'model' && name !== 'models') return;
  if (!builtin && commands?.some(matches)) return;
  return name && { name, args: match?.[2]?.trim() ?? '' };
}

export async function executeLocalChatCommand(input: NonNullable<ReturnType<typeof readLocalChatCommand>>, scope: ChatSendScope,
  commands: readonly NativeChatCommand[], signal: AbortSignal): Promise<{
    title: string; lines: string[]; warning?: string; configuration?: NativeChatConfiguration;
  }> {
  const { name, args } = input;
  if (name === 'help' || name === 'commands') {
    return { title: 'Comandos disponibles', lines: commands.length ? commands.map(command =>
      `/${command.name} · ${command.description}${canSelectChatCommand(command) ? '' : ' · No disponible en este Chat'}`)
      : [...localCommands, 'status'].map(command => `/${command}`) };
  }
  if (name === 'agents') {
    const { data } = await api.get<{ data: { display_name: string; name: string }[] }>('/managed-agents', undefined, { signal });
    return { title: 'Tus agentes', lines: data.map(agent => agent.display_name || agent.name) };
  }
  if (name === 'subagents') {
    const title = 'Subagentes de esta conversación';
    if (args && args.toLowerCase() !== 'list') return { title, lines: [], warning: 'Usa /subagents list para consultar las ejecuciones de esta conversación.' };
    const { data } = await api.get<{ data: ChatSubagentObservation }>(
      `/conversations/threads/${encodeURIComponent(scope.conversationId)}/subagents`, undefined, { signal });
    signal.throwIfAborted();
    if (data.session_id !== scope.sessionId) return { title, lines: [], warning: 'La sesión cambió. Vuelve a abrir la conversación.' };
    return { title, lines: reportChatSubagents(data) };
  }
  if (name === 'clear') {
    if (args) return { title: 'Limpiar la vista', lines: [], warning: 'Escribe /clear sin argumentos.' };
    if (!hidePresentedChatHistory(scope, scope.sessionId)) {
      return { title: 'No se pudo limpiar la vista', lines: [], warning: 'Abre una conversación con historial e inténtalo de nuevo.' };
    }
    return { title: 'Mensajes anteriores ocultos', lines: [] };
  }

  const read = () => scope.initialAgent ? readPreparedChatConfiguration(scope, signal)
    : readNativeChatConfiguration(scope.conversationId, { session_key: scope.sessionKey, session_id: scope.sessionId }, signal);
  const before = await read();
  if (name === 'usage') {
    const available = before.usageReport?.state !== 'unavailable';
    const count = (value: number | undefined) => available && typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
    const input = count(before.inputTokens);
    const output = count(before.outputTokens);
    const total = input !== undefined && output !== undefined ? input + output : undefined;
    const lastPrompt = count(before.contextBudgetStatus?.promptBudgetBeforeReserve);
    const contextLimit = lastPrompt || count(before.contextTokens);
    const context = count(before.totalTokens);
    const fresh = before.totalTokensFresh !== false;
    const number = new Intl.NumberFormat('es');
    const show = (value: number | undefined) => value === undefined ? 'Sin dato' : number.format(value);
    const lines = [
      `Tokens de entrada · ${show(input)}`,
      `Tokens de salida · ${show(output)}`,
      `Total acumulado · ${show(total)}${!fresh && total !== undefined ? ' (última lectura)' : ''}`,
    ];
    if (fresh && context !== undefined && contextLimit) lines.push(
      `${lastPrompt ? 'Presupuesto del último prompt' : 'Contexto'} · ${number.format(context)} de ${number.format(contextLimit)} tokens`);
    if (before.model) lines.push(`Modelo · ${before.model}`);
    return { title: 'Uso de esta sesión', lines };
  }
  const agentId = before.agentId ?? scope.sessionKey.split(':')[1];
  const inherited = ['inherit', 'default', 'heredar'].includes(args.toLowerCase());
  let patch: ChatSettingsPatch | undefined;
  if (name === 'model' || name === 'models') {
    const catalog = await readChatModelCatalog({ key: scope.sessionKey, sessionId: scope.sessionId, agentId }, signal);
    const title = 'Modelos de esta sesión';
    if (catalog.sessionModelRevision !== before.sessionModelRevision) {
      return { title, lines: [], warning: 'La sesión cambió. Vuelve a consultar su modelo.' };
    }
    const unavailable = catalog.catalogStatus !== 'confirmed' || catalog.membershipStatus === 'unavailable';
    const options = catalog.models.map(model => chatModelRef(model.id, model.provider));
    const facts = [
      ...(catalog.agentDefaultModel ? [`Predeterminado del agente · ${catalog.agentDefaultModel}`] : []),
      ...(catalog.currentModelStatus === 'not_selectable' ? [`Modelo actual · ya no seleccionable · ${catalog.currentModel}`] : []),
    ];
    const chosen = options.find(model => model === args);
    if (name === 'models' || !inherited && (!chosen || unavailable)) {
      const lines = chatConversationModelChoices(catalog).map(row => {
        const ref = chatModelRef(row.id, row.provider);
        return options.includes(ref) && !unavailable ? ref
          : `${ref} · ${conversationModelUnavailableLabel(unavailable ? 'availability_unknown' : row.unavailableReason)}`;
      });
      return { title, lines: [...facts, ...lines], ...(unavailable ? { warning: 'Disponibilidad de modelos sin comprobar.' }
        : name === 'model' && args ? { warning: 'Escribe el identificador completo de un modelo disponible o elige Heredar.' } : {}) };
    }
    patch = { model: inherited ? null : chosen! };
  } else if (name === 'think') {
    const options = before.thinkingLevels?.map(level => level.id) ?? [];
    if (!inherited && !options.includes(args.toLowerCase())) return { title: 'Razonamiento de esta sesión', lines: options,
      ...(args && { warning: 'Selecciona uno de los niveles que admite el modelo.' }) };
    patch = { thinkingLevel: inherited ? null : args.toLowerCase() };
  } else if (name === 'fast') {
    if (!args || args.toLowerCase() === 'status') return { title: 'Velocidad de esta sesión', lines: [formatChatFastModeStatus(before)] };
    const value = { on: true, off: false, auto: 'auto', ultrafast: 'ultrafast', ultra: 'ultrafast' } as const;
    const option = Object.entries(value).find(([key]) => key === args.toLowerCase())?.[1];
    if (!inherited && option === undefined) return { title: 'Modo rápido', lines: [...Object.keys(value), 'heredar'],
      ...(args && { warning: 'Selecciona un valor de modo rápido.' }) };
    patch = { fastMode: inherited ? null : option! };
  } else {
    const options = ['off', 'on', 'full'] as const;
    const option = options.find(value => value === args.toLowerCase());
    if (!inherited && !option) return { title: 'Detalle de las respuestas', lines: [...options, 'heredar'],
      ...(args && { warning: 'Selecciona un nivel de detalle.' }) };
    patch = { verboseLevel: inherited ? null : option! };
  }
  await commitChatSessionSettings(before, patch, signal);
  const after = await read();
  const value = 'model' in patch ? after.modelOverrideSource === 'user' && after.model && after.modelProvider
    ? chatModelRef(after.model, after.modelProvider) : null
    : 'thinkingLevel' in patch ? after.thinkingLevel ?? null
      : 'fastMode' in patch ? after.fastMode ?? null
        : after.verboseLevel ?? null;
  const expected = Object.values(patch)[0];
  if (value !== expected) return { title: 'Cambio sin confirmar por lectura', lines: [],
    warning: 'Comprueba la configuración de la sesión antes de volver a enviar la orden.' };
  return { title: 'Configuración de sesión actualizada', configuration: after, lines: ['fastMode' in patch ? formatChatFastModeStatus(after)
    : value === null ? 'Hereda el valor predeterminado.' : String(value)] };
}
