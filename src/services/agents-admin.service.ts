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

// ─── Agents admin service ──────────────────────────────────────────
//
// Wraps `/api/v1/agent-tokens/*` (agent API tokens — Dev section only)
// and `/api/v1/managed-agents/*/tool-access` (Tool Access Defaults
// section under AI & Agents) endpoints. Both are admin/dev surfaces
// for managing agents at the configuration layer.

import { api } from './api';

// ─── Types: agent tokens ────────────────────────────────────────────

export interface AgentToken {
  id: string;
  name: string;
  scopes: string[];
  agent_id: string | null;
  expires_at: string | null;
  created_at: string;
  last_used_at: string | null;
}

export interface CreateTokenResponse {
  id: string;
  name: string;
  scopes: string[];
  token: string;
}

// ─── Types: tool access ─────────────────────────────────────────────

export interface ToolAccessGlobal {
  profile: string | null;
  allow: string[] | null;
  also_allow: string[] | null;
  deny: string[] | null;
}

export interface ToolAccessResponseData {
  global_policy_revision: string | null;
  global: ToolAccessGlobal;
  agent: Record<string, unknown>;
  openclaw_agent_id: string;
}

export interface ManagedAgentRef {
  id: string;
}

/**
 * Full managed-agent record — different consumers (PermissionsSection,
 * ToolAccessDefaultsSection) need different fields. Returned as a
 * generic record; consumers narrow to what they need.
 */
export type ManagedAgent = Record<string, unknown> & { id: string };

// ─── Agent tokens ───────────────────────────────────────────────────

export async function listTokens(): Promise<AgentToken[]> {
  const res = await api.get<{ data: AgentToken[] }>('/agent-tokens');
  return res.data ?? [];
}

export async function createToken(params: {
  name: string;
  scopes: string[];
}): Promise<CreateTokenResponse> {
  const res = await api.post<{ data: CreateTokenResponse }>('/agent-tokens', params);
  return res.data;
}

export async function updateToken(id: string, patch: { name?: string }): Promise<void> {
  await api.patch(`/agent-tokens/${id}`, patch);
}

export async function deleteToken(id: string): Promise<void> {
  await api.delete(`/agent-tokens/${id}`);
}

// ─── Managed agents (admin views) ───────────────────────────────────

export async function listManagedAgents(): Promise<ManagedAgent[]> {
  const res = await api.get<{ data: ManagedAgent[] }>('/managed-agents');
  return res.data ?? [];
}

export async function getToolAccess(agentId: string): Promise<ToolAccessResponseData> {
  const res = await api.get<{ data: ToolAccessResponseData }>(
    `/managed-agents/${agentId}/tool-access`,
  );
  return res.data;
}

export async function updateToolAccess(
  agentId: string,
  body: {
    scope: 'global';
    expected_revision: string;
    profile: string;
    allow: string[] | null;
    deny: string[] | null;
  },
): Promise<void> {
  await api.patch(`/managed-agents/${agentId}/tool-access`, body);
}

/**
 * Assign a model to an agent (fully-qualified id, e.g. "nvidia/nemotron-3").
 * Applies to NEW sessions. Timeout 150s: the write goes through the Gateway's
 * FIFO config queue and under rate-limit pressure can take >60s to land
 * (same ceiling as the credential writes).
 */
export interface AgentModelOption { id: string; provider: string; name: string }

export interface AgentModelCatalog {
  models: AgentModelOption[];
  members?: { ref: string; row?: { name: string }; status: string; reason?: string }[];
  membership_status?: 'confirmed' | 'unavailable';
  catalog_status: 'confirmed' | 'unavailable';
  saved_model: string;
  agent_default_model?: string;
  model_revision?: string;
  defaults?: { primary_source: 'agent' | 'inherited'; fallbacks: string[]; configured_fallbacks?: string[] };
}

export interface ModelWriteReceipt {
  state: 'applied' | 'pending' | 'noop';
  pending: boolean;
  revision?: string;
  gateway_revision?: string;
}

export async function readAgentModelCatalog(agentId: string, signal?: AbortSignal) {
  const { data } = await api.get<{ data: AgentModelCatalog }>('/managed-agents/models', { agent_id: agentId }, { signal, timeout: 20_000 });
  return data;
}

export async function readAgentCreationModels(signal?: AbortSignal) {
  const { data } = await api.get<{ data: { models: AgentModelOption[]; default_model?: string } }>(
    '/managed-agents/models', { context: 'creation' }, { signal });
  return data;
}

export async function updateAgentModel(agentId: string, model: string) {
  const { data } = await api.post<{ data: { id: string; model: string; write_receipt: ModelWriteReceipt } }>(
    `/managed-agents/${agentId}/set-model?projection=model`, { model }, { timeout: 150_000 });
  return data;
}

export interface DecisionModelEntry {
  provider: string;
  id: string;
  name?: string;
  label?: string;
  availability?: boolean;
  incompatible_reason?: 'credential-missing' | 'connection-mode' | null;
  plugin_id?: string;
}

export interface AgentDecisionModelState {
  mode: 'inherit' | 'disabled' | 'model';
  model: string | null;
  global_model: string | null;
  effective_model: string | null;
  assistance?: DecisionAssistanceState;
}

export interface DecisionAssistanceState {
  configured: boolean;
  eligible: boolean;
  runtime_supported: boolean | null;
  effective: boolean | null;
  reason: 'disabled' | 'decision-model-missing' | 'runtime-capability-unknown' | 'unsupported-runtime' | null;
  native_tool_available: boolean | null;
  may_send_context_to_provider: boolean;
  grants_actions: false;
}

export const DECISION_MODELS_CHANGED = 'micelclaw:decision-models-changed';
export function notifyDecisionModelsChanged(agentId?: string) {
  window.dispatchEvent(new CustomEvent(DECISION_MODELS_CHANGED, { detail: { agentId } }));
}

export async function listDecisionModels(): Promise<{ models: DecisionModelEntry[]; default_model: string | null }> {
  const res = await api.get<{ data: { models: DecisionModelEntry[]; default_model: string | null } }>('/gateway/decision-models');
  return res.data;
}

export async function getAgentDecisionModel(agentId: string): Promise<AgentDecisionModelState> {
  const res = await api.get<{ data: AgentDecisionModelState }>(`/managed-agents/${agentId}/decision-model`);
  return res.data;
}

export async function updateAgentDecisionModel(agentId: string, body: { mode: AgentDecisionModelState['mode']; model?: string }): Promise<AgentDecisionModelState> {
  const res = await api.patch<{ data: AgentDecisionModelState }>(`/managed-agents/${agentId}/decision-model`, body, { timeout: 240_000 });
  notifyDecisionModelsChanged(agentId);
  return res.data;
}

export async function testAgentDecisionModel(agentId: string, body: {
  type: 'choice' | 'score' | 'boolean';
  text: string;
  criteria: Record<string, string> | string[];
}): Promise<Record<string, unknown>> {
  const res = await api.post<{ data: Record<string, unknown> }>(`/managed-agents/${agentId}/decision-model/test`, body, { timeout: 65_000 });
  return res.data;
}

// IN1-P: `updateManagedAgent` (el PATCH genérico que usaba PermissionsSection para
// escribir `permissions.allowed_domains`) se elimina con su único consumidor. El
// modelo viejo ya no tiene cliente en el dash Y el backend rechaza esa clave
// (400 PERMISSIONS_DOMAINS_REMOVED). Los scopes los concede la app/skill asignada.
