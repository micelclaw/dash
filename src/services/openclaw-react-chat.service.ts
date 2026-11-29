import { ApiError, api } from './api';
import { webchatConversationId } from './native-shell-contract';
import type { McpAppSnapshotView } from './mcp-apps.service';

export type NativeChatReadMarker = { unread: boolean; markedAt: number | null; revision?: string };
export type NativeSessionAttention = ({ kind: 'agent'; icon: 'hand' | 'key' | 'alert' | 'flag' | 'lock' | 'hourglass'; detail: string; expiresAt: number }
  | { kind: 'failure'; status: 'failed' | 'timeout'; detail?: string }) & {
  child?: boolean; childLabel?: string; source?: { key: string; sessionId: string; agentId?: string };
};
export type NativeChatPendingInput = { id: string; run_id?: string; state: 'queued' | 'cancelled'; queued: boolean;
  accepted_at: number; text: string; sender_label?: string };
export type NativeChatPendingPage = { items: NativeChatPendingInput[]; total: number; queued_count?: number; next_before?: number };
type PendingScope = { conversationId: string; sessionKey: string; sessionId: string };
export type NativeToolOutputRef = { message_id: string; call_id: string; tool: string };

export async function readNativeToolOutput(scope: Pick<PendingScope, 'conversationId' | 'sessionId'>, ref: NativeToolOutputRef, signal: AbortSignal) {
  const { data } = await api.get<{ data: NativeToolOutputRef & { session_id: string; output: unknown; truncated: boolean } }>(
    `/conversations/threads/${encodeURIComponent(scope.conversationId)}/native-chat/tool-output`,
    { ...ref, session_id: scope.sessionId }, { signal });
  signal.throwIfAborted();
  if (data?.session_id !== scope.sessionId || data.message_id !== ref.message_id || data.call_id !== ref.call_id ||
    data.tool !== ref.tool || typeof data.truncated !== 'boolean') {
    throw new ApiError('NATIVE_CHAT_TARGET_MISMATCH', 'La salida pertenece a otra operación.');
  }
  return data;
}

export type ChatProgressCard = { session_key: string; revision: number; updated_at: number; markdown?: string;
  steps?: { step: string; status: 'pending' | 'in_progress' | 'completed' }[] };
export type ChatProgressObservation = { session_key: string; session_id: string; card: ChatProgressCard | null;
  can_clear: boolean; can_refresh: boolean };

export async function readChatProgress(scope: PendingScope, signal: AbortSignal) {
  const { data } = await api.get<{ data: ChatProgressObservation }>(`/conversations/threads/${encodeURIComponent(scope.conversationId)}/native-chat`,
    { include: 'progress', sessionId: scope.sessionId }, { signal });
  signal.throwIfAborted();
  if (data?.session_id !== scope.sessionId || data.session_key !== scope.sessionKey ||
      (data.card !== null && data.card?.session_key !== scope.sessionKey)) {
    throw new ApiError('NATIVE_PROGRESS_TARGET_MISMATCH', 'La tarjeta pertenece a otra sesión.');
  }
  return data;
}

export async function changeChatProgress(scope: PendingScope, expectedRevision: number, action: 'clear' | 'refresh') {
  const { data } = await api.post<{ data: { session_id: string; session_key: string; status: 'accepted' | 'cleared';
    revision?: number; run_id?: string } }>(`/conversations/threads/${encodeURIComponent(scope.conversationId)}/native-progress`, {
    session_id: scope.sessionId, expected_revision: expectedRevision, action, ...(action === 'refresh' && { operation_id: crypto.randomUUID() }),
  }, { timeout: 40_000 });
  if (data?.session_id !== scope.sessionId || data.session_key !== scope.sessionKey ||
      (action === 'clear' ? data.status !== 'cleared' : data.status !== 'accepted' || data.revision !== expectedRevision || !data.run_id)) {
    throw new ApiError('NATIVE_PROGRESS_UNCONFIRMED', 'No se confirmó la operación de progreso.');
  }
}

