/**
 * Copyright (c) 2026 Micelclaw (Víctor García Valdunciel)
 * All rights reserved.
 *
 * This file is part of Micelclaw OS and is proprietary software.
 * Unauthorized copying, modification, distribution, or use of this
 * file, via any medium, is strictly prohibited.
 *
 * See LICENSE in the root of this repository for full terms.
 * https://micelclaw.com
 */

// ─── Gateway API service — wraps /api/v1/gateway/* endpoints ────────

import { api, ApiError } from './api';
import { useAuthStore } from '@/stores/auth.store';
import {
  sanitizeCanvasConfigPayload,
  sanitizeLoggingConfigPayload,
  sanitizeMemoryConfigPayload,
  sanitizeMessagesConfigPayload,
  sanitizeSessionConfigPayload,
  sanitizeUiConfigPayload,
} from './openclaw-94-config';
import type {
  GatewayStatus,
  GatewayConfiguration,
  GatewayOperation,
  GatewayHealth,
  GatewayChannel,
  GatewayModel,
  GatewaySession,
  GatewayUsage,
  ConfigHealthReport,
  SandboxImageStatus,
  CronJob,
  CronRun,
  LogEntry,
  ModelsStatus,
  ModelTestResult,
  AuthProfileEntry,
  ProvidersOverviewResponse,
  UnifiedModelCatalog,
  ProviderAuthFlow,
} from '@/modules/gateway/types';

// ─── Snapshot (single request for all data) ─────────────────────────

export interface GatewaySnapshot {
  status: GatewayStatus;
  health: GatewayHealth;
  channels?: { channels: GatewayChannel[]; auth_providers: unknown[] };
  models?: { models: GatewayModel[]; default_model?: string; fallbacks?: string[]; aliases?: Record<string, string> };
  sessions?: { count: number; sessions: GatewaySession[] };
  configuration?: GatewayConfiguration;
  operation?: GatewayOperation | null;
  configured?: boolean | null;
  _runtime_ready?: boolean;
}

export async function getSnapshot(signal?: AbortSignal): Promise<GatewaySnapshot> {
  const res = await api.get<{ data: GatewaySnapshot }>('/gateway/snapshot', undefined, { signal });
  return res.data;
}

// ─── Context usage (para el anillo de % en la toolbar del chat) ─────
// Wrappea `sessions.describe` server-side (user-scoped, endpoint en
// /conversations/threads/:id/context porque /gateway/* es admin-only).
// `window`/`pct` null = sin sesión todavía o el describe falló → anillo oculto.
export interface SessionContext {
  used: number;
  window: number | null;
  pct: number | null;
}

export async function getConversationContext(conversationId: string, signal?: AbortSignal): Promise<SessionContext> {
  const res = await api.get<{ data: SessionContext }>(
    `/conversations/threads/${encodeURIComponent(conversationId)}/context`, undefined, { signal },
  );
  return res.data;
}

// ─── Status & Health ────────────────────────────────────────────────

export async function getGatewayStatus(): Promise<GatewayStatus> {
  const res = await api.get<{ data: GatewayStatus }>('/gateway/status');
  return res.data;
}

export async function getGatewayHealth(): Promise<GatewayHealth> {
  const res = await api.get<{ data: GatewayHealth }>('/gateway/health');
  return res.data;
}

// ─── Actions ────────────────────────────────────────────────────────

export async function startGateway(requestId?: string): Promise<GatewayOperation> {
  return gatewayAction('start', requestId);
}

export async function recoverGateway(requestId?: string): Promise<GatewayOperation> {
  return gatewayAction('recover', requestId);
}

export async function stopGateway(requestId?: string): Promise<GatewayOperation> {
  return gatewayAction('stop', requestId);
}

export async function restartGateway(requestId?: string): Promise<GatewayOperation> {
  return gatewayAction('restart', requestId);
}

// Older callers await a completed action and then display success. Preserve that
// contract: only an observed succeeded receipt resolves, never HTTP acceptance.
async function gatewayAction(action: GatewayOperation['action'], requestId?: string): Promise<GatewayOperation> {
  const send = async (id: string) => {
    const res = await api.post<{ data: GatewayOperation }>(`/gateway/${action}`, { request_id: id });
    const operation = validateGatewayOperation(res.data);
    if (operation.action !== action || operation.request_id !== id) throw new Error('La respuesta no corresponde a esta operación. Comprueba el resultado antes de repetir.');
    return operation;
  };
  if (requestId) return send(requestId);
  const session = useAuthStore.getState();
  const sameSession = () => {
    const current = useAuthStore.getState();
    return current.isAuthenticated && session.isAuthenticated && !!session.user?.id && !!session.user.role && current.sessionGeneration === session.sessionGeneration
      && current.user?.id === session.user?.id && current.user?.role === session.user?.role;
  };
  // Lazy import prevents a module-initialization cycle: the store imports this
  // service for the explicit-ID transport branch above.
  const { useGatewayStore } = await import('@/stores/gateway.store');
  if (!sameSession()) throw new Error('La sesión cambió durante la recuperación.');
  const store = useGatewayStore.getState();
  const operation = await (action === 'start' ? store.gatewayStart() : action === 'recover' ? store.gatewayRecover()
    : action === 'stop' ? store.gatewayStop() : store.gatewayRestart());
  if (!sameSession()) throw new Error('La sesión cambió durante la recuperación.');
  const observed = useGatewayStore.getState();
  if (operation?.state === 'succeeded' && operation.action === action && observed.gatewayOperation?.id === operation.id
    && !observed.operationUncertain && !observed.pendingGatewayRequestId) return operation;
  if (observed.operationUncertain || observed.pendingGatewayRequestId || operation?.state === 'running')
    throw new Error('La recuperación todavía no está confirmada. Abre Gateway y usa Comprobar de nuevo antes de repetir la acción.');
  if (observed.operationPermissionDenied) throw new Error('No tienes permiso para esta acción. Solicita ayuda a un administrador.');
  throw new Error('No se pudo completar la recuperación. Abre Gateway para comprobar el estado.');
}

export async function getGatewayOperation(requestId?: string): Promise<GatewayOperation | null> {
  const res = await api.get<{ data: GatewayOperation | null }>('/gateway/operation', { request_id: requestId });
  return res.data === null ? null : validateGatewayOperation(res.data);
}

function validateGatewayOperation(value: GatewayOperation): GatewayOperation {
  if (!value || typeof value.id !== 'string' || !['running', 'succeeded', 'failed'].includes(value.state) || typeof value.message !== 'string' || !['start', 'recover', 'stop', 'restart'].includes(value.action)) {
    throw new Error('El resultado de recuperación todavía no está disponible. Comprueba de nuevo tras actualizar Core.');
  }
  return value;
}

// ─── Channels ───────────────────────────────────────────────────────

export type GatewayChannelObservation = { connected: number; observed_at: string };
export async function getChannels(live = false): Promise<{ channels: GatewayChannel[]; runtime: GatewayChannelObservation | null }> {
  const res = await api.get<{ data: { channels: GatewayChannel[]; runtime?: GatewayChannelObservation | null } | GatewayChannel[] }>(
    '/gateway/channels', live ? { runtime: 'true' } : undefined,
  );
  const d = res.data;
  if (Array.isArray(d)) return { channels: d, runtime: null };
  if (Array.isArray(d?.channels)) return { channels: d.channels, runtime: d.runtime ?? null };
  throw new Error('El inventario de canales no está disponible.');
}

export async function addChannel(params: {
  channel: string;
  account?: string;
  name?: string;
  token?: string;
}): Promise<unknown> {
  const res = await api.post<{ data: unknown }>('/gateway/channels', params);
  return res.data;
}

export async function removeChannel(
  type: string,
  account?: string,
  deleteCreds = false,
): Promise<void> {
  const params: Record<string, string> = {};
  if (account) params.account = account;
  if (deleteCreds) params.delete = 'true';
  await api.delete(`/gateway/channels/${type}`, params);
}

export async function loginChannel(type: string, account?: string): Promise<unknown> {
  const params: Record<string, string> = {};
  if (account) params.account = account;
  const res = await api.post<{ data: unknown }>(
    `/gateway/channels/${type}/login`,
    undefined,
    { timeout: 60_000 },
  );
  return res.data;
}

export async function logoutChannel(type: string, _account?: string): Promise<void> {
  await api.post(`/gateway/channels/${type}/logout`);
}

// ─── Channel Config ────────────────────────────────────────────────

export async function getChannelConfig(type: string): Promise<Record<string, unknown>> {
  const res = await api.get<{ data: { type: string; config: Record<string, unknown> } }>(
    `/gateway/channels/${type}/config`,
  );
  return res.data.config;
}

export async function updateChannelConfig(
  type: string,
  config: Record<string, unknown>,
): Promise<void> {
  await api.patch(`/gateway/channels/${type}/config`, config);
}

// ─── Messages Config (queue, streaming, TTS, reactions) ────────────

