import { nativeChatHref, nativeManagementHref, validNativeAutomationId, type NativeAutomationSelection, type NativeHostNavigation } from '../../../services/native-shell-contract.ts';

type GatewayIntent = Extract<NativeHostNavigation, { kind: 'gateway' | 'models' | 'automations' }>;

export function nativeGatewayHref(intent: GatewayIntent): string {
  return nativeManagementHref(intent);
}

export function personalGatewayManagement(path: string, search: string): boolean {
  const tabs = new URLSearchParams(search).getAll('tab');
  return path === '/gateway' && tabs.length === 1
    && ['sessions', 'cron', 'automations', 'heartbeat'].includes(tabs[0] ?? '');
}

export function nativeAutomationSelection(query: URLSearchParams): NativeAutomationSelection | null | undefined {
  const jobs = query.getAll('job');
  const runs = query.getAll('run');
  if (!jobs.length && !runs.length) return undefined;
  if (jobs.length !== 1 || !validNativeAutomationId(jobs[0]) || runs.length > 1
    || (runs.length === 1 && !validNativeAutomationId(runs[0]))) return null;
  return { jobId: jobs[0], ...(runs.length && { runId: runs[0] }) };
}

export type NativeSessionDestination = {
  session_key: string;
  session_id: string;
  agent_id: string;
  conversation_id: string | null;
};

export function nativeGatewaySessionHref(target: Pick<NativeSessionDestination, 'session_key' | 'session_id'>, preview = false): string {
  return '/gateway?' + new URLSearchParams({
    tab: 'sessions', session_key: target.session_key, session_id: target.session_id,
    ...(preview && { preview: '1' }),
  });
}

export function gatewaySessionDestinationHref(target: NativeSessionDestination): string {
  return target.conversation_id ? nativeChatHref(target.conversation_id) : nativeGatewaySessionHref(target);
}