export type ChatSessionVersion = { leaf_entry_id: string; headline: string; message_count: number; updated_at?: string; active: boolean };
type ChatSessionVersionTarget = { session_key: string; session_id: string };
export type ChatSessionVersions = ChatSessionVersionTarget & { can_switch: boolean; branches: ChatSessionVersion[] };

export async function readChatSessionVersions(scope: PendingScope, signal: AbortSignal) {
  const { data } = await api.get<{ data: ChatSessionVersions }>(`/conversations/threads/${encodeURIComponent(scope.conversationId)}/native-chat`,
    { include: 'versions', sessionId: scope.sessionId }, { signal });
  signal.throwIfAborted();
  if (data?.session_id !== scope.sessionId || data.session_key !== scope.sessionKey || !Array.isArray(data.branches)) {
    throw new ApiError('NATIVE_VERSION_TARGET_MISMATCH', 'Las versiones no pertenecen a la sesión abierta.');
  }
  return data;
}

export async function switchChatSessionVersion(scope: PendingScope, activeLeaf: string, nextLeaf: string) {
  const { data } = await api.post<{ data: ChatSessionVersionTarget & { active_leaf_entry_id: string } }>(
    `/conversations/threads/${encodeURIComponent(scope.conversationId)}/native-versions/switch`,
    { session_id: scope.sessionId, active_leaf_entry_id: activeLeaf, leaf_entry_id: nextLeaf });
  if (data?.session_id !== scope.sessionId || data.session_key !== scope.sessionKey || data.active_leaf_entry_id !== nextLeaf) {
    throw new ApiError('NATIVE_VERSION_SWITCH_UNCONFIRMED', 'No se confirmó qué versión quedó activa.');
  }
}

export type NativeChatStartup = {
  session_key: string;
  session_id: string;
  session_label?: string | null;
  session_placement?: { category: string | null; topLevel: boolean };
  session_board_default?: 'split' | 'expanded' | null;
  session_appearance?: { icon: string | null; color: string | null };
  session_archived?: boolean;
  session_read_marker?: NativeChatReadMarker;
  session_has_child_runs?: boolean;
  session_attention?: NativeSessionAttention;
  session_composer?: NativeChatComposerSettings;
  session_completed_run?: { runId: string; runtimeMs: number };
  access?: 'owner' | 'participant' | 'viewer';
  commands?: NativeChatCommand[];
  pending_inputs?: NativeChatPendingPage;
  history: {
    messages: unknown[];
    olderCursor?: string;
    deltaCursor?: string;
    hasMore?: boolean;
    activeLeafEntryId?: string | null;
  };
};
export type NativeChatComposerSettings = {
  model?: string;
  modelProvider?: string;
  fastMode?: boolean | 'auto' | 'ultrafast';
  thinking?: string;
  thinkingLevels?: { id: string; label: string }[];
  reasoning?: string;
};
export type NativeChatCommand = {
  name: string;
  description: string;
  textAliases?: string[];
  category?: string;
  source?: 'native' | 'skill' | 'plugin';
  acceptsArgs?: boolean;
  args?: { name: string; required?: boolean; choices?: { value: string; label: string }[] }[];
};
export type NativeChatOlderSelector = { sessionId: string } & ({ cursor: string } | { messageId: string });

export async function readNativeChatMessage(scope: { conversationId: string; sessionKey: string; sessionId: string },
  messageId: string, signal: AbortSignal) {
  const { data } = await api.get<{ data: { session_key: string; session_id: string; message_id: string; text: string; truncated: boolean } }>(
    `/conversations/threads/${encodeURIComponent(scope.conversationId)}/native-chat`,
    { history: 'message', sessionId: scope.sessionId, messageId }, { signal });
  signal.throwIfAborted();
  if (data?.session_key !== scope.sessionKey || data.session_id !== scope.sessionId || data.message_id !== messageId ||
      typeof data.text !== 'string' || typeof data.truncated !== 'boolean') {
    throw new ApiError('NATIVE_MESSAGE_CHANGED', 'El mensaje ya no pertenece a esta sesión.');
  }
  return { text: data.text, truncated: data.truncated };
}