export interface MessagesConfig {
  queue: Record<string, unknown>;
  inbound: Record<string, unknown>;
  status_reactions: Record<string, unknown>;
  ack_reaction: string | null;
  ack_reaction_scope: string;
  tts: Record<string, unknown>;
  streaming: Record<string, unknown>;
  // F3.4: messages.groupChat (OpenClaw 5.17+). Either field may be
  // absent — the binary falls back to defaults user_request / automatic.
  group_chat?: {
    unmentioned_inbound?: 'user_request' | 'room_event';
    visible_replies?: 'automatic' | 'message_tool';
  };
}

export interface MessagesConfigUpdate {
  queue?: Record<string, unknown>;
  inbound?: Record<string, unknown>;
  statusReactions?: Record<string, unknown>;
  ackReaction?: string | null;
  ackReactionScope?: string;
  tts?: Record<string, unknown>;
  streaming?: Record<string, unknown>;
  groupChat?: {
    unmentionedInbound?: 'user_request' | 'room_event' | null;
    visibleReplies?: 'automatic' | 'message_tool' | null;
  };
}

export async function getMessagesConfig(): Promise<MessagesConfig> {
  const res = await api.get<{ data: MessagesConfig }>('/gateway/messages-config');
  return res.data;
}

export async function updateMessagesConfig(
  config: MessagesConfigUpdate,
): Promise<void> {
  await api.patch(
    '/gateway/messages-config',
    sanitizeMessagesConfigPayload(config as Record<string, unknown>),
  );
}

// ─── Models ─────────────────────────────────────────────────────────

export async function getModels(): Promise<GatewayModel[]> {
  const res = await api.get<{ data: GatewayModel[] | { models: GatewayModel[]; server_time_ms?: number } }>('/gateway/models', undefined, { timeout: 22_000 });
  const d = res.data;
  if (Array.isArray(d)) return d;
  if (d && typeof d === 'object' && 'models' in d) {
    observeModelClock(d.server_time_ms);
    return d.models;
  }
  return [];
}

export async function setDefaultModel(model: string): Promise<void> {
  await api.post('/gateway/models/default', { model });
}

/**
 * Audit orphan references in openclaw.json. Pass `checkAgentAuth: true`
 * to query OpenClaw's effective per-agent auth and surface agents whose
 * assigned model provider is not usable for that concrete agent.
 */
export async function getConfigHealth(opts?: { checkAgentAuth?: boolean }): Promise<ConfigHealthReport> {
  const res = await api.get<{ data: ConfigHealthReport }>(
    '/gateway/config-health',
    opts?.checkAgentAuth ? { check_agent_auth: '1' } : undefined,
  );
  return res.data;
}

/** Repair attempts require an explicit stable ID and return an observed receipt. */
export { startConfigRepair as autoFixConfigHealth, readConfigRepair } from './gateway-config-repair.service';

/**
 * Check whether the Docker sandbox image (`openclaw-sandbox:bookworm-slim`)
 * is built on the host. Also reports Docker availability so the UI can show
 * specific errors (socket missing / daemon down / permission denied).
 */
export async function getSandboxImageStatus(): Promise<SandboxImageStatus> {
  const res = await api.get<{ data: SandboxImageStatus }>('/gateway/sandbox/image-status');
  return res.data;
}

/**
 * Trigger an async build of the sandbox image. Returns immediately with a
 * build_id; progress streams over WebSocket as `service.starting/logs/ready/
 * failed` events with `service: 'sandbox-image'`. Backend returns 409 if a
 * build is already in progress.
 */
export async function buildSandboxImage(): Promise<{ ok: boolean; build_id: string }> {
  const res = await api.post<{ data: { ok: boolean; build_id: string } }>('/gateway/sandbox/build-image', {});
  return res.data;
}

export async function getModelCatalog(refresh = false): Promise<UnifiedModelCatalog> {
  // 45s timeout: the underlying CLI call (`openclaw models list --all --json`)
  // takes ~20s for a full catalog on a cold Core. Core pre-warms in boot, so
  // most user-visible calls hit the 5min cache and return in <50ms. The 45s
  // ceiling is a safety net for the very first request after boot or after
  // mutation-driven cache invalidations.
  const res = await api.get<{ data: UnifiedModelCatalog }>(
    '/gateway/models/catalog',
    refresh ? { refresh: 1 } : undefined,
    { timeout: 60_000 },
  );
  const d = res.data;
  if (d && typeof d === 'object' && 'models' in d) return d;
  return {
    count: 0, models: [], providers: [], available_providers: [], source: 'openclaw',
    openclaw_version: null, degraded: true, generated_at: new Date(0).toISOString(),
  };
}

export async function installOfficialProvider(providerId: string): Promise<{ op_id: string; provider_id: string }> {
  const res = await api.post<{ data: { op_id: string; provider_id: string } }>(
    `/gateway/plugins/providers/${encodeURIComponent(providerId)}/install`, {},
  );
  return res.data;
}

export async function startProviderAuthFlow(provider: string, method: string): Promise<ProviderAuthFlow> {
  const res = await api.post<{ data: ProviderAuthFlow }>(
    `/gateway/models/providers/${encodeURIComponent(provider)}/auth/flows`,
    { method },
    { timeout: 30_000 },
  );
  return res.data;
}

export async function getProviderAuthFlow(provider: string, flowId: string): Promise<ProviderAuthFlow> {
  const res = await api.get<{ data: ProviderAuthFlow }>(
    `/gateway/models/providers/${encodeURIComponent(provider)}/auth/flows/${encodeURIComponent(flowId)}`,
  );
  return res.data;
}

export async function answerProviderAuthFlow(
  provider: string,
  flowId: string,
  promptId: string,
  value: unknown,
): Promise<ProviderAuthFlow> {
  const res = await api.post<{ data: ProviderAuthFlow }>(
    `/gateway/models/providers/${encodeURIComponent(provider)}/auth/flows/${encodeURIComponent(flowId)}/answers`,
    { prompt_id: promptId, value },
  );
  return res.data;
}

export async function cancelProviderAuthFlow(provider: string, flowId: string): Promise<void> {
  await api.delete(
    `/gateway/models/providers/${encodeURIComponent(provider)}/auth/flows/${encodeURIComponent(flowId)}`,
  );
}

export async function migrateLegacyProvider(provider: string): Promise<{
  provider: string;
  target: string;
  migrated_refs: string[];
  changed: boolean;
}> {
  const res = await api.post<{ data: {
    provider: string;
    target: string;
    migrated_refs: string[];
    changed: boolean;
  } }>(`/gateway/models/providers/${encodeURIComponent(provider)}/migrate-legacy`, {});
  return res.data;
}

export interface ModelAddReceipt {
  id: string;
  model: string;
  kind: 'add' | 'add-with-config';
  state: 'queued' | 'checking' | 'succeeded' | 'failed' | 'uncertain';
  phase: string;
  started_at: string;
  code?: string;
  can_reconcile?: boolean;
  current?: 'present' | 'unknown' | null;
  model_row?: GatewayModel;
  write_receipt?: { state: 'applied' | 'pending' | 'noop'; pending: boolean };
}
let modelClock: { time: number; sampledAt: number } | undefined;

function observeModelClock(time: number | undefined) {
  if (typeof time === 'number' && Number.isSafeInteger(time) && String(time).length === 13) modelClock = { time, sampledAt: performance.now() };
}

export async function newModelRequestId(read: () => Promise<{ server_time_ms: number }>) {
  if (!modelClock || performance.now() - modelClock.sampledAt >= 30_000) {
    const clock = await read();
    observeModelClock(clock.server_time_ms);
  }
  if (!modelClock) throw new Error('No se pudo comprobar el reloj de Gateway.');
  const time = modelClock.time + Math.trunc(performance.now() - modelClock.sampledAt);
  return `${time}.${crypto.randomUUID()}`;
}
export interface ModelAddOperationRead { server_time_ms: number; operation: ModelAddReceipt | null; current?: 'present' | 'unknown' | null }
export async function readModelAddOperation(requestId?: string): Promise<ModelAddOperationRead> {
  const response = await api.get<{ data: ModelAddOperationRead }>('/gateway/models/add-operation', requestId ? { request_id: requestId } : undefined);
  return response.data;
}
export async function startModelAddOperation(model: string, requestId: string, custom?: {
  provider_id: string; model_id: string; name: string;
}): Promise<ModelAddReceipt> {
  const response = await api.post<{ data: ModelAddReceipt }>(custom ? '/gateway/models/add-with-config' : '/gateway/models/add', {
    model, request_id: requestId, ...custom,
  });
  return response.data;
}

export async function addModel(model: string): Promise<void> {
  await api.post('/gateway/models/add', { model });
}

