import { api } from '@/services/api';

export type ChannelRuntime = {
  configured?: boolean;
  running?: boolean;
  connected?: boolean;
  enabled?: boolean;
  linked?: boolean;
  busy?: boolean;
  mode?: string;
  health_state?: string;
  last_connected_at?: number | null;
  last_inbound_at?: number | null;
  last_outbound_at?: number | null;
  last_start_at?: number | null;
  last_stop_at?: number | null;
  last_probe_at?: number | null;
  dm_policy?: string;
};
export type ChannelIssue = {
  account_id: string; scope: 'account' | 'channel';
  reason: 'intent' | 'permissions' | 'config' | 'auth' | 'runtime' | 'signal-spawn' | 'reload-pending' | 'not-running' | 'disconnected' | 'stale-transport';
};
export type ChannelDetails = {
  service_origin?: string; probe_ok?: boolean; mode?: 'polling' | 'webhook'; bot_username?: string;
  credential_source?: 'file' | 'env' | 'inline' | 'none'; audience_type?: 'app-url' | 'project-number';
};
export type ChannelAccount = ChannelRuntime & { account_id: string; name?: string; details?: ChannelDetails };
export type ChannelEntry = {
  id: string; label: string; detail_label?: string; default_account_id?: string;
  status: ChannelRuntime; accounts: ChannelAccount[];
  observed_at?: string; diagnostics_partial?: boolean;
  diagnostics?: { issues: ChannelIssue[]; details?: ChannelDetails };
};
export type ChannelPlugin = { id: string; label: string; detail_label?: string; installed: boolean; plugin_state: string };
export type ChannelsSnapshot = { channels: ChannelEntry[]; observed_at: string; partial: boolean };
export type PairingAccount = {
  channel: string; channel_label: string; account_id: string; account_label?: string; notify_supported: boolean;
};
export type PairingRequest = PairingAccount & {
  request_id: string; sender_label: string; sender_id: string;
  created_at: string; last_seen_at: string; expires_at: string;
};
export type PairingSnapshot = {
  accounts: PairingAccount[]; requests: PairingRequest[]; command_owner_configured: boolean;
  limits: { pending_per_account: number; ttl_ms: number };
};
export type PairingResult = {
  request_id: string; sender_id: string;
  notification?: 'not-requested' | 'sent' | 'unsupported' | 'failed';
  command_owner_bootstrap?: 'not-requested' | 'configured' | 'already-configured' | 'unavailable';
};

export async function readChannels(signal: AbortSignal, probe = false, channel?: string) {
  const data = (await api.get<{ data: ChannelsSnapshot }>('/gateway/channels/workspace', { ...(probe && { probe: true }), channel },
    { signal, timeout: probe ? 24_000 : 12_000 })).data;
  if (channel && !data.channels.some(entry => entry.id === channel)) throw new Error('Gateway no devolvió el estado de este canal.');
  return data;
}

export function mergeChannelCheck(previous: ChannelsSnapshot | undefined, next: ChannelsSnapshot, channel: string): ChannelsSnapshot {
  const target = next.channels.find(entry => entry.id === channel);
  if (!previous || !target) return next;
  const entry = { ...target, observed_at: target.observed_at ?? next.observed_at, diagnostics_partial: next.partial };
  return { ...previous, channels: previous.channels.some(item => item.id === channel)
    ? previous.channels.map(item => item.id === channel ? entry : item) : [...previous.channels, entry] };
}
export async function readDmRequests(signal: AbortSignal) {
  return (await api.get<{ data: PairingSnapshot }>('/gateway/channels/dm-requests', undefined, { signal })).data;
}
export async function readChannelCatalogue(signal: AbortSignal) {
  return (await api.get<{ data: ChannelPlugin[] }>('/gateway/channels/catalogue', undefined, { signal })).data;
}
export async function updateDmRequest(action: 'approve' | 'dismiss', request: PairingRequest, options?: { notify: boolean; owner: boolean }) {
  const { channel, account_id: accountId, request_id: requestId } = request;
  return (await api.post<{ data: PairingResult }>(`/gateway/channels/dm-requests/${action}`, {
    channel, accountId, requestId, ...(options && { notify: options.notify, bootstrapCommandOwner: options.owner }),
  }, { timeout: 22_000 })).data;
}

export type ConfigValue = string | number | boolean | null | ConfigValue[] | { [key: string]: ConfigValue };
export type ConfigObject = { [key: string]: ConfigValue };
export type ConfigSchema = {
  type?: string | string[];
  title?: string;
  description?: string;
  properties?: Record<string, ConfigSchema>;
  additionalProperties?: boolean | ConfigSchema;
  items?: ConfigSchema;
  required?: string[];
  enum?: ConfigValue[];
  const?: ConfigValue;
  anyOf?: ConfigSchema[];
  oneOf?: ConfigSchema[];
  default?: ConfigValue;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  minItems?: number;
  maxItems?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
};
export type ConfigHint = { label?: string; help?: string; placeholder?: string; sensitive?: boolean; advanced?: boolean; order?: number };
export type ChannelEditorSnapshot = {
  hash: string;
  scopeAccountId?: string;
  inheritedDefault?: boolean;
  configRevisionHash?: string;
  appliedConfigHash?: string;
  value?: ConfigObject;
  schema?: ConfigSchema;
  hints: Record<string, ConfigHint>;
};