export async function readNativeChatInlineApp(scope: { conversationId: string; sessionKey: string; sessionId: string },
  messageId: string, viewId: string, signal: AbortSignal) {
  type Snapshot = { state: 'interactive' } | { state: 'reconstructed'; view: McpAppSnapshotView };
  const { data } = await api.get<{ data: Snapshot & { session_key: string; session_id: string; message_id: string; view_id: string } }>(
    `/conversations/threads/${encodeURIComponent(scope.conversationId)}/native-chat/app`,
    { session_id: scope.sessionId, message_id: messageId, view_id: viewId }, { signal, timeout: 25_000 });
  signal.throwIfAborted();
  if (data?.session_key !== scope.sessionKey || data.session_id !== scope.sessionId || data.message_id !== messageId || data.view_id !== viewId) {
    throw new ApiError('NATIVE_CHAT_APP_CHANGED', 'La vista ya no pertenece a esta sesión.');
  }
  if (data.state === 'interactive') return { state: data.state } as const;
  if (data.state !== 'reconstructed' || !data.view || typeof data.view.html !== 'string' || typeof data.view.sandbox_url !== 'string') {
    throw new ApiError('NATIVE_CHAT_APP_UNAVAILABLE', 'La vista de MCP Apps no está disponible.');
  }
  // Pick only display fields, even if an upstream payload contains lease-shaped values.
  const { title, html, sandbox_url, csp, tool_input, tool_result, host_context } = data.view;
  return { state: data.state, view: { title, html, sandbox_url, csp, tool_input, tool_result, host_context } } as const;
}
export type NativeChatConfiguration = {
  boardFace?: 'chat' | 'dashboard';
  boardPresentation?: 'split' | 'expanded';
  key?: string;
  sessionId?: string;
  model?: string;
  modelProvider?: string;
  activeModel?: string;
  activeModelProvider?: string;
  modelOverrideSource?: string | null;
  sessionModelRevision?: string;
  runtimeSelectionLocked?: boolean;
  agentRuntime?: { id: string; label?: string };
  contextWindow?: string;
  contextWindowDefault?: string;
  sandboxMode?: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  totalTokensFresh?: boolean;
  contextTokens?: number;
  usageReport?: { state: 'available' | 'unavailable' };
  contextBudgetStatus?: { promptBudgetBeforeReserve?: number };
  hasActiveRun?: boolean;
  thinkingLevel?: string;
  thinkingDefault?: string;
  thinkingLevels?: { id: string; label: string }[];
  fastMode?: boolean | string;
  effectiveFastMode?: boolean | string;
  effectiveFastModeSource?: string;
  fastAutoOnSeconds?: number;
  verboseLevel?: string;
  agentId?: string;
  lifecycleRevision?: string;
  archived?: boolean;
  sharingRole?: string;
  permissionMode?: 'read-only' | 'guarded' | 'workspace' | 'full';
  permissionModePending?: boolean;
  publicationReviewAvailable?: true;
};

type ChatModelRuntimeChoice = {
  available?: boolean;
  supportsFastMode?: boolean;
  supportsServiceTierRecovery?: boolean;
  serviceTiers?: string[];
  serviceTierObservations?: { requestedTier: string; responseTier?: string }[];
  agentRuntime?: { id: string };
};

export type ChatModelChoice = ChatModelRuntimeChoice & {
  id: string;
  provider: string;
  name: string;
  manualSelectionAllowed?: boolean;
  unavailableReason?: string;
  thinkingLevels?: { id: string; label: string }[];
  thinkingDefault?: string;
  contextWindows?: { id: string; label: string; contextWindow?: number }[];
  contextWindowDefault?: string;
  runtimeChoices?: (ChatModelRuntimeChoice & { agentRuntime: { id: string } })[];
};