// Add model + register it in models.providers[id].models[] in a single
// configPatch (saves 1 write of the 3-per-60s rate limit). Used for
// discovered models from custom providers (LM Studio, vLLM, etc.).
//
// The backend probes the provider's catalog (`GET /v1/models`) to verify
// the model id exists. Fast (~1s) and authoritative — no cold-start cost.
// If the model is not in the catalog, the backend returns
// `MODEL_NOT_IN_CATALOG` with a sample of available ids.
export async function addModelWithConfig(params: {
  model: string;
  provider_id: string;
  model_id: string;
  name?: string;
  max_tokens?: number;
  context_window?: number;
  input?: string[];
}): Promise<void> {
  // Backend probe is 2-phase: catalog (8s) + service ping (15s). 25s da margen
  // por encima del peor caso (23s) para que el cliente reciba el error code real
  // (MODEL_NOT_SERVING) en lugar de abortarse con un "signal timed out" genérico.
  await api.post('/gateway/models/add-with-config', params, { timeout: 25_000 });
}

export interface ModelRemoveReceipt {
  id: string;
  models: string[];
  state: 'queued' | 'checking' | 'succeeded' | 'failed' | 'uncertain';
  phase: string;
  started_at: string;
  code?: string;
  can_reconcile?: boolean;
  current?: 'absent' | 'unknown' | null;
  write_receipt?: { state: 'applied' | 'pending' | 'noop'; pending: boolean };
}
export interface ModelRemoveOperationRead { server_time_ms: number; operation: ModelRemoveReceipt | null; current?: 'absent' | 'unknown' | null }
export async function readModelRemoveOperation(requestId?: string): Promise<ModelRemoveOperationRead> {
  const response = await api.get<{ data: ModelRemoveOperationRead }>('/gateway/models/remove-operation', requestId ? { request_id: requestId } : undefined);
  return response.data;
}
export async function startModelRemoveOperation(models: string[], requestId: string): Promise<ModelRemoveReceipt> {
  const response = await api.post<{ data: ModelRemoveReceipt }>('/gateway/models/remove', { models, request_id: requestId });
  return response.data;
}

export async function removeModel(model: string): Promise<void> {
  await api.post('/gateway/models/remove', { model });
}

/**
 * Batch remove: N modelos = UNA sola escritura de config en el Gateway (el
 * rate limit es 3 escrituras/60s — N llamadas sueltas rebotaban a partir de
 * la 3ª). Timeout 90s: la escalera de backoff del servidor ante rate-limit
 * suma 75s antes del 5º intento; 45-60s abortaría con la escritura
 * aterrizando después de todos modos.
 */
export async function removeModels(models: string[]): Promise<void> {
  await api.post('/gateway/models/remove', { models }, { timeout: 90_000 });
}

// Hard delete de un modelo local de Ollama (borra el blob de disco). `id` = tag
// real de Ollama (p.ej. 'qwen3:14b' o 'hf.co/org/repo:latest'). Para desregistrarlo
// como modelo de chat, llamar también a removeModel('ollama/<id>') (best-effort).
export async function deleteOllamaModel(id: string): Promise<void> {
  await api.post('/gateway/models/ollama-delete', { id });
}

// Metadatos de un modelo Ollama (de /api/show + /api/tags + nvidia-smi) para
// estimar VRAM/RAM en el panel de ajustes por-modelo.
export interface OllamaModelInfo {
  id: string;
  arch: string;
  size_bytes: number | null;
  block_count: number | null;
  head_count_kv: number | null;
  key_length: number | null;
  value_length: number | null;
  full_attention_interval: number | null; // híbridos SSM (qwen35): KV solo en 1 de cada N capas
  // Modelo KV calculado en el backend (arch-aware: dense / SSM / sliding-window
  // tipo gemma con head_count_kv por-capa). El dash combina:
  //   kv_bytes = kv_grow_bytes_per_token × num_ctx + kv_fixed_bytes
  kv_grow_bytes_per_token: number | null; // KV que crece con el contexto (capas full-attention)
  kv_fixed_bytes: number | null;          // KV fijo (capas sliding-window, topadas en sliding_window)
  context_length_max: number | null;
  quantization: string | null;
  vram_total_mb: number | null;
  ram_total_mb: number | null;
  ram_available_mb: number | null;
}

// Params de tuning editables por-modelo Ollama (van a models.providers.ollama.models[].params).
export interface OllamaTuningParams {
  num_ctx?: number | null;
  num_gpu?: number | null;
  num_batch?: number | null;
  num_thread?: number | null;
  keep_alive?: string | number | null;
}

export async function getOllamaModelInfo(id: string): Promise<OllamaModelInfo> {
  const res = await api.get<{ data: OllamaModelInfo }>('/gateway/models/ollama-info', { id });
  return res.data;
}

export async function updateOllamaParams(id: string, params: OllamaTuningParams): Promise<void> {
  await api.patch('/gateway/models/ollama-params', { id, params });
}

// ─── Árbitro de VRAM (Fase 2) ──────────────────────────────────────
export interface GpuModelOverride { pinned?: boolean; force_cpu?: boolean }
export interface GpuCoordConfig {
  enabled: boolean;
  priority: 'chat' | 'multimodal';
  idle_window_min: number;
  pinned_model: string | null;
  pause_photos_while_chat: boolean;
  paused: boolean;
  model_overrides: Record<string, GpuModelOverride>;
  embed_num_gpu: number | null;
}
export type GpuRole = 'chat' | 'embed' | 'extract' | 'multimodal' | 'vision' | 'other';
export type GpuModelStatus = 'loaded' | 'idle';
export interface GpuLoadedModel { name: string; role: GpuRole; vram_gb: number; pinned: boolean }
export interface GpuCatalogModel { id: string; name: string; role: GpuRole; vram_gb: number; loaded: boolean; pinned: boolean; status: GpuModelStatus; external?: boolean }
export interface GpuCoordState {
  enabled: boolean;
  paused: boolean;
  vram_total_mb: number | null;
  free_vram_mb: number | null;
  used_mb: number | null;
  loaded: GpuLoadedModel[];
  onnx_loaded: string[];
  other_gb: number | null;
  chat_active: boolean;
  photos_can_proceed: boolean;
  queue: { embed: number; extract: number; total: number };
  models: GpuCatalogModel[];
}

export async function getGpuCoordination(): Promise<{ config: GpuCoordConfig; state: GpuCoordState }> {
  const res = await api.get<{ data: { config: GpuCoordConfig; state: GpuCoordState } }>('/gateway/gpu-coordination');
  return res.data;
}

export async function getGpuState(): Promise<GpuCoordState> {
  const res = await api.get<{ data: GpuCoordState }>('/gateway/gpu-coordination/state');
  return res.data;
}

export async function updateGpuCoordination(patch: Partial<GpuCoordConfig>): Promise<GpuCoordConfig> {
  const res = await api.patch<{ data: { config: GpuCoordConfig } }>('/gateway/gpu-coordination', patch);
  return res.data.config;
}

/** "Liberar VRAM": descarga TODO lo cargado (Ollama + ONNX). Devuelve el estado tras la acción. */
export async function freeGpuVram(): Promise<{ unloaded: string[]; state: GpuCoordState }> {
  const res = await api.post<{ data: { unloaded: string[]; state: GpuCoordState } }>('/gateway/gpu-coordination/free-vram', {});
  return res.data;
}

export async function setDefaultImageModel(model: string): Promise<void> {
  await api.post('/gateway/models/default-image', { model });
}

export async function getModelsStatus(probe = false): Promise<ModelsStatus> {
  const res = await api.get<{ data: ModelsStatus }>('/gateway/models/status', probe ? { probe: 'true' } : undefined);
  return res.data;
}

// ─── Model health test ──────────────────────────────────────────────
// Test REAL por modelo: completion de 1 token (cloud) o presencia en disco
// (Ollama). NO escribe config. El backend puede tardar hasta ~23s (timeouts
// internos 8s catálogo + 15s completion) → 35s de techo en el cliente para
// recibir el tag real (auth/not_serving/…) en vez de un abort genérico.
// Errores HTTP: 409 PROVIDER_NOT_AUTHENTICATED (sin credencial),
// 400 NO_BASE_URL_TO_TEST.

export async function testModel(model: string, agentId: string): Promise<ModelTestResult> {
  const res = await api.post<{ data: { model: string; result: ModelTestResult } }>(
    '/gateway/models/test',
    { model, agent_id: agentId },
    { timeout: 50_000 },
  );
  return res.data.result;
}

/** Resultados de tests previos (viven en Core hasta reinicio) — para
 *  rehidratar los pills tras un F5. Key = 'provider/modelId'. */
export async function getModelTests(agentId: string): Promise<Record<string, ModelTestResult>> {
  const res = await api.get<{ data: { tests: Record<string, ModelTestResult> } }>('/gateway/models/tests', { agent_id: agentId });
  return res.data?.tests ?? {};
}

// ─── Aliases ────────────────────────────────────────────────────────

export async function getAliases(): Promise<Record<string, string>> {
  const res = await api.get<{ data: Record<string, string> }>('/gateway/models/aliases');
  return res.data ?? {};
}

export async function addAlias(alias: string, model: string): Promise<void> {
  await api.post('/gateway/models/aliases', { alias, model });
}

export async function removeAlias(alias: string): Promise<void> {
  await api.delete(`/gateway/models/aliases/${encodeURIComponent(alias)}`);
}

// ─── Fallbacks ──────────────────────────────────────────────────────