export async function readChannelEditor(channel: string, accountId: string | undefined, signal?: AbortSignal, schema = true) {
  return (await api.get<{ data: ChannelEditorSnapshot }>(`/gateway/channels/${encodeURIComponent(channel)}/editor`,
    { account_id: accountId, schema: schema ? undefined : 'false' }, { signal, timeout: 17_000 })).data;
}
export async function writeChannelEditor(channel: string, account: string | undefined, method: 'config.set' | 'config.apply' | 'channel.disable', baseHash: string, value?: ConfigObject) {
  return (await api.post<{ data: { hash?: string; noop?: boolean } }>(`/gateway/channels/${encodeURIComponent(channel)}/native-config`, {
    accountId: account, method, baseHash, raw: JSON.stringify(value ?? {}), scopeOnly: true,
  }, { timeout: 68_000 })).data;
}

type WizardValue = ConfigValue;
export type ChannelWizardStep = {
  id: string; type: 'note' | 'select' | 'text' | 'confirm' | 'multiselect' | 'progress' | 'action';
  title?: string; message?: string; progressMessage?: string; sensitive?: boolean; placeholder?: string;
  options?: { value: WizardValue; label: string; hint?: string }[];
  initialValue?: WizardValue;
  executor?: 'gateway' | 'client';
  externalUrl?: string;
  deviceCode?: { code: string; expiresInMinutes?: number; message?: string };
  coreChannelCommit?: { channel: string; accountId: string; baseHash: string };
};
export type ChannelWizardResult = {
  sessionId: string; done: boolean; status?: 'running' | 'done' | 'cancelled' | 'error';
  step?: ChannelWizardStep; validationError?: string; error?: string;
  accounts?: { channel: string; accountId: string }[];
  scopedChannelCommit?: { hash: string; baseHash: string; accounts: { channel: string; accountId: string }[] };
};
export async function startChannelSetup(channel: string) {
  return (await api.post<{ data: ChannelWizardResult }>('/gateway/channels/setup', { channel }, { timeout: 125_000 })).data;
}
export async function answerChannelSetup(sessionId: string, stepId: string, value?: WizardValue) {
  return (await api.post<{ data: ChannelWizardResult }>(`/gateway/channels/setup/${encodeURIComponent(sessionId)}/answer`,
    { stepId, value }, { timeout: 125_000 })).data;
}
export async function cancelChannelSetup(sessionId: string) {
  await api.delete(`/gateway/channels/setup/${encodeURIComponent(sessionId)}`);
}
export type WhatsAppPluginState = {
  state: 'available' | 'installing' | 'installed' | 'setup_available' | 'ready' | 'blocked';
  artifact: { name: string; version: string };
  confirmation_id?: string;
};
const whatsappPluginPath = '/gateway/plugins/channels/whatsapp';
export async function readWhatsAppPlugin() {
  return (await api.get<{ data: WhatsAppPluginState }>(whatsappPluginPath, undefined, { timeout: 40_000 })).data;
}
export async function installWhatsAppPlugin(confirmationId: string) {
  return (await api.post<{ data: { receipt: { operation_id: string; generation: number; restart_required: boolean } } }>(
    whatsappPluginPath, { confirm: true, confirmation_id: confirmationId }, { timeout: 170_000 },
  )).data;
}
export type WhatsAppLinkResult =
  | { state: 'waiting'; qr_data_url?: string }
  | { state: 'linked' | 'expired' }
  | { state: 'stopped'; reason: 'logged_out' | 'timeout' | 'already_linked' | 'unconfirmed' };
export type WhatsAppAgentAssignment = {
  revision: string; applied: boolean; agent_id: string | null; agent_label: string;
  options: { id: string; name: string }[];
};
const whatsappAgentPath = (accountId: string) => `/gateway/channels/whatsapp/agent/${encodeURIComponent(accountId)}`;
export async function readWhatsAppAgent(accountId: string, signal: AbortSignal) {
  return (await api.get<{ data: WhatsAppAgentAssignment }>(whatsappAgentPath(accountId), undefined, { signal })).data;
}
export async function assignWhatsAppAgent(accountId: string, agentId: string, revision: string, signal: AbortSignal) {
  return (await api.patch<{ data: { changed: boolean } }>(whatsappAgentPath(accountId), { agent_id: agentId, revision },
    { signal, timeout: 75_000 })).data;
}
export async function linkWhatsApp(accountId: string, operation: 'start' | 'wait', signal: AbortSignal) {
  return (await api.post<{ data: WhatsAppLinkResult }>(
    `/gateway/channels/whatsapp/setup/${encodeURIComponent(accountId)}`,
    { operation },
    { signal, timeout: operation === 'start' ? 45_000 : 25_000 },
  )).data;
}