type ChatModelTarget = { key: string; sessionId: string; agentId?: string };
export type ChatModelAccountSelection = { kind: 'automatic' | 'shared'; label: string }
  | { kind: 'personal'; label: string; authProfileId?: string };
export type ChatModelAccount = { authProfileId: string; provider: string; label: string; cursor?: string };

export type ChatModelCatalog = {
  context: { agentId: string; sessionKey?: string; authProfileId?: string };
  catalogStatus: 'confirmed' | 'unavailable';
  catalog?: ChatModelChoice[];
  models: ChatModelChoice[];
  agentDefaultModel?: string;
  currentModel?: string;
  currentModelStatus?: 'selectable' | 'not_selectable' | 'availability_unknown';
  sessionModelRevision?: string;
  accountSelection?: ChatModelAccountSelection;
};

export function chatModelRef(id: string, provider: string) {
  return id.startsWith(`${provider}/`) ? id : `${provider}/${id}`;
}

export async function readChatModelCatalog(target: ChatModelTarget, signal: AbortSignal) {
  const { data } = await api.post<{ data?: ChatModelCatalog }>(
  membershipStatus?: 'confirmed' | 'unavailable';
  members?: { ref: string; row?: ChatModelChoice; status: string; reason?: string }[];
    '/conversations/native-sessions/models', target, { signal, timeout: 30_000 });
  signal.throwIfAborted();
  if (!Array.isArray(data?.models) || data.context?.sessionKey !== target.key ||
      (target.agentId && data.context.agentId !== target.agentId)) {
    throw new ApiError('BAD_RESPONSE', 'No se pudo comprobar el catálogo de modelos de esta sesión.');
  }
  return data;
export function chatConversationModelChoices(catalog: ChatModelCatalog): ChatModelChoice[] {
  if (!catalog.members) return catalog.models;
  const selectable = new Set(catalog.models.map(row => chatModelRef(row.id, row.provider)));
  return catalog.members.map(member => {
    const [provider] = member.ref.split('/');
    const available = selectable.has(member.ref);
    return { ...member.row, id: member.ref, provider: provider!,
      name: member.row?.name || member.ref, available, manualSelectionAllowed: available,
      unavailableReason: available ? undefined : (member.reason ?? (member.status === 'selectable' ? 'unsupported-runtime' : member.status)),
    };
  });
}

export function conversationModelUnavailableLabel(reason?: string): string {
  switch (reason) {
    case 'missing-auth': case 'auth-failed': return 'Cuenta o credencial no disponible';
    case 'availability_unknown': return 'Disponibilidad sin comprobar';
    case 'not_offered': return 'Gateway todavía no lo ofrece en este contexto';
    case 'not_selectable': return 'Gateway todavía no admite la selección';
    case 'unsupported-runtime': return 'Entorno de ejecución incompatible';
    case 'cooldown': return 'En pausa temporal';
    default: return 'No disponible';
  }
}

}

export async function readChatModelChoices(target: ChatModelTarget, signal: AbortSignal) {
  const catalog = await readChatModelCatalog(target, signal);
  if (catalog.catalogStatus !== 'confirmed') throw new ApiError('MODEL_CATALOG_UNAVAILABLE', 'Disponibilidad de modelos sin comprobar.');
  return catalog.models;
}

export async function readChatModelAccounts(target: ChatModelTarget & { modelRevision: string; cursor?: string }, signal: AbortSignal) {
  const { data } = await api.post<{ data?: { accounts: ChatModelAccount[]; nextCursor?: string } }>(
    '/conversations/native-sessions/models/accounts', target, { signal });
  signal.throwIfAborted();
  if (!Array.isArray(data?.accounts)) throw new ApiError('BAD_RESPONSE', 'No se pudo comprobar el catálogo de cuentas.');
  return data;
}