export async function getFallbacks(): Promise<string[]> {
  const res = await api.get<{ data: string[] }>('/gateway/models/fallbacks');
  return res.data ?? [];
}

export async function addFallback(model: string): Promise<void> {
  await api.post('/gateway/models/fallbacks', { model });
}

export async function removeFallback(model: string): Promise<void> {
  await api.delete(`/gateway/models/fallbacks/${encodeURIComponent(model)}`);
}

export async function clearFallbacks(): Promise<void> {
  await api.delete('/gateway/models/fallbacks');
}

/** Fijar el orden completo de fallbacks (reorder up/down en el dash). */
export async function setFallbacks(models: string[]): Promise<void> {
  await api.put('/gateway/models/fallbacks', { models });
}

// ─── Image fallbacks ────────────────────────────────────────────────

export async function getImageFallbacks(): Promise<string[]> {
  const res = await api.get<{ data: string[] }>('/gateway/models/image-fallbacks');
  return res.data ?? [];
}

export async function addImageFallback(model: string): Promise<void> {
  await api.post('/gateway/models/image-fallbacks', { model });
}

export async function removeImageFallback(model: string): Promise<void> {
  await api.delete(`/gateway/models/image-fallbacks/${encodeURIComponent(model)}`);
}

export async function clearImageFallbacks(): Promise<void> {
  await api.delete('/gateway/models/image-fallbacks');
}

export async function setImageFallbacks(models: string[]): Promise<void> {
  await api.put('/gateway/models/image-fallbacks', { models });
}

// ─── Providers overview (SSOT de auth por proveedor) ───────────────
// LA fuente de verdad de la que derivan todas las vistas del módulo Models.
// `has_credential` gobierna punto verde, gates de +Add y entrar-a-modelos.

export async function getProvidersOverview(): Promise<ProvidersOverviewResponse> {
  const res = await api.get<{ data: ProvidersOverviewResponse }>('/gateway/models/providers-overview');
  return res.data;
}

// ─── Auth profiles ──────────────────────────────────────────────────
// Los writes de credenciales pasan por la cola de config del Gateway, que
// reintenta hasta ~120s si el rate-limit (3 writes/60s) está agotado. El
// timeout del cliente debe superar ese techo para recibir el resultado real
// (éxito honesto o 503 GATEWAY_BUSY) en vez de abortar a los 15s por defecto.
const CREDENTIAL_WRITE_TIMEOUT_MS = 150_000;

export async function getAuthProfiles(): Promise<AuthProfileEntry[]> {
  const res = await api.get<{ data: AuthProfileEntry[] }>('/gateway/models/auth/profiles');
  return res.data ?? [];
}

export async function setAuthToken(input: {
  provider: string;
  token: string;
  profile_id?: string;
  expires_in_ms?: number;
}): Promise<{ profile_id: string; credential_active: boolean }> {
  const res = await api.post<{ data: { ok: boolean; profile_id: string; credential_active?: boolean } }>(
    '/gateway/models/auth/token',
    input,
    { timeout: CREDENTIAL_WRITE_TIMEOUT_MS },
  );
  return { profile_id: res.data.profile_id, credential_active: res.data.credential_active ?? false };
}

export async function removeAuthProfile(profileId: string): Promise<{ removed: boolean; provider: string | null }> {
  const res = await api.delete<{ data: { removed?: boolean; provider?: string | null } }>(
    `/gateway/models/auth/profiles/${encodeURIComponent(profileId)}`,
    undefined,
    { timeout: CREDENTIAL_WRITE_TIMEOUT_MS },
  );
  return { removed: res.data?.removed ?? false, provider: res.data?.provider ?? null };
}

/** Borrar la credencial de un proveedor por id (no por profileId sintético). */
export async function logoutProvider(provider: string): Promise<{ removed: boolean }> {
  const res = await api.post<{ data: { removed?: boolean } }>(
    '/gateway/models/auth/logout',
    { provider },
    { timeout: CREDENTIAL_WRITE_TIMEOUT_MS },
  );
  return { removed: res.data?.removed ?? false };
}

/** Rescata una key huérfana (pre-migración 2026.6.11) promoviéndola a
 *  `models.providers.<id>.apiKey`. Solo tiene sentido en filas del overview
 *  con `orphan_credentials: true`. */
export async function rescueProviderKey(provider: string): Promise<{ rescued: boolean; donor: string | null }> {
  const res = await api.post<{ data: { rescued?: boolean; donor?: string | null } }>(
    '/gateway/models/auth/rescue',
    { provider },
    { timeout: CREDENTIAL_WRITE_TIMEOUT_MS },
  );
  return { rescued: res.data?.rescued ?? false, donor: res.data?.donor ?? null };
}

// ─── Usage ──────────────────────────────────────────────────────────

export async function getUsage(): Promise<GatewayUsage | null> {
  const res = await api.get<{ data: GatewayUsage | null }>('/gateway/usage');
  return res.data;
}

// ─── Cron ───────────────────────────────────────────────────────────

export async function getCronJobs(): Promise<CronJob[]> {
  const res = await api.get<{ data: CronJob[] | { jobs: CronJob[] } }>('/gateway/cron');
  const d = res.data;
  if (Array.isArray(d)) return d;
  if (d && typeof d === 'object' && 'jobs' in d) return (d as { jobs: CronJob[] }).jobs;
  return [];
}

export async function addCronJob(params: {
  name: string;
  schedule: string;
  schedule_type: 'at' | 'every' | 'cron';
  action: 'system-event' | 'message';
  payload: string;
  target?: string;
  channel?: string;
}): Promise<unknown> {
  const res = await api.post<{ data: unknown }>('/gateway/cron', params);
  return res.data;
}


export async function deleteCronJob(id: string): Promise<void> {
  await api.delete(`/gateway/cron/${id}`);
}

export async function toggleCronJob(id: string, enabled: boolean): Promise<void> {
  await api.post(`/gateway/cron/${id}/toggle`, { enabled });
}

export async function runCronJob(id: string): Promise<unknown> {
  const res = await api.post<{ data: unknown }>(`/gateway/cron/${id}/run`, undefined, { timeout: 60_000 });
  return res.data;
}

export async function getCronRuns(id: string, limit = 20): Promise<CronRun[]> {
  const res = await api.get<{ data: CronRun[] | { runs: CronRun[] } }>(
    `/gateway/cron/${id}/runs`,
    { limit: String(limit) },
  );
  const d = res.data;
  if (Array.isArray(d)) return d;
  if (d && typeof d === 'object' && 'runs' in d) return (d as { runs: CronRun[] }).runs;
  return [];
}

// ─── Provisioning ───────────────────────────────────────────────────

export interface ProvisionResult {
  provisioned: number;
  agents: string[];
  skipped: boolean;
  reason?: string;
}

export async function provisionAgents(): Promise<ProvisionResult> {
  const res = await api.post<{ data: ProvisionResult }>('/gateway/provision-agents');
  return res.data;
}

// ─── User Profile Sync ──────────────────────────────────────────────

export interface SyncUserProfileResult {
  synced: string[];
  skipped: string[];
  source: string;
}

export async function syncUserProfile(): Promise<SyncUserProfileResult> {
  const res = await api.post<{ data: SyncUserProfileResult }>('/gateway/sync-user-profile');
  return res.data;
}

// ─── Logs ───────────────────────────────────────────────────────────

export async function getLogs(limit = 200): Promise<LogEntry[]> {
  const res = await api.get<{ data: LogEntry[] | { entries: LogEntry[] } }>(
    '/gateway/logs',
    { limit: String(limit) },
  );
  const d = res.data;
  if (Array.isArray(d)) return d;
  if (d && typeof d === 'object' && 'entries' in d) return (d as { entries: LogEntry[] }).entries;
  return [];
}

// ─── Sandbox Config ────────────────────────────────────────────────

export interface SandboxConfig {
  mode: string;
  scope: string;
  workspace_access: string;
  docker: Record<string, unknown>;
  browser: Record<string, unknown>;
  prune: { idle_hours: number; max_age_days: number };
}

export async function getSandboxConfig(): Promise<SandboxConfig> {
  const res = await api.get<{ data: SandboxConfig }>('/gateway/sandbox-config');
  return res.data;
}

export async function updateSandboxConfig(config: Record<string, unknown>): Promise<void> {
  await api.patch('/gateway/sandbox-config', config);
}

// ─── MCP Connections (§B, admin-only) ───────────────────────────────

export interface McpServerView {
  name: string;
  transport: string;
  url?: string;
  command?: string;
  args?: string[];
  headers?: Record<string, string>;
  env?: Record<string, string>;
  enabled: boolean;
  timeout?: number;
  tool_filter?: { include?: string[]; exclude?: string[] };
  /** true for our own facade `claw-os` → read-only in the UI. */
  system: boolean;
}
export interface McpServerInput {
  transport?: string;
  url?: string;
  command?: string;
  args?: string[];
  headers?: Record<string, string>;
  env?: Record<string, string>;
  enabled?: boolean;
  timeout?: number;
  tool_filter?: { include?: string[]; exclude?: string[] };
}
export interface McpProbeResult {
  ok: boolean;
  tool_count?: number;
  tools?: Array<{ name: string; description?: string }>;
  resources?: boolean;
  prompts?: boolean;
  error?: string;
}

