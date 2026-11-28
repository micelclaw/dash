export type NativeAutomationSelection = { jobId: string; runId?: string };

export function validNativeAutomationId(value: unknown): value is string {
  return typeof value === 'string' && /^[\x21-\x7e]{1,128}$/u.test(value);
}

export type NativeHostNavigation =
  | { kind: 'entity'; entityType: string; entityId: string; newTab: boolean }
  | { kind: 'micelhub'; tab: 'plugins' | 'apps'; focus?: string }
  | { kind: 'mcp-settings' }
  | { kind: 'voice-settings'; section: 'providers' | 'microphone' }
  | { kind: 'models'; section: 'advanced' | 'catalog'; provider?: string }
  | { kind: 'agent'; agentId: string }
  | { kind: 'gateway'; tab: 'sessions' | 'channels' | 'devices' | 'cron' | 'overview' }
  | ({ kind: 'automations' } & NativeAutomationSelection)
  | { kind: 'session'; sessionKey: string; sessionId?: string; action: 'open' }
  | { kind: 'session'; sessionKey: string; sessionId: string; action: 'new-tab' | 'new-window' | 'copy' | 'copy-preview' };

export const NATIVE_COLOR_TOKENS = [
  'background', 'surface', 'card', 'hover', 'border', 'text', 'muted', 'accent', 'accentText', 'danger',
] as const;

export type NativeHostAppearance = {
  mode: 'light' | 'dark';
  locale: 'es' | 'en';
  colors: Partial<Record<(typeof NATIVE_COLOR_TOKENS)[number], string>>;
};

export function webchatConversationId(sessionKey: string): string | undefined {
  return /^agent:[a-z\d][a-z\d_-]{0,63}:webchat:([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/iu.exec(sessionKey)?.[1];
}

export function nativeChatHref(conversationId: string): string {
  return '/chat?' + new URLSearchParams({ conversation: conversationId });
}

export function nativeManagementHref(intent: Exclude<NativeHostNavigation, { kind: 'entity' | 'session' }>): string {
  switch (intent.kind) {
    case 'models': return '/gateway?' + new URLSearchParams({
      tab: 'models', view: intent.section, ...(intent.provider && { provider: intent.provider }),
    });
    case 'agent': return '/agents?' + new URLSearchParams({ selected: intent.agentId });
    case 'gateway': return '/gateway?' + new URLSearchParams({ tab: intent.tab });
    case 'automations': return '/gateway?' + new URLSearchParams({
      tab: 'cron', job: intent.jobId, ...(intent.runId && { run: intent.runId }),
    });
    case 'micelhub': return '/micelhub?' + new URLSearchParams({
      tab: intent.tab, ...(intent.focus && { focus: intent.focus }),
    });
    case 'mcp-settings': return '/settings/mcp-connections';
    case 'voice-settings': return '/settings/voice';
  }
}