export async function readDraftModelAccounts(agent: string, provider: string, cursor: string | undefined, signal: AbortSignal) {
  const { data } = await api.post<{ data?: { agent: string; provider: string; accounts: ChatModelAccount[]; nextCursor?: string } }>(
    '/conversations/native-chat/draft-model-accounts', { agent, provider, cursor }, { signal });
  signal.throwIfAborted();
  if (data?.agent !== agent || data?.provider !== provider || !Array.isArray(data.accounts)) {
    throw new ApiError('BAD_RESPONSE', 'No se pudo comprobar el catálogo de cuentas del borrador.');
  }
  return data;
}

type BoardSettingsPatch = { boardFace: 'dashboard'; boardPresentation: 'split' | 'expanded' } |
  { boardFace: 'chat'; boardPresentation: null };

export type ChatSettingsPatch = { model: string | null } | { thinkingLevel: string | null } |
  { fastMode: boolean | 'auto' | 'ultrafast' | null } | { verboseLevel: 'off' | 'on' | 'full' | null } |
  { permissionMode: Exclude<NativeChatConfiguration['permissionMode'], 'full' | undefined> | null;
    expectedPermissionMode: NonNullable<NativeChatConfiguration['permissionMode']> | null };

export async function commitChatSessionSettings(config: NativeChatConfiguration, patch: ChatSettingsPatch | BoardSettingsPatch,
  signal: AbortSignal, account?: Pick<ChatModelAccount, 'authProfileId' | 'cursor'>) {
  if (!config.key || !config.sessionId || !config.lifecycleRevision || config.sharingRole === 'viewer' || config.archived) {
    throw new ApiError('NATIVE_CHAT_READ_ONLY', 'Esta sesión no está disponible para edición.');
  }
  const target = { key: config.key, sessionId: config.sessionId, agentId: config.agentId,
    lifecycleRevision: config.lifecycleRevision, archived: false };
  if (account && !config.sessionModelRevision) throw new ApiError('NATIVE_CHAT_TARGET_MISMATCH', 'Vuelve a consultar el modelo de la sesión.');
  const { data } = await api.post<{ data?: { status: string } }>('/conversations/native-sessions/edit', {
    target, patch, ...(account && { account: { ...account, modelRevision: config.sessionModelRevision } }),
  }, { signal });
  signal.throwIfAborted();
  if (data?.status !== 'confirmed') throw new ApiError('NATIVE_CHAT_WRITE_UNCONFIRMED', 'El Gateway no confirmó el cambio.');
}

export async function readNativeChatConfiguration(conversationId: string, expected: { session_id: string; session_key: string }, signal: AbortSignal) {
  const { data } = await api.get<{ data: { session_key: string; session_id: string; configuration?: NativeChatConfiguration } }>(
    `/conversations/threads/${encodeURIComponent(conversationId)}/native-chat`, { include: 'configuration' }, { signal });
  signal.throwIfAborted();
  if (!data?.configuration || data.session_key !== expected.session_key || data.session_id !== expected.session_id ||
    data.configuration.key !== expected.session_key || data.configuration.sessionId !== expected.session_id) {
    throw new ApiError('NATIVE_CHAT_TARGET_MISMATCH', 'Cambió la sesión mientras se leía su configuración.');
  }
  return data.configuration;
}

export async function readPreparedChatConfiguration(target: { sessionId: string; sessionKey: string }, signal: AbortSignal) {
  const { sessionId, sessionKey } = target;
  const { data } = await api.post<{ data: NativeChatConfiguration }>('/conversations/native-sessions/detail', {
    key: sessionKey, sessionId, agentId: sessionKey.split(':')[1],
  }, { signal });
  signal.throwIfAborted();
  if (data?.key !== sessionKey || data.sessionId !== sessionId) {
    throw new ApiError('NATIVE_CHAT_TARGET_MISMATCH', 'Cambió la sesión preparada.');
  }
  return data;
}