export async function getMcpConfig(): Promise<McpServerView[]> {
  const res = await api.get<{ data: { servers: McpServerView[] } }>('/gateway/mcp-config');
  return res.data.servers;
}
export async function upsertMcpServer(name: string, server: McpServerInput): Promise<void> {
  await api.patch('/gateway/mcp-config', { name, server });
}
export async function deleteMcpServer(name: string): Promise<void> {
  await api.patch('/gateway/mcp-config', { name, server: null });
}
export async function testMcpServer(body: McpServerInput & { name?: string }): Promise<McpProbeResult> {
  const res = await api.post<{ data: McpProbeResult }>('/gateway/mcp/test', body);
  return res.data;
}

// ─── ACP engines config (§A4, Studio Engines) ───────────────────────

export interface AcpConfig {
  acp_enabled: boolean;
  acpx_enabled: boolean;
  backend: string;
  // `has_api_key` is the masked read shape; PATCH sends `api_key` (sentinel =
  // unchanged, '' = clear).
  agents: Record<string, { command?: string; expected_version?: string; has_api_key?: boolean }>;
}
export async function getAcpConfig(): Promise<AcpConfig> {
  const res = await api.get<{ data: AcpConfig }>('/gateway/acp-config');
  return res.data;
}
export async function updateAcpConfig(body: {
  acp_enabled?: boolean;
  acpx_enabled?: boolean;
  backend?: string;
  agents?: Record<string, { command?: string; expected_version?: string; api_key?: string }>;
}): Promise<void> {
  await api.patch('/gateway/acp-config', body);
}

// ─── Browser Config ────────────────────────────────────────────────

export interface BrowserConfig {
  enabled: boolean;
  headless: boolean;
  evaluate_enabled: boolean;
  default_profile: string;
  ssrf_policy: Record<string, unknown>;
  profiles: Record<string, Record<string, unknown>>;
  extra_args: string[];
}

export async function getBrowserConfig(): Promise<BrowserConfig> {
  const res = await api.get<{ data: BrowserConfig }>('/gateway/browser-config');
  return res.data;
}

export async function updateBrowserConfig(config: Record<string, unknown>): Promise<void> {
  await api.patch('/gateway/browser-config', config);
}

// ─── Gateway Auth Config ───────────────────────────────────────────

export interface GatewayAuthConfig {
  mode: string;
  has_token: boolean;
  has_password: boolean;
  allow_tailscale: boolean;
  rate_limit: Record<string, unknown> | null;
  port: number;
  bind: string;
  tls: Record<string, unknown>;
  tailscale: Record<string, unknown>;
  reload: Record<string, unknown>;
}

export async function getAuthConfig(): Promise<GatewayAuthConfig> {
  const res = await api.get<{ data: GatewayAuthConfig }>('/gateway/auth-config');
  return res.data;
}

export async function updateAuthConfig(config: Record<string, unknown>): Promise<void> {
  await api.patch('/gateway/auth-config', config);
}

// ─── Device Management ─────────────────────────────────────────────

export interface PendingDevice {
  request_id: string;
  device_id: string;
  platform: string;
  client_id: string;
  role: string;
  scopes: string[];
  created_at_ms: number;
  display_name?: string;
}

export interface PairedDevice {
  device_id: string;
  platform: string;
  client_id: string;
  client_mode: string;
  role: string;
  roles: string[];
  scopes: string[];
  approved_scopes: string[];
  display_name?: string;
  tokens: Record<string, {
    role: string;
    scopes: string[];
    created_at_ms: number;
    rotated_at_ms?: number;
    last_used_at_ms?: number;
  }>;
  created_at_ms: number;
  approved_at_ms: number;
}

export interface DevicesResponse {
  pending: PendingDevice[];
  paired: PairedDevice[];
}

export async function getDevices(): Promise<DevicesResponse> {
  const res = await api.get<{ data: DevicesResponse }>('/gateway/devices');
  return res.data;
}

export async function approveDevice(requestId: string): Promise<unknown> {
  const res = await api.post<{ data: unknown }>('/gateway/devices/approve', { requestId });
  return res.data;
}

export async function rejectDevice(requestId: string): Promise<void> {
  await api.post('/gateway/devices/reject', { requestId });
}

export async function removeDevice(deviceId: string): Promise<void> {
  await api.delete(`/gateway/devices/${deviceId}`);
}

export interface RotateTokenResult {
  device_id: string;
  role: string;
  token: string; // Actual secret — show only once!
  scopes: string[];
  created_at_ms: number;
  rotated_at_ms: number;
}

export async function rotateDeviceToken(
  deviceId: string,
  role: string,
  scopes?: string[],
): Promise<RotateTokenResult> {
  const res = await api.post<{ data: RotateTokenResult }>(
    `/gateway/devices/${deviceId}/rotate`,
    { role, ...(scopes ? { scopes } : {}) },
  );
  return res.data;
}

export async function revokeDeviceToken(deviceId: string, role: string): Promise<void> {
  await api.post(`/gateway/devices/${deviceId}/revoke`, { role });
}

// ─── Approvals Forwarding Config ───────────────────────────────────

export interface LegacyApprovalsConfigStatus {
  enabled: boolean;
  mode: string;
  targets: Array<{ channel: string }>;
}

/** Transitional read-only projection. Raw legacy recipients are discarded. */
export async function getLegacyApprovalsConfigStatus(): Promise<LegacyApprovalsConfigStatus> {
  const res = await api.get<{ data: {
    enabled?: boolean;
    mode?: string;
    targets?: Array<{ channel?: unknown }>;
  } }>('/gateway/approvals-config');
  return {
    enabled: res.data.enabled === true,
    mode: typeof res.data.mode === 'string' ? res.data.mode : 'unknown',
    targets: (res.data.targets ?? []).map((target) => ({
      channel: typeof target.channel === 'string' ? target.channel : 'unknown',
    })),
  };
}

// ─── Memory Config ─────────────────────────────────────────────────

export async function getMemoryConfig(): Promise<{
  memory_search: Record<string, unknown>;
  memory: Record<string, unknown>;
  memory_lancedb?: Record<string, unknown>;
}> {
  const res = await api.get<{ data: { memory_search: Record<string, unknown>; memory: Record<string, unknown>; memory_lancedb?: Record<string, unknown> } }>('/gateway/memory-config');
  return res.data;
}

export async function updateMemoryConfig(config: {
  memorySearch?: Record<string, unknown>;
  memory?: Record<string, unknown>;
  memoryLancedb?: Record<string, unknown>;
}): Promise<void> {
  await api.patch(
    '/gateway/memory-config',
    sanitizeMemoryConfigPayload(config as Record<string, unknown>),
  );
}

// ─── G7: LanceDB S3-compatible storage ─────────────────────────────

export interface LanceDbS3TestResult {
  ok: boolean;
  bucket_name?: string;
  region?: string;
  object_count?: number;
  error?: string;
}

export interface LanceDbS3InitResult {
  ok: boolean;
  created?: boolean;
  warning?: string;
  error?: string;
}

export async function testLanceDbConnection(body: { dbPath: string; storageOptions: Record<string, string> }): Promise<LanceDbS3TestResult> {
  const res = await api.post<{ data: LanceDbS3TestResult }>('/gateway/memory/lancedb-test', body);
  return res.data;
}

export async function initLanceDbBucket(body: { dbPath: string; storageOptions: Record<string, string> }): Promise<LanceDbS3InitResult> {
  const res = await api.post<{ data: LanceDbS3InitResult }>('/gateway/memory/lancedb-init', body);
  return res.data;
}

// ─── Active Memory Config ──────────────────────────────────────────

export async function getActiveMemoryConfig(): Promise<{ plugin_enabled: boolean; config: Record<string, unknown> }> {
  const res = await api.get<{ data: { plugin_enabled: boolean; config: Record<string, unknown> } }>('/gateway/active-memory-config');
  return res.data;
}

export async function updateActiveMemoryConfig(config: Record<string, unknown>): Promise<void> {
  await api.patch('/gateway/active-memory-config', { config });
}

export async function enableActiveMemoryPlugin(): Promise<void> {
  await api.post('/gateway/plugins/active-memory/enable', {});
}

// ─── Session Config ────────────────────────────────────────────────

export async function getSessionConfig(): Promise<Record<string, unknown>> {
  const res = await api.get<{ data: Record<string, unknown> }>('/gateway/session-config');
  return res.data;
}

export async function updateSessionConfig(config: Record<string, unknown>): Promise<void> {
  await api.patch('/gateway/session-config', sanitizeSessionConfigPayload(config));
}

// ─── Cron Config (advanced) ────────────────────────────────────────

export async function getCronConfig(): Promise<Record<string, unknown>> {
  const res = await api.get<{ data: Record<string, unknown> }>('/gateway/cron-config');
  return res.data;
}

