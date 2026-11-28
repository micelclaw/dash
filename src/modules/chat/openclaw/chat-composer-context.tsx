/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-composer-context.tsx, lib/sessions/context-budget.ts, styles/chat/layout.css.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { api } from '@/services/api';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { readNativeChatConfiguration, type NativeChatComposerSettings, type NativeChatConfiguration } from '@/services/openclaw-react-chat.service';
import { useAuthStore } from '@/stores/auth.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { ChatComposerContextPanel } from './chat-composer-context-panel';
import { getContextNoticeViewModel, matchContextQuota, type ChatContextQuota, type ChatContextReport } from './chat-composer-context-model';
import type { ChatSendScope } from './chat-send-contract';
import './chat-composer-context.css';

type Props = {
  scope: ChatSendScope;
  settings?: NativeChatComposerSettings;
  configuration?: NativeChatConfiguration;
  historyRevision?: string | null;
  presented?: boolean;
  onOpenContext?: (trigger: HTMLButtonElement) => void;
  surface?: 'picker' | 'panel';
  quota?: ChatContextQuota;
};

const radius = 6.5;
const circumference = 2 * Math.PI * radius;

export function ChatComposerContext({ scope, presented = true, ...props }: Props) {
  const principal = useAuthStore(state => `${state.user?.id ?? ''}:${state.sessionGeneration}`);
  const revoked = useChatWorkspaceStore(state => state.byConversation[scope.conversationId]?.revoked);
  if (!presented || revoked || principal !== scope.principal) return null;
  const key = JSON.stringify([scope.principal, scope.conversationId, scope.sessionKey, scope.sessionId]);
  return <ContextForSession key={key} scope={scope} {...props} />;
}

function ContextForSession({ scope, settings, configuration, historyRevision, onOpenContext, quota, surface = 'picker' }: Props) {
  const { conversationId, sessionId, sessionKey } = scope;
  const currentProvider = configuration?.modelProvider ?? settings?.modelProvider;
  const currentModel = configuration?.model ?? settings?.model;
  const readKey = JSON.stringify([currentProvider, currentModel, configuration?.sessionModelRevision, historyRevision]);
  const [observed, setObserved] = useState<{ key: string; details?: NativeChatConfiguration }>();
  const [openKey, setOpenKey] = useState<string>();
  const trigger = useRef<HTMLButtonElement>(null);
  const open = surface === 'panel' || openKey === readKey;
  useEffect(() => {
    if (scope.initialAgent) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void readNativeChatConfiguration(conversationId, { session_key: sessionKey, session_id: sessionId }, controller.signal)
        .then(details => { if (!controller.signal.aborted) setObserved({ key: readKey, details }); })
        .catch(() => { if (!controller.signal.aborted) setObserved({ key: readKey }); });
    }, 220);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [conversationId, readKey, scope.initialAgent, sessionId, sessionKey]);
  const configMatches = configuration?.key === sessionKey && configuration?.sessionId === sessionId;
  const details = observed?.key === readKey ? observed.details : configMatches ? configuration : undefined;
  const model = getContextNoticeViewModel(details);
  const group = matchContextQuota(quota, { principal: scope.principal, sessionId, agentId: details?.agentId ?? sessionKey.split(':')[1],
    provider: details?.modelProvider ?? currentProvider, modelRevision: details?.sessionModelRevision });
  const [reported, setReported] = useState<{ key: string; report: ChatContextReport | null }>();
  const revision = details?.sessionModelRevision;
  const reportUsed = model?.used;
  const reportKey = open && revision && reportUsed !== undefined && !scope.initialAgent
    ? JSON.stringify([readKey, revision, reportUsed]) : undefined;
  const report = reported?.key === reportKey ? reported?.report : undefined;
  useEffect(() => {
    if (!reportKey || !revision || reportUsed === undefined || report !== undefined) return;
    const controller = new AbortController();
    void api.get<{ data: { session_key: string; session_id: string; model_revision: string; total_tokens: number; report: ChatContextReport | null } }>(
      `/conversations/threads/${encodeURIComponent(conversationId)}/native-context`,
      { session_id: sessionId, model_revision: revision }, { signal: controller.signal },
    ).then(({ data }) => {
      if (controller.signal.aborted) return;
      const match = data?.session_key === sessionKey && data.session_id === sessionId &&
        data.model_revision === revision && data.total_tokens === reportUsed;
      setReported({ key: reportKey, report: match ? data.report : null });
    }).catch(() => { if (!controller.signal.aborted) setReported({ key: reportKey, report: null }); });
    return () => controller.abort();
  }, [conversationId, report, reportKey, reportUsed, revision, sessionId, sessionKey]);
  if (surface === 'panel') return <section className="chat-context-side" aria-label="Detalles del contexto">
    <h3>Contexto</h3>
    {model || group ? <ChatComposerContextPanel model={model} quota={group} report={report}
      reportPending={Boolean(reportKey && report === undefined)} /> :
      <p role="status">{observed?.key === readKey ? 'Gateway no tiene un desglose acreditado para esta sesión.' : 'Consultando el contexto…'}</p>}
  </section>;
  if (!model && !group) return null;
  const summary = model ? `Uso del contexto: ${model.detail} · ${model.approximate ? '~' : ''}${model.pct}%` : 'Consumo del proveedor';
  return <div className="context-usage" style={model?.warning ? { '--ctx-color': `color-mix(in srgb, var(--amber), var(--danger) ${model.warningMix}%)` } as CSSProperties : undefined}>
    <Popover open={open} onOpenChange={next => setOpenKey(next ? readKey : undefined)}>
      <PopoverTrigger asChild>
        <button ref={trigger} className="context-ring" type="button" title="Contexto y consumo" aria-label={summary}>
          <svg className="context-ring__dial" viewBox="0 0 16 16" aria-hidden="true">
            <circle className="context-ring__track" cx={8} cy={8} r={radius} />
            <circle className="context-ring__fill" cx={8} cy={8} r={radius} strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - (model?.pct ?? 0) / 100)} />
          </svg>
        </button>
      </PopoverTrigger>
      <PopoverContent className="context-usage__popover" side="top" align="end" aria-label="Contexto y consumo"
        style={{ width: 'min(300px, calc(100vw - 42px))', padding: 14 }}>
        <ChatComposerContextPanel model={model} quota={group} report={report} reportPending={Boolean(reportKey && report === undefined)}
          onOpenContext={onOpenContext && (() => {
            if (!trigger.current) return;
            setOpenKey(undefined);
            onOpenContext(trigger.current);
          })} />
      </PopoverContent>
    </Popover>
  </div>;
}