/** Core verifies the human, conversation owner and physical Gateway session. */
export async function readOpenClawChatStartup(conversationId: string, signal: AbortSignal): Promise<NativeChatStartup> {
  return readOpenClawChatHistory(conversationId, { history: 'initial' }, signal);
}

export async function readOpenClawChatCommands(scope: PendingScope, signal: AbortSignal) {
  const { data } = await api.get<{ data: Pick<NativeChatStartup, 'session_key' | 'session_id' | 'commands'> }>(
    `/conversations/threads/${encodeURIComponent(scope.conversationId)}/native-chat`,
    { include: 'commands', sessionId: scope.sessionId }, { signal });
  signal.throwIfAborted();
  if (data?.session_key !== scope.sessionKey || data.session_id !== scope.sessionId || !Array.isArray(data.commands)) {
    throw new ApiError('NATIVE_CHAT_TARGET_MISMATCH', 'Cambió la sesión mientras se leían sus comandos.');
  }
  return data.commands;
}

export async function readNewChatCommands(agent: string, signal: AbortSignal) {
  const { data } = await api.get<{ data: { agent: string; commands: NativeChatCommand[] } }>(
    '/conversations/native-chat/draft-commands', { agent }, { signal });
  signal.throwIfAborted();
  if (data?.agent !== agent || !Array.isArray(data.commands)) {
    throw new ApiError('NATIVE_CHAT_TARGET_MISMATCH', 'Cambió el agente mientras se leían sus comandos.');
  }
  return data.commands;
}

export async function readNewChatModels(agent: string, signal: AbortSignal, authProfileId?: string) {
  const { data } = await api.get<{ data: ChatModelCatalog & { agent: string; initialModel?: string; initialModelName?: string } }>(
    '/conversations/native-chat/draft-models', { agent, auth_profile_id: authProfileId }, { signal, timeout: 20_000 });
  signal.throwIfAborted();
  if (data?.agent !== agent || !Array.isArray(data.models) || data.context?.authProfileId !== authProfileId) {
    throw new ApiError('NATIVE_CHAT_TARGET_MISMATCH', 'Cambió el agente mientras se leían sus modelos.');
  }
  return data;
}

export type DraftDestinationView = 'machines' | 'projects';
export type DraftDestination = { id: string; label: string; kind: string; available?: boolean };

export async function readNewChatDestinations(agent: string, view: DraftDestinationView, signal: AbortSignal) {
  const { data } = await api.get<{ data: { agent: string; view: DraftDestinationView; options: DraftDestination[] } }>(
    '/conversations/native-chat/draft-destinations', { agent, view }, { signal });
  signal.throwIfAborted();
  if (data?.agent !== agent || data.view !== view) {
    throw new ApiError('NATIVE_CHAT_TARGET_MISMATCH', 'Cambió el agente mientras se leían sus destinos.');
  }
  const kinds = view === 'machines' ? ['gateway', 'node', 'worker'] : ['workspace', 'registered', 'cloned'];
  const seen = new Set<string>();
  let hasDefault = false;
  if (!Array.isArray(data.options) || data.options.length > 64 || data.options.some(row => {
    if (!row || !kinds.includes(row.kind) || typeof row.id !== 'string' || !row.id.trim() || row.id.length > 256 ||
        typeof row.label !== 'string' || !row.label.trim() || row.label.length > 256 ||
        (view === 'machines' || row.available !== undefined) && typeof row.available !== 'boolean') return true;
    const key = `${row.kind}:${row.id}`;
    const isDefault = row.kind === 'gateway' || row.kind === 'workspace';
    if (seen.has(key) || isDefault && hasDefault || row.kind === 'gateway' && row.id !== 'gateway') return true;
    seen.add(key);
    hasDefault ||= isDefault;
    return false;
  })) throw new ApiError('NATIVE_CHAT_DESTINATIONS_INVALID', 'El catálogo de destinos no se pudo confirmar.');
  return data.options;
}