export async function updateCronConfig(config: Record<string, unknown>): Promise<void> {
  await api.patch('/gateway/cron-config', config);
}

// ─── Hooks Config ──────────────────────────────────────────────────

export async function getHooksConfig(): Promise<Record<string, unknown>> {
  const res = await api.get<{ data: Record<string, unknown> }>('/gateway/hooks-config');
  return res.data;
}

export async function updateHooksConfig(config: Record<string, unknown>): Promise<void> {
  await api.patch('/gateway/hooks-config', config);
}

export interface AvailableHook {
  id: string;
  name: string;
  description: string;
}

export async function getAvailableHooks(): Promise<AvailableHook[]> {
  const res = await api.get<{ data: AvailableHook[] }>('/gateway/hooks-config/available-hooks');
  return res.data ?? [];
}

// ─── Heartbeat Config ──────────────────────────────────────────────

export interface HeartbeatConfig {
  global: Record<string, unknown>;
  per_agent: Record<string, Record<string, unknown>>;
  agent_id_map: Record<string, string>;
  heartbeat_chats: Record<string, { conversation_id: string; deep_link: string; read_only: true } | null>;
  agent_statuses: Record<string, HeartbeatAgentStatus>;
}

export interface HeartbeatDestination {
  id: string;
  kind: 'micelclaw_chat' | 'channel';
  label: string;
  available: boolean;
  channel?: string;
  account_id?: string;
  unavailable_reason?: 'binding_required' | 'account_binding_required' | 'channel_disconnected';
}

export interface HeartbeatAgentStatus {
  state: 'active' | 'paused' | 'global_disabled' | 'missing_capabilities' | 'requirements_unknown' | 'active_without_chat' | 'invalid_heartbeat_file' | 'destination_unavailable' | 'gateway_unavailable';
  enabled: boolean;
  effective_every: string;
  task_count: number;
  tasks: Array<{ name: string; interval: string; requires: string[] | null; missing_domains?: string[]; suggested_skills?: string[] }>;
  destination: { kind: 'micelclaw_chat' | 'channel'; label: string; channel?: string; account_id?: string; available: boolean };
  last_run: { at: string; result: 'silent' | 'notice' | 'unknown'; task_runs: Record<string, string> } | null;
  parse_error?: string | null;
}

export async function getHeartbeatConfig(): Promise<HeartbeatConfig> {
  const res = await api.get<{ data: HeartbeatConfig }>('/gateway/heartbeat-config');
  return res.data;
}

export async function updateHeartbeatConfig(config: {
  global?: Record<string, unknown>;
  agentId?: string;
  agentHeartbeat?: Record<string, unknown>;
  destination_id?: string;
}): Promise<void> {
  await api.patch('/gateway/heartbeat-config', config);
}

export async function getHeartbeatDestinations(agentId: string): Promise<HeartbeatDestination[]> {
  const res = await api.get<{ data: HeartbeatDestination[] }>('/gateway/heartbeat-destinations', { agent_id: agentId });
  return res.data;
}

// ─── Bundled Skills ────────────────────────────────────────────────

export interface BundledSkill {
  id: string;
  name: string;
  description: string;
  icon: string;
  source: string;
  enabled: boolean;
  has_api_key: boolean;
  has_env: boolean;
}

export async function getBundledSkills(): Promise<BundledSkill[]> {
  const res = await api.get<{ data: BundledSkill[] }>('/gateway/bundled-skills');
  return Array.isArray(res.data) ? res.data : [];
}

export async function getSkillsConfig(): Promise<Record<string, unknown>> {
  const res = await api.get<{ data: Record<string, unknown> }>('/gateway/skills-config');
  return res.data;
}

export async function updateSkillsConfig(config: Record<string, unknown>): Promise<void> {
  await api.patch('/gateway/skills-config', config);
}

// ─── Model Providers Config ────────────────────────────────────────

export interface ProvidersConfig {
  mode: string;
  providers: Record<string, Record<string, unknown>>;
  auth: {
    profiles: Record<string, unknown>;
    order: Record<string, unknown>;
    cooldowns: Record<string, unknown>;
  };
}

export async function getProvidersConfig(): Promise<ProvidersConfig> {
  const res = await api.get<{ data: ProvidersConfig }>('/gateway/providers-config');
  return res.data;
}

export async function updateProvidersConfig(config: { models?: Record<string, unknown>; auth?: Record<string, unknown> }): Promise<void> {
  await api.patch('/gateway/providers-config', config);
}

// ─── Custom Provider: Discover + Delete ───────────────────────────

export interface DiscoveredModel {
  id: string;
  name: string;
  input: string[];
  size_bytes?: number | null; // Ollama: tamaño en disco (de /api/tags)
  // Metadata del catálogo CURADO (presente solo con match — chips del dash)
  max_context?: number | null;
  max_output?: number | null;
  caps?: { reasoning: boolean; vision: boolean; tools: boolean } | null;
  knowledge?: string | null;
  aa_slug?: string | null;
}

export interface DiscoverResult {
  provider: string;
  base_url: string;
  models: DiscoveredModel[];
}

export async function discoverProviderModels(providerId: string): Promise<DiscoverResult> {
  const res = await api.get<{ data: DiscoverResult }>(`/gateway/providers/${encodeURIComponent(providerId)}/discover`);
  return res.data;
}

export async function deleteProvider(providerId: string): Promise<void> {
  await api.delete(`/gateway/providers/${encodeURIComponent(providerId)}`);
}

// ─── OmniRoute (managed AI gateway provider) ──────────────────────
// OmniRoute es un AI gateway self-hosted OpenAI-compatible que Core instala/arranca como
// servicio gestionado (contenedor) y registra como provider `omniroute` en OpenClaw. El
// estado de arranque llega en vivo por WS (service.omniroute); estos endpoints disparan
// la instalación y leen el estado agregado (contenedor + provider registrado + modelos).

export interface OmniRouteStatus {
  installed: boolean;
  running: boolean;
  ready: boolean;                 // running + /v1/models responde
  provider_registered: boolean;   // models.providers.omniroute con baseUrl
  models_assigned: number;        // modelos omniroute/* asignados a agentes
  dashboard_url: string | null;   // http://127.0.0.1:20128 (abrir en pestaña nueva)
  ram_mb: number | null;
  uptime_seconds: number | null;
  start_error: string | null;
  image_present: boolean;
}

/** Instala/arranca OmniRoute (fire-and-forget). El progreso llega por WS service.omniroute. */
export async function startOmniroute(): Promise<{ starting: boolean }> {
  const res = await api.post<{ data: { starting: boolean } }>('/omniroute/start', {});
  return res.data;
}

export async function stopOmniroute(): Promise<void> {
  await api.post('/omniroute/stop', {});
}

export async function getOmnirouteStatus(): Promise<OmniRouteStatus> {
  const res = await api.get<{ data: OmniRouteStatus }>('/omniroute/status');
  return res.data;
}

// ─── Commands Config ───────────────────────────────────────────────

export async function getCommandsConfig(): Promise<Record<string, unknown>> {
  const res = await api.get<{ data: Record<string, unknown> }>('/gateway/commands-config');
  return res.data;
}

export async function updateCommandsConfig(config: Record<string, unknown>): Promise<void> {
  await api.patch('/gateway/commands-config', config);
}

// ─── Raw Config Editor (Ola 7, oc7-7) — admin-only ────────────────

export interface RawConfigResponse {
  content: string;
  hash: string;
  path: string;
}

export interface RawConfigBackup {
  filename: string;
  path: string;
  size_bytes: number;
  created_at: string;
}

export async function getRawConfig(): Promise<RawConfigResponse> {
  const res = await api.get<{ data: RawConfigResponse }>('/gateway/raw-config');
  return res.data;
}

export async function saveRawConfig(content: string, hash: string): Promise<{ ok: boolean; new_hash: string; backup: string }> {
  const res = await api.put<{ data: { ok: boolean; new_hash: string; backup: string } }>('/gateway/raw-config', { content, hash });
  return res.data;
}

export async function listRawConfigBackups(): Promise<RawConfigBackup[]> {
  const res = await api.get<{ data: RawConfigBackup[] }>('/gateway/raw-config/backups');
  return res.data;
}

/**
 * Contenido de un backup concreto. Restaurar = cargarlo en el editor y
 * guardarlo con el flujo normal (validación + hash + backup del estado
 * actual), no una escritura directa a disco.
 */
export async function getRawConfigBackup(filename: string): Promise<{ filename: string; content: string }> {
  const res = await api.get<{ data: { filename: string; content: string } }>(
    `/gateway/raw-config/backups/${encodeURIComponent(filename)}`,
  );
  return res.data;
}

// ─── Secrets Config (Ola 7, oc7-6.2) — admin-only ──────────────────

export interface EnvProvider {
  source: 'env';
  allowlist?: string[];
}

export interface FileProvider {
  source: 'file';
  path: string;
  mode?: 'singleValue' | 'json';
  timeout_ms?: number;
  max_bytes?: number;
}

