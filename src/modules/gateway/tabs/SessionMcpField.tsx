import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import { useAuthStore } from '@/stores/auth.store';
import type { ObservedSession, SessionTarget } from '../lib/personal-sessions';
import { readSessionMcpCatalog, rediscoverSessionMcpCatalog, type SessionMcpChange, type SessionMcpDiscovery } from './personal-session-api';

export type EditMcpPolicy = (target: ObservedSession, change: SessionMcpChange, label: string) => void;

const selectClass = 'h-8 max-w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-sm';

type SessionMcpFieldProps = {
  target: SessionTarget;
  disabled: boolean;
  writeDisabled?: boolean;
  revision?: number;
  onChange: (target: ObservedSession, change: SessionMcpChange) => void;
};

export function SessionMcpField(props: SessionMcpFieldProps) {
  const { key, agentId, sessionId } = props.target;
  const generation = useAuthStore(state => state.sessionGeneration);
  return <ScopedMcpField key={JSON.stringify([generation, key, agentId, sessionId])} {...props} />;
}

function ScopedMcpField({ target, disabled, writeDisabled = false, revision = 0, onChange }: SessionMcpFieldProps) {
  const { t } = useI18n();
  const [attempt, setAttempt] = useState<{ id: number; discoverAt?: number }>({ id: 0 });
  const [result, setResult] = useState<{ attempt: number; revision: number } & Partial<SessionMcpDiscovery>>();
  const [selected, setSelected] = useState({ server: '', tool: '' });
  const lastDiscovery = useRef<number | undefined>(undefined);
  const focusCatalog = useRef(false);
  const serverField = useRef<HTMLSelectElement>(null);
  const emptyCatalog = useRef<HTMLSpanElement>(null);
  const { key, agentId, sessionId } = target;
  useEffect(() => {
    if (!attempt.id) return;
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      const discover = attempt.discoverAt === revision && lastDiscovery.current !== attempt.id;
      if (discover) lastDiscovery.current = attempt.id;
      const scope = { key, agentId, sessionId };
      const read = discover ? rediscoverSessionMcpCatalog(scope, controller.signal)
        : readSessionMcpCatalog(scope, controller.signal).then(catalog => ({ catalog }));
      void read.then(observation => {
        if (!controller.signal.aborted) setResult({ attempt: attempt.id, revision, ...observation });
      }, () => {
        if (!controller.signal.aborted) {
          if (discover) lastDiscovery.current = undefined;
          setResult({ attempt: attempt.id, revision });
        }
      });
    });
    return () => controller.abort();
  }, [attempt, key, agentId, sessionId, revision]);
  const current = result?.attempt === attempt.id && result.revision === revision ? result : undefined;
  const reading = attempt.id > 0 && !current;
  const discovering = reading && attempt.discoverAt === revision;
  const catalog = current?.catalog ?? (reading ? result?.catalog : undefined);
  const controlsDisabled = disabled || reading;
  const writeBlocked = controlsDisabled || writeDisabled;
  useLayoutEffect(() => {
    if (!catalog || !focusCatalog.current) return;
    focusCatalog.current = false;
    if (document.activeElement === document.body) {
      (serverField.current ?? emptyCatalog.current)?.focus({ preventScroll: true });
    }
  }, [catalog]);
  const server = catalog?.servers.find(entry => entry.server === selected.server);
  const tool = server?.tools.find(entry => entry.tool === selected.tool);
  const serverUnapplied = !controlsDisabled && server?.override === false && server.tools.some(entry => entry.offered);
  const toolUnapplied = !controlsDisabled && tool?.blocked && tool.offered;
  return <section className="mt-3 space-y-2" aria-label={t('gateway.sessionEdit.mcp')} aria-busy={controlsDisabled || undefined}>
    {(discovering || catalog && reading) && <p role="status" className="text-xs text-muted-foreground">{t(discovering
      ? 'gateway.sessionEdit.mcpDiscovering' : 'gateway.sessions.loading')}</p>}
    {current?.discoveryIssue && <p role="alert" className="text-xs text-muted-foreground">{t(current.discoveryIssue === 'runtime-unavailable'
      ? 'gateway.sessionEdit.mcpDiscoveryRuntimeUnavailable' : 'gateway.sessionEdit.mcpDiscoveryFailed')}</p>}
    <div className="flex flex-wrap items-center gap-2">
      <span>{t('gateway.sessionEdit.mcp')}</span>
      {catalog ? catalog.servers.length > 0
        ? <select ref={serverField} aria-label={t('gateway.sessionEdit.mcpServer')} className={selectClass} value={server?.server ?? ''}
          onChange={event => setSelected({ server: event.currentTarget.value, tool: '' })} disabled={controlsDisabled}>
          <option value="">{t('gateway.sessionEdit.mcpServer')}</option>
          {catalog.servers.map(entry => <option key={entry.server} value={entry.server}>{entry.server}</option>)}
        </select>
        : <span ref={emptyCatalog} tabIndex={-1} className="text-xs text-muted-foreground">{t('gateway.sessionEdit.mcpEmpty')}</span>
        : <>
          {reading && <span role="status">{t('gateway.sessions.loading')}</span>}
          {current && <span role="alert">{t('gateway.sessionEdit.mcpReadFailed')}</span>}
          <Button type="button" size="sm" variant="outline" aria-disabled={disabled || reading}
            className="aria-disabled:cursor-default aria-disabled:opacity-50"
            onClick={() => {
              if (disabled || reading) return;
              focusCatalog.current = true;
              setAttempt(previous => ({ id: previous.id + 1 }));
            }}>{t('gateway.sessionEdit.mcpRead')}</Button>
        </>}
      {catalog && server && <>
        <span role={serverUnapplied ? 'alert' : undefined} className="text-xs text-muted-foreground">{t(serverUnapplied
          ? 'gateway.sessionEdit.mcpUnapplied' : server.override === false
          ? 'gateway.sessionEdit.mcpServerBlocked' : server.configured
            ? 'gateway.sessionEdit.mcpServerKnown' : 'gateway.sessionEdit.mcpServerUnavailable')}</span>
        {(server.configured || server.override === false) &&
          <Button type="button" size="sm" variant="outline" aria-disabled={writeBlocked}
            className="aria-disabled:cursor-default aria-disabled:opacity-50"
            onClick={() => {
              if (!writeBlocked) onChange(catalog.target, {
                kind: 'server', server: server.server, expected: server.override, blocked: server.override !== false,
              });
            }}>{t(server.override === false ? 'gateway.sessionEdit.mcpRestoreServer' : 'gateway.sessionEdit.mcpBlockServer')}</Button>}
        {server.override === true &&
          <Button type="button" size="sm" variant="outline" aria-disabled={writeBlocked}
            className="aria-disabled:cursor-default aria-disabled:opacity-50"
            onClick={() => {
              if (!writeBlocked) onChange(catalog.target, {
                kind: 'server', server: server.server, expected: server.override, blocked: false,
              });
            }}>{t('gateway.sessionEdit.mcpRestoreServer')}</Button>}
      </>}
    </div>
    {catalog && server && <div className="flex flex-wrap items-center gap-2">
      {server.catalogIssue && <span role={server.catalogIssue === 'error' ? 'alert' : 'status'}
        className="text-xs text-muted-foreground">{t(`gateway.sessionEdit.mcpCatalog.${server.catalogIssue}`)}</span>}
      {server.tools.length ? <select aria-label={t('gateway.sessionEdit.mcpTool')} className={selectClass}
        value={tool?.tool ?? ''} disabled={controlsDisabled}
        onChange={event => setSelected({ server: server.server, tool: event.currentTarget.value })}>
        <option value="">{t('gateway.sessionEdit.mcpTool')}</option>
        {server.tools.map(entry => <option key={entry.tool} value={entry.tool}>{entry.tool}</option>)}
      </select> : !server.catalogIssue && <span className="text-xs text-muted-foreground">{t('gateway.sessionEdit.mcpNoTools')}</span>}
      {server.catalogIssue && <Button type="button" size="sm" variant="outline" aria-disabled={controlsDisabled}
        onClick={() => {
          if (!controlsDisabled) setAttempt(previous => ({ id: previous.id + 1, discoverAt: revision }));
        }}>{t('gateway.sessionEdit.mcpDiscover')}</Button>}
      {tool && <span role={toolUnapplied ? 'alert' : undefined} className="text-xs text-muted-foreground">{t(toolUnapplied
        ? 'gateway.sessionEdit.mcpUnapplied' : tool.blocked
        ? 'gateway.sessionEdit.mcpToolBlocked' : tool.offered
          ? 'gateway.sessionEdit.mcpToolOffered' : 'gateway.sessionEdit.mcpToolUnavailable')}</span>}
      {tool && ((tool.offered && server.override !== false) || tool.blocked) &&
        <Button type="button" size="sm" variant="outline" aria-disabled={writeBlocked}
          className="aria-disabled:cursor-default aria-disabled:opacity-50"
          onClick={() => {
            if (!writeBlocked) onChange(catalog.target, {
              kind: 'tool', server: server.server, tool: tool.tool, expected: tool.blocked, blocked: !tool.blocked,
            });
          }}>{t(tool.blocked ? 'gateway.sessionEdit.mcpRestoreTool' : 'gateway.sessionEdit.mcpBlockTool')}</Button>}
    </div>}
  </section>;
}