export type NewChatThinking = { model: string; level: string };

export async function prepareOpenClawChat(conversationId: string, agent: string, signal: AbortSignal, intent?: 'observe', model?: string,
  thinking?: NewChatThinking, authProfileId?: string) {
  const { data } = await api.post<{ data: Pick<NativeChatStartup, 'session_id' | 'session_key'> }>(
    `/conversations/threads/${encodeURIComponent(conversationId)}/native-chat/prepare`,
    { agent, ...(intent && { intent }), ...(model && { model }), ...(thinking && { thinking }),
      ...(authProfileId && { auth_profile_id: authProfileId }) }, { signal });
  signal.throwIfAborted();
  if (typeof data?.session_id !== 'string' || !data.session_id || typeof data?.session_key !== 'string' ||
    webchatConversationId(data.session_key) !== conversationId) throw new ApiError('NATIVE_CHAT_TARGET_MISMATCH', 'Core no confirmó la sesión preparada.');
  return data;
}

export async function readOpenClawChatOlder(conversationId: string, boundary: NativeChatOlderSelector, signal: AbortSignal) {
  const page = await readOpenClawChatHistory(conversationId, { history: 'older', ...boundary }, signal);
  if (page.session_id !== boundary.sessionId) {
    throw new ApiError('NATIVE_CHAT_TARGET_MISMATCH', 'La sesión cambió mientras se leía el historial.');
  }
  return page;
}

function verifyPendingScope(data: { session_key: string; session_id: string } | undefined, scope: PendingScope, signal: AbortSignal) {
  signal.throwIfAborted();
  if (data?.session_key !== scope.sessionKey || data.session_id !== scope.sessionId) {
    throw new ApiError('NATIVE_CHAT_TARGET_MISMATCH', 'Cambió la sesión de las entradas pendientes.');
  }
}

export async function readOpenClawChatPending(scope: PendingScope, before: number, signal: AbortSignal) {
  const { data } = await api.get<{ data: { session_key: string; session_id: string; page: NativeChatPendingPage } }>(
    `/conversations/threads/${encodeURIComponent(scope.conversationId)}/native-chat/pending`,
    { session_id: scope.sessionId, before }, { signal });
  verifyPendingScope(data, scope, signal);
  if (!Array.isArray(data.page?.items)) throw new ApiError('NATIVE_CHAT_PENDING_INVALID', 'No se pudieron leer las entradas pendientes.');
  return data.page;
}

export async function dismissOpenClawChatPending(scope: PendingScope, inputId: string, signal: AbortSignal) {
  const { data } = await api.post<{ data: { session_key: string; session_id: string; input_id: string; state: 'dismissed' | 'missing' } }>(
    `/conversations/threads/${encodeURIComponent(scope.conversationId)}/native-chat/pending/dismiss`,
    { session_id: scope.sessionId, input_id: inputId }, { signal });
  verifyPendingScope(data, scope, signal);
  if (data.input_id !== inputId || (data.state !== 'dismissed' && data.state !== 'missing')) {
    throw new ApiError('NATIVE_CHAT_PENDING_UNCONFIRMED', 'Gateway no confirmó la entrada solicitada.');
  }
}

async function readOpenClawChatHistory(conversationId: string, query: Record<string, string>, signal: AbortSignal): Promise<NativeChatStartup> {
  const { data } = await api.get<{ data: NativeChatStartup }>(
    `/conversations/threads/${encodeURIComponent(conversationId)}/native-chat`, query, { signal });
  signal.throwIfAborted();
  if (typeof data?.session_key !== 'string' || webchatConversationId(data.session_key) !== conversationId ||
    typeof data.session_id !== 'string' || !data.session_id.trim() || !Array.isArray(data.history?.messages)) {
    throw new ApiError('NATIVE_CHAT_TARGET_MISMATCH', 'Core no confirmó la identidad de la conversación.');
  }
  return data;
}