export interface ExecProvider {
  source: 'exec';
  command: string;
  args?: string[];
  timeout_ms?: number;
  max_output_bytes?: number;
  json_only?: boolean;
  env?: Record<string, string>;
  trusted_dirs?: string[];
  allow_insecure_path?: boolean;
  allow_symlink_command?: boolean;
}

export type SecretProvider = EnvProvider | FileProvider | ExecProvider;

export interface SecretsConfig {
  providers?: Record<string, SecretProvider>;
  defaults?: {
    env?: string;
    file?: string;
    exec?: string;
  };
}

export interface SecretsTestResult {
  ok: boolean;
  length?: number;
  error?: string;
  duration_ms: number;
}

export async function getSecretsConfig(): Promise<SecretsConfig> {
  const res = await api.get<{ data: SecretsConfig }>('/gateway/secrets-config');
  return res.data;
}

export async function updateSecretsConfig(config: SecretsConfig): Promise<void> {
  await api.patch<{ data: { ok: boolean } }>('/gateway/secrets-config', config);
}

export async function testSecretProvider(provider: string, id: string): Promise<SecretsTestResult> {
  const res = await api.post<{ data: SecretsTestResult }>('/gateway/secrets/test', { provider, id });
  return res.data;
}

// ─── Environment Config (Ola 7) ────────────────────────────────────

export interface EnvConfig {
  shell_env?: {
    enabled?: boolean;
    timeout_ms?: number;
  };
  vars?: Record<string, string>;
}

export interface EnvConfigSnapshot { config: EnvConfig; configuration_revision: string | null }
export interface EnvConfigMutationIntent { removed_vars: readonly string[]; expected_revision: string }
export interface EnvConfigMutationReceipt { configuration_revision: string }
function envConfigurationRevision(value: unknown): string | null {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : null;
}
/** The revision belongs to this exact configured GET; no second source read. */
export async function getEnvSnapshot(): Promise<EnvConfigSnapshot> {
  const res = await api.get<{ data: EnvConfig; meta?: { configuration_revision?: unknown } }>('/gateway/env-config');
  return { config: res.data, configuration_revision: envConfigurationRevision(res.meta?.configuration_revision) };
}

export async function getEnvConfig(): Promise<EnvConfig> {
  const res = await api.get<{ data: EnvConfig }>('/gateway/env-config');
  return res.data;
}

export function updateEnvConfig(config: EnvConfig): Promise<void>;
export function updateEnvConfig(config: EnvConfig, intent: EnvConfigMutationIntent): Promise<EnvConfigMutationReceipt>;
export async function updateEnvConfig(config: EnvConfig, intent?: EnvConfigMutationIntent): Promise<void | EnvConfigMutationReceipt> {
  const res = await api.patch<{ data?: { ok?: boolean }; meta?: { configuration_revision?: unknown } }>('/gateway/env-config',
    intent ? { ...config, removed_vars: [...intent.removed_vars], expected_revision: intent.expected_revision } : config);
  if (!intent) return; // Existing callers retain their legacy no-metadata contract.
  const revision = envConfigurationRevision(res?.meta?.configuration_revision);
  if (res?.data?.ok !== true || !revision) throw new ApiError('ENV_CONFIG_UNCERTAIN', 'The configured environment save could not be confirmed.', undefined, 409);
  return { configuration_revision: revision };
}

// ─── Canvas Host Config (Ola 7) ────────────────────────────────────

export interface CanvasHostConfig {
  enabled?: boolean;
}

export async function getCanvasConfig(): Promise<CanvasHostConfig> {
  const res = await api.get<{ data: CanvasHostConfig }>('/gateway/canvas-config');
  return res.data;
}

export async function updateCanvasConfig(config: CanvasHostConfig): Promise<void> {
  await api.patch(
    '/gateway/canvas-config',
    sanitizeCanvasConfigPayload(config as Record<string, unknown>),
  );
}

// ─── Discovery Config (Ola 7) ──────────────────────────────────────

export interface DiscoveryConfig {
  mdns?: {
    mode?: 'off' | 'minimal' | 'full';
  };
  wide_area?: {
    enabled?: boolean;
    domain?: string;
  };
}

export async function getDiscoveryConfig(): Promise<DiscoveryConfig> {
  const res = await api.get<{ data: DiscoveryConfig }>('/gateway/discovery-config');
  return res.data;
}

export async function updateDiscoveryConfig(config: DiscoveryConfig): Promise<void> {
  await api.patch('/gateway/discovery-config', config);
}

// ─── UI Branding Config (Ola 7) ────────────────────────────────────

export interface UiConfig {
  seam_color?: string;
}

export async function getUiConfig(): Promise<UiConfig> {
  const res = await api.get<{ data: UiConfig }>('/gateway/ui-config');
  return res.data;
}

export async function updateUiConfig(config: UiConfig): Promise<void> {
  await api.patch('/gateway/ui-config', sanitizeUiConfigPayload(config as Record<string, unknown>));
}

// ─── Telemetry / OTel Config (Ola 7) ───────────────────────────────

export interface OtelConfig {
  enabled?: boolean;
  endpoint?: string;
  protocol?: string;
  headers?: Record<string, string>;
  service_name?: string;
  traces?: boolean;
  metrics?: boolean;
  logs?: boolean;
  sample_rate?: number;
  flush_interval_ms?: number;
}

export interface TelemetryConfigResponse {
  otel: OtelConfig;
  plugin_enabled: boolean;
}

export async function getTelemetryConfig(): Promise<TelemetryConfigResponse> {
  const res = await api.get<{ data: TelemetryConfigResponse }>('/gateway/telemetry-config');
  return res.data;
}

export async function updateTelemetryConfig(config: OtelConfig): Promise<void> {
  await api.patch('/gateway/telemetry-config', config);
}

export async function enableDiagnosticsOtelPlugin(): Promise<void> {
  await api.post('/gateway/plugins/diagnostics-otel/enable', {});
}

// ─── Logging Config (Ola 7) ────────────────────────────────────────

export interface LoggingConfig {
  level?: string;
  console_level?: string;
  console_style?: string;
  file?: string | null;
  max_file_bytes?: number;
  redact_patterns?: string[];
}

export async function getLoggingConfig(): Promise<LoggingConfig> {
  const res = await api.get<{ data: LoggingConfig }>('/gateway/logging-config');
  return res.data;
}

export async function updateLoggingConfig(config: LoggingConfig): Promise<void> {
  await api.patch(
    '/gateway/logging-config',
    sanitizeLoggingConfigPayload(config as Record<string, unknown>),
  );
}

// ─── Skills Status (single source for all apps) ───────────────────

export interface SkillStatus {
  name: string;
  description: string;
  source: string;
  emoji: string;
  /**
   * Display SSOT (Fase E): nombre/icono ya resueltos por el backend. ES la fuente
   * correcta del nombre e icono de la skill (por encima de `name`/`emoji` crudos).
   */
  display?: {
    name: string;
    icon: string;
    icon_kind: 'emoji' | 'lucide';
    color?: string;
  };
  eligible: boolean;
  disabled: boolean;
  always: boolean;
  skill_key: string;
  requirements: {
    bins: string[];
    any_bins: string[];
    env: string[];
    config: string[];
    os: string[];
  };
  missing: {
    bins: string[];
    any_bins: string[];
    env: string[];
    config: string[];
    os: string[];
  };
  install: Array<{ id: string; kind: string; label: string; bins: string[] }>;
}

export async function getSkillsStatus(): Promise<SkillStatus[]> {
  const res = await api.get<{ data: SkillStatus[] }>('/gateway/skills-status');
  return Array.isArray(res.data) ? res.data : [];
}

export async function installAppDeps(
  skillId: string,
  installId?: string,
): Promise<{ ok: boolean; message: string; skipped?: boolean }> {
  const res = await api.post<{ data: { ok: boolean; message: string; skipped?: boolean } }>(
    `/gateway/install-app-deps/${skillId}`,
    { installId },
    { timeout: 310000 }, // 5 min + 10s buffer
  );
  return res.data;
}

export async function updateSkillConfig(
  skillKey: string,
  config: { enabled?: boolean; apiKey?: string },
): Promise<void> {
  await api.post('/gateway/skills-update', { skillKey, ...config });
}

// ─── G8: compaction checkpoints ─────────────────────────────────────

export interface Checkpoint {
  id: string;
  ts?: string;
  trigger?: string;
  tokens_before?: number;
  tokens_after?: number;
  model?: string;
  summary_excerpt?: string;
}

export async function listConversationCheckpoints(conversationId: string): Promise<Checkpoint[]> {
  const res = await api.get<{ data: { checkpoints: Checkpoint[] } }>(
    `/conversations/threads/${conversationId}/checkpoints`,
  );
  return res.data.checkpoints ?? [];
}

export async function branchFromCheckpoint(conversationId: string, checkpointId: string): Promise<{
  new_conversation_id: string;
  new_session_key?: string;
  checkpoint_id: string;
}> {
  const res = await api.post<{ data: { new_conversation_id: string; new_session_key?: string; checkpoint_id: string } }>(
    `/conversations/threads/${conversationId}/checkpoints/${checkpointId}/branch`,
    {},
  );
  return res.data;
}

export async function restoreToCheckpoint(conversationId: string, checkpointId: string): Promise<{
  restored_to_ts: string | null;
  checkpoint_id: string;
}> {
  const res = await api.post<{ data: { restored_to_ts: string | null; checkpoint_id: string } }>(
    `/conversations/threads/${conversationId}/checkpoints/${checkpointId}/restore`,
    {},
  );
  return res.data;
}

// ─── Provider usage / quota (F3.1) ──────────────────────────────────
// Wraps GET /gateway/usage-status which calls the OpenClaw 5.17+
// `usage.status` RPC. Upstream tracks quota for subscription/OAuth
// providers (Claude Pro, GitHub Copilot, Gemini CLI, MiniMax, OpenAI
// Codex, Xiaomi, Z.AI). Raw-API-key providers don't have a public
// quota endpoint and never appear in `providers`.

export interface UsageWindow {
  label?: string;       // human label ("Today", "This week", ...)
  used?: number;
  limit?: number;
  remaining?: number;
  unit?: string;        // "tokens" | "requests" | "credits" | ...
  resets_at?: string;   // ISO
  // upstream sometimes nests extra fields here; we pass through raw
  [key: string]: unknown;
}

export interface ProviderUsage {
  provider: string;       // 'anthropic', 'openai-codex', 'google-gemini-cli', ...
  display_name: string;
  windows: UsageWindow[];
  error?: string;
}

export interface UsageStatus {
  updated_at: number;
  providers: ProviderUsage[];
}

export async function getUsageStatus(): Promise<UsageStatus> {
  const res = await api.get<{ data: UsageStatus }>('/gateway/usage-status');
  return res.data;
}

// ─── Token usage summary (F3.1 plan B) ──────────────────────────────
// Aggregated over our own `token_usage` table — covers ALL providers
// (raw API keys too), unlike the upstream `usage.status` RPC which is
// subscription-only. The chat header badge consumes this.

export type TokenUsageWindow = '1h' | '24h' | '7d' | '30d';

export interface TokenUsageModelRow {
  model: string;
  requests: number;
  tokens_input: number;
  tokens_output: number;
  tokens_total: number;
  cost_usd: number;
}

export interface TokenUsageSummary {
  window: TokenUsageWindow;
  from: string;  // ISO
  to: string;    // ISO
  models: TokenUsageModelRow[];
  totals: { tokens_total: number; cost_usd: number; requests: number };
}

export async function getTokenUsageSummary(window: TokenUsageWindow = '24h'): Promise<TokenUsageSummary> {
  const res = await api.get<{ data: TokenUsageSummary }>(`/token-usage/summary?window=${window}`);
  return res.data;
}

// ── Gateway Devices workspace (OpenClaw 11.7) ────────────────────────

export interface DeviceIdentity {
  name?: string;
  platform?: string;
  client_id?: string;
  mode?: string;
  version?: string;
  roles: string[];
  scopes: string[];
}
export interface DeviceCredential {
  role: string;
  scopes: string[];
  revision: number;
  created_at_ms: number;
  revoked_at_ms?: number;
  last_used_at_ms?: number;
}
export interface GatewayDeviceEntry extends DeviceIdentity {
  device_id: string;
  connected: boolean | null;
  protected?: boolean;
  operator_label?: string;
  remote_ip?: string;
  commands?: string[];
  approved_at_ms?: number;
  approved_via?: string;
  last_seen_at_ms?: number;
  tokens: DeviceCredential[];
}
export interface GatewayDeviceNode {
  node_id: string;
  name?: string;
  platform?: string;
  version?: string;
  paired: boolean;
  connected: boolean;
  remote_ip?: string;
  caps: string[];
  commands: string[];
  approved_at_ms?: number;
}
export interface GatewayDevicesWorkspace {
  observed_at_ms: number;
  presence_available: boolean;
  nodes_available: boolean;
  linking_available: boolean;
  host?: DeviceIdentity & { uptime_ms?: number; cpu_count?: number; memory_total_bytes?: number; memory_free_bytes?: number; disk_total_bytes?: number; disk_available_bytes?: number; load_average?: number[] };
  pending: Array<DeviceIdentity & { kind: 'device' | 'node'; request_id: string; device_id: string; requested_at_ms: number }>;
  paired: GatewayDeviceEntry[];
  nodes: GatewayDeviceNode[];
  connections: Array<DeviceIdentity & { connection_id: string }>;
}
export type DeviceOperation =
  | { action: 'approve' | 'reject'; kind: 'device' | 'node'; requestId: string; deviceId: string; requestedAtMs: number }
  | { action: 'rename'; deviceId: string; approvedAtMs: number; previousLabel: string | null; label: string }
  | { action: 'remove'; kind: 'device' | 'node'; deviceId: string; approvedAtMs: number }
  | { action: 'rotate' | 'revoke'; deviceId: string; role: string; tokenRevision: number }
  | { action: 'link'; access: 'limited' | 'node' | 'voice-node' };
export interface DeviceOperationReceipt {
  token?: string;
  token_delivery?: 'in-band' | 'withheld-cross-device';
  revision?: number;
  setup_id?: string;
  setup_code?: string;
  qr_data_url?: string;
  expires_at_ms?: number;
  access?: string;
  access_downgraded?: boolean;
}
export async function getDevicesWorkspace() {
  return (await api.get<{ data: GatewayDevicesWorkspace }>('/gateway/devices/workspace')).data;
}
export async function operateGatewayDevice(operation: DeviceOperation) {
  const payload = operation.action === 'link' ? operation : {
    action: operation.action, device_id: operation.deviceId,
    ...('kind' in operation && { kind: operation.kind }),
    ...('requestId' in operation && { request_id: operation.requestId, requested_at_ms: operation.requestedAtMs }),
    ...('approvedAtMs' in operation && { approved_at_ms: operation.approvedAtMs }),
    ...(operation.action === 'rename' && { label: operation.label, previous_label: operation.previousLabel }),
    ...('role' in operation && { role: operation.role, token_revision: operation.tokenRevision }),
  };
  return (await api.post<{ data: DeviceOperationReceipt }>('/gateway/devices/operation', payload)).data;
}
export async function getDeviceLinkStatus(id: string) {
  return (await api.get<{ data: { completed: boolean; delivery_uncertain: boolean } }>(
    `/gateway/devices/link-status/${encodeURIComponent(id)}`,
  )).data;
}

export interface ExecPolicyFields {
  security?: string;
  ask?: string;
  ask_fallback?: string;
  auto_allow_skills?: boolean;
}
export type ExecPolicyRule = { index: number; pattern?: string; last_used_at?: number };
export type ExecPolicySnapshot =
  | { read_only: true; enabled: boolean; default_action?: string; rules: { action?: string; pattern?: string; description?: string; shells?: string[]; enabled?: boolean }[]; constraints?: { key: string; enabled: boolean }[] }
  | { read_only: false; hash: string; defaults: ExecPolicyFields; resolved_defaults: ExecPolicyFields;
      agents: Array<ExecPolicyFields & { agent_id: string; allowlist: ExecPolicyRule[] }> };
export interface ExecPolicyDraft {
  baseHash: string;
  nodeId?: string;
  scope?: string;
  fields: { security?: string | null; ask?: string | null; askFallback?: string | null; autoAllowSkills?: boolean | null };
  allowlist?: Array<{ index: number } | { pattern: string }>;
}
export async function getDeviceExecPolicy(nodeId?: string) {
  const query = nodeId ? `?node_id=${encodeURIComponent(nodeId)}` : '';
  return (await api.get<{ data: ExecPolicySnapshot }>(`/gateway/devices/exec-policy${query}`)).data;
}
export async function saveDeviceExecPolicy(draft: ExecPolicyDraft) {
  const { askFallback, autoAllowSkills, ...fields } = draft.fields;
  return (await api.put<{ data: ExecPolicySnapshot }>('/gateway/devices/exec-policy', {
    base_hash: draft.baseHash, node_id: draft.nodeId, scope: draft.scope,
    fields: { ...fields, ask_fallback: askFallback, auto_allow_skills: autoAllowSkills }, allowlist: draft.allowlist,
  })).data;
}

export interface ExecNodeBindingsSnapshot {
  hash: string;
  default_node: string | null;
  writable: boolean;
  agents: Array<{ id: string; name: string; avatar?: string; node: string | null }>;
  applied: boolean | null;
}
export async function getDeviceExecBindings() {
  return (await api.get<{ data: ExecNodeBindingsSnapshot }>('/gateway/devices/exec-node')).data;
}
export async function saveDeviceExecBindings(baseHash: string, changes: Array<{ agentId?: string; nodeId: string | null }>) {
  return (await api.put<{ data: ExecNodeBindingsSnapshot }>('/gateway/devices/exec-node', {
    base_hash: baseHash, changes: changes.map(change => ({ agent_id: change.agentId, node_id: change.nodeId })),
  })).data;
}
