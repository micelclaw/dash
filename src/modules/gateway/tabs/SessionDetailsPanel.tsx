import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n';
import { ApiError } from '@/services/api';
import { useAuthStore } from '@/stores/auth.store';
import {
  nativeFastMode, normalizeSessionLabel, observedSession, sessionRunLabel,
  type MutationReceipt, type ObservedSession, type SessionDetail, type SessionModel, type SessionPatch,
  type SessionOption, type SessionTarget,
} from '../lib/personal-sessions';
import { readSessionDetail, readSessionModels, type SessionWebSearchPolicy } from './personal-session-api';
import { SessionWebSearchField } from './SessionWebSearchField';
import { SessionSkillsField, type EditSkillPolicy } from './SessionSkillsField';
import { SessionMcpField, type EditMcpPolicy } from './SessionMcpField';

const colors = ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan'];
const icons = ['braces', 'book', 'monitor', 'bot', 'kanban', 'coins'];
const levels = (values: string[]) => values.map(id => ({ id }));

export const sessionSelectClass = 'h-8 max-w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ring)]';

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">{label}{children}</label>;
}

function Choice({ label, value, options, onChange, disabled, inherited }: {
  label: string; value?: string; options: SessionOption[]; disabled?: boolean;
  onChange: (value: string) => void; inherited?: string;
}) {
  const { t } = useI18n();
  return <Field label={label}>
    <select className={sessionSelectClass} aria-label={label} value={value ?? ''} onChange={e => onChange(e.currentTarget.value)} disabled={disabled}>
      <option value="">{inherited ? t('gateway.sessionEdit.inheritsValue', { value: inherited }) : t('gateway.sessionEdit.inherit')}</option>
      {value && !options.some(row => row.id === value) && <option value={value} disabled>{value}</option>}
      {options.map(option => <option value={option.id} key={option.id}>{option.label ?? option.id}</option>)}
    </select>
  </Field>;
}

export type EditSession = (target: ObservedSession, patch: SessionPatch, label: string) => Promise<MutationReceipt | undefined>;
type EditWebSearch = (policy: SessionWebSearchPolicy, blocked: boolean, label: string) => void;
type InheritSandbox = (target: ObservedSession, revision: string, label: string) => void;

export function SessionDetailsPanel({ target, revision, busy, edit, editWebSearch, editSkill, editMcp, inheritSandbox, archive, readOnly }: {
  target: SessionTarget; revision: number; busy: boolean;
  edit?: EditSession;
  editWebSearch?: EditWebSearch;
  editSkill?: EditSkillPolicy;
  editMcp?: EditMcpPolicy;
  inheritSandbox?: InheritSandbox;
  archive?: (target: ObservedSession, archived: boolean) => void;
  readOnly?: boolean;
}) {
  const { t } = useI18n();
  const { key, agentId, sessionId } = target;
  const [retry, setRetry] = useState(0);
  const scope = JSON.stringify([key, agentId, sessionId, revision, retry]);
  const [state, setState] = useState<{ scope: string; detail?: SessionDetail; error?: number }>();

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const detail = await readSessionDetail({ key, agentId, sessionId }, controller.signal);
        if (!controller.signal.aborted) setState({ scope, detail });
      } catch (error) {
        if (!controller.signal.aborted) setState({ scope, error: error instanceof ApiError ? error.status ?? 503 : 503 });
      }
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [scope, key, agentId, sessionId]);

  const current = state?.scope === scope ? state : undefined;
  return <section aria-label={t('gateway.sessionEdit.details')} className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--card)] p-3">
    {!current ? <p role="status">{t('gateway.sessions.loading')}</p>
      : current.detail ? <SessionDetailForm key={scope} value={current.detail} busy={busy}
        edit={edit} editWebSearch={editWebSearch} editSkill={editSkill} editMcp={editMcp} inheritSandbox={inheritSandbox}
        archive={archive} readOnly={readOnly} />
      : <div className="space-y-2">
        <p role="alert">{t(current.error === 404 ? 'gateway.sessions.previewDenied'
          : current.error === 409 ? 'gateway.sessionEdit.conflict' : 'gateway.sessions.previewFailed')}</p>
        <Button variant="outline" size="sm" onClick={() => setRetry(n => n + 1)}>{t('gateway.common.refresh')}</Button>
      </div>}
  </section>;
}

function SessionDetailForm({ value, busy, edit, editWebSearch, editSkill, editMcp, inheritSandbox, archive, readOnly }: {
  value: SessionDetail; busy: boolean; edit?: EditSession; archive?: (target: ObservedSession, archived: boolean) => void;
  editWebSearch?: EditWebSearch;
  editSkill?: EditSkillPolicy;
  editMcp?: EditMcpPolicy;
  inheritSandbox?: InheritSandbox;
  readOnly?: boolean;
}) {
  const { t, locale } = useI18n();
  const { sandboxReset } = value;
  const role = useAuthStore(state => state.user?.role);
  const privilegedSettings = role === 'owner' || role === 'admin';
  const [draft, setDraft] = useState<SessionPatch>({});
  const [models, setModels] = useState<SessionModel[]>();
  const [modelsRequested, requestModels] = useState(0);
  const [modelsFailed, setModelsFailed] = useState(false);
  const target = observedSession(value);
  const editable = !readOnly && !!edit && !!target && value.sharingRole !== 'viewer';
  const disabled = !editable || busy;
  const { key, agentId, sessionId } = value;
  useEffect(() => {
    if (!editable || !sessionId || modelsRequested === 0) return;
    const controller = new AbortController();
    readSessionModels({ key, agentId, sessionId }, controller.signal).then(catalog => {
      if (!controller.signal.aborted) setModels(catalog.models);
    }, () => {
      if (!controller.signal.aborted) setModelsFailed(true);
    });
    return () => controller.abort();
  }, [editable, key, agentId, sessionId, modelsRequested]);

  const number = (n: number | undefined) => n === undefined ? undefined : new Intl.NumberFormat(locale).format(n);
  const date = (n: number | null | undefined) => n == null ? undefined : new Date(n).toLocaleString(locale);
  const model = value.model && value.modelProvider ? `${value.modelProvider}/${value.model}` : value.model;
  const activeModel = value.activeModel && value.activeModelProvider ? `${value.activeModelProvider}/${value.activeModel}` : value.activeModel;
  const activeRuntime = value.agentRuntime?.label ?? value.agentRuntime?.id;
  const values: [string, string | undefined][] = [
    ['key', value.key], ['kind', value.kind], ['updated', date(value.updatedAt)],
    ['tokens', number(value.totalTokens) ?? '—'], ['model', value.model ?? model], ['provider', value.modelProvider],
    ['runtime', activeRuntime], ['duration', value.runtimeMs === undefined ? undefined : `${number(value.runtimeMs / 1000)} s`],
    ['id', value.sessionId], ['activeRuns', value.activeRunIds?.join(', ') || undefined],
    ['archiveReason', value.archiveReason && t(`gateway.sessionEdit.archive.${value.archiveReason}`)],
    ['archivedAt', date(value.archivedAt)], ['agent', value.agentId], ['created', date(value.createdAt)], ['activeModel', activeModel],
    ['inputTokens', number(value.inputTokens)], ['outputTokens', number(value.outputTokens)],
    ['contextTokens', number(value.contextTokens)], ['estimate', value.estimatedCostUsd === undefined ? undefined
      : new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 5 }).format(value.estimatedCostUsd)],
    ['snooze', date(value.snoozedUntil)],
    ['fastEffective', value.effectiveFastMode === undefined ? undefined : String(value.effectiveFastMode)],
    ['permission', value.permissionMode], ['sandbox', value.sandboxMode],
  ];
  const change = <K extends keyof SessionPatch>(field: K, next: SessionPatch[K]) =>
    setDraft(previous => ({ ...previous, [field]: next }));
  const hasDraft = Object.keys(draft).length > 0;
  const immediateDisabled = disabled || hasDraft;
  const label = value.label ?? value.displayName ?? value.key;
  function applyOverride(patch: SessionPatch) {
    if (!immediateDisabled && edit && target) void edit(target, patch, label);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!edit || !target || disabled || !hasDraft) return;
    const patch = { ...draft };
    if (patch.category !== undefined) {
      patch.category = normalizeSessionLabel(patch.category ?? '');
      patch.expectedCategory = value.category ?? null;
    }
    void edit(target, patch, label).then(receipt => {
      if (receipt?.status === 'confirmed') setDraft({});
    });
  }

  const fast = (mode: typeof value.fastMode) => mode === true ? 'on' : mode === false ? 'off' : mode;
  const catalogModel = models?.find(entry => `${entry.provider}/${entry.id}` === (draft.model ?? model));
  const runtimeChoices = catalogModel?.runtimeChoices?.filter(row => row.available === true && row.manualSelectionAllowed !== false) ?? [];
  const availableRuntimes = [...new Set([catalogModel?.agentRuntime?.id, ...runtimeChoices.map(row => row.agentRuntime.id)]
    .filter((id): id is string => Boolean(id)))];
  const capabilities = runtimeChoices.find(row => row.agentRuntime.id === (draft.agentRuntime ?? value.agentRuntime?.id)) ?? catalogModel;
  const windows = capabilities?.contextWindows ?? value.contextWindows ?? [];
  const canEditPermission = value.permissionModePending !== true &&
    (value.permissionMode === undefined || ['read-only', 'guarded', 'workspace'].includes(value.permissionMode));
  return <>
    <header className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t('gateway.sessionEdit.details')}</p>
        <p className="truncate font-semibold">{value.displayName ?? value.derivedTitle ?? value.label ?? value.key}</p>
      </div>
      <span className="shrink-0 rounded-md border border-[var(--border)] px-2 py-1 text-xs text-muted-foreground">
        {value.archived ? t('gateway.sessions.archivedRow') : t(`gateway.sessionEdit.run.${sessionRunLabel(value)}`)} · {value.kind ?? '—'}
      </span>
    </header>
    {!readOnly && <form className="space-y-3 border-t border-[var(--border)] pt-3" onSubmit={submit}>
      <h3 className="text-sm font-semibold">{t('gateway.sessionEdit.overrides')}</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label={t('gateway.sessionEdit.label')}>
          <Input disabled={immediateDisabled} defaultValue={value.label ?? ''} maxLength={512}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.currentTarget.blur();
            }}
            onBlur={event => {
              const next = normalizeSessionLabel(event.currentTarget.value);
              event.currentTarget.value = next ?? '';
              if (next !== normalizeSessionLabel(value.label ?? '')) applyOverride({ label: next });
            }} />
        </Field>
        <Choice label={t('gateway.sessionEdit.thinking')} value={value.thinkingLevel}
          options={value.thinkingLevels ?? []} disabled={immediateDisabled || !value.thinkingLevels?.length} inherited={value.thinkingDefault}
          onChange={v => applyOverride({ thinkingLevel: v || null })} />
        <Choice label={t('gateway.sessionEdit.fast')} value={fast(value.fastMode)}
          options={levels(['auto', 'on', 'off'])} disabled={immediateDisabled} inherited={fast(value.effectiveFastMode)}
          onChange={v => applyOverride({ fastMode: nativeFastMode(v) })} />
        <Choice label={t('gateway.sessionEdit.verbose')} value={value.verboseLevel}
          options={levels(['off', 'on', 'full'])} disabled={immediateDisabled || !privilegedSettings}
          onChange={v => applyOverride({ verboseLevel: (v || null) as SessionPatch['verboseLevel'] })} />
        <Choice label={t('gateway.sessionEdit.reasoning')} value={value.reasoningLevel}
          options={levels(['off', 'on', 'stream'])} disabled={immediateDisabled || !privilegedSettings} inherited={value.reasoningDefault}
          onChange={v => applyOverride({ reasoningLevel: (v || null) as SessionPatch['reasoningLevel'] })} />
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">{t('gateway.models.advanced')}</summary>
        <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={t('gateway.sessionEdit.category')}>
          <Input disabled={disabled} value={draft.category === undefined ? value.category ?? '' : draft.category ?? ''}
            maxLength={512} onChange={e => change('category', e.currentTarget.value)} onBlur={e => {
              if (draft.category !== undefined) change('category', normalizeSessionLabel(e.currentTarget.value));
            }} />
        </Field>
        <Choice label={t('gateway.sessionEdit.icon')} value={draft.icon !== undefined ? draft.icon ?? '' : value.icon}
          options={levels(icons)} disabled={disabled} onChange={v => change('icon', v || null)} />
        <Choice label={t('gateway.sessionEdit.color')} value={draft.color !== undefined ? draft.color ?? '' : value.color}
          options={levels(colors)} disabled={disabled} onChange={v => change('color', v || null)} />
        <Choice label={t('gateway.sessionEdit.permission')} value={draft.permissionMode !== undefined
          ? draft.permissionMode ?? '' : value.permissionMode}
          options={levels(['read-only', 'guarded', 'workspace'])} disabled={disabled || !canEditPermission}
          onChange={v => setDraft(previous => ({ ...previous,
            permissionMode: (v || null) as SessionPatch['permissionMode'],
            expectedPermissionMode: (value.permissionMode ?? null) as SessionPatch['expectedPermissionMode'],
          }))} />
        {windows.length > 0 ? <Choice label={t('gateway.sessionEdit.contextWindow')}
          value={draft.contextWindow !== undefined ? draft.contextWindow ?? '' : value.contextWindow}
          options={windows} disabled={disabled || !privilegedSettings} inherited={capabilities?.contextWindowDefault ?? value.contextWindowDefault}
          onChange={v => change('contextWindow', v || null)} /> : null}
        {models ? <>
          <Choice label={t('gateway.sessionEdit.model')} value={draft.model !== undefined ? draft.model ?? '' : value.modelOverrideSource ? model : ''}
            options={models.map(row => ({ id: `${row.provider}/${row.id}`, label: `${row.provider} · ${row.name}` }))}
            disabled={disabled || value.runtimeSelectionLocked === true} inherited={value.modelOverrideSource ? undefined : model}
            onChange={v => change('model', v || null)} />
          {availableRuntimes.length > 1 || value.agentRuntime?.source === 'session' ? <Choice label={t('gateway.sessionEdit.runtime')}
            value={draft.agentRuntime !== undefined ? draft.agentRuntime ?? '' : value.agentRuntime?.source === 'session' ? value.agentRuntime.id : ''}
            options={levels(availableRuntimes)} disabled={disabled || value.runtimeSelectionLocked === true}
            onChange={v => change('agentRuntime', v || null)} /> : null}
        </> : <div className="flex flex-col gap-2">
          <Button type="button" variant="outline" size="sm" disabled={disabled || value.runtimeSelectionLocked === true || (modelsRequested > 0 && !modelsFailed)}
            onClick={() => { setModelsFailed(false); requestModels(n => n + 1); }}>{t('gateway.sessionEdit.loadModels')}</Button>
          {modelsRequested > 0 && <span role={modelsFailed ? 'alert' : 'status'} className="text-xs">
            {t(modelsFailed ? 'gateway.sessionEdit.modelsFailed' : 'gateway.sessions.loading')}
          </span>}
        </div>}
        <Field label={t('gateway.sessionEdit.snooze')}>
          <Input type="datetime-local" disabled={disabled} onChange={event => {
            const input = event.currentTarget.value;
            const timestamp = input ? new Date(input).getTime() : null;
            if (timestamp === null || Number.isFinite(timestamp)) change('snoozedUntil', timestamp);
          }} />
        </Field>
      </div>
        {target && editWebSearch && (value.sharingRole === 'owner' || value.sharingRole === 'admin') &&
          <SessionWebSearchField target={target} disabled={immediateDisabled}
            onChange={(policy, blocked) => editWebSearch(policy, blocked, label)} />}
        {target && editSkill && (value.sharingRole === 'owner' || value.sharingRole === 'admin') &&
          <SessionSkillsField target={target} disabled={immediateDisabled}
            onChange={(ref, skill, blocked) => editSkill(ref, skill, blocked, label)} />}
        {target && editMcp && (value.sharingRole === 'owner' || value.sharingRole === 'admin') &&
          <SessionMcpField target={target} disabled={immediateDisabled}
            onChange={(ref, change) => editMcp(ref, change, label)} />}
        <section className="mt-3 flex flex-wrap items-center gap-2" aria-label={t('gateway.sessionEdit.sandbox')}>
          <span>{t('gateway.sessionEdit.sandbox')}</span>
          <span className="text-xs text-muted-foreground">{t(value.sandboxMode === 'off'
            ? 'gateway.sessionEdit.sandboxOff' : 'gateway.sessionEdit.sandboxInherited')}</span>
          {sandboxReset?.revokesConsent &&
            <span className="text-xs text-muted-foreground">{t('gateway.sessionEdit.sandboxConsent')}</span>}
          {target && sandboxReset?.canRestore && inheritSandbox &&
            <Button type="button" size="sm" variant="outline" disabled={immediateDisabled || value.hasActiveRun}
              onClick={() => inheritSandbox(target, sandboxReset.revision, label)}>
              {t('gateway.sessionEdit.sandboxRestore')}
            </Button>}
        </section>
      </details>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={disabled || !hasDraft}>{t('gateway.sessionEdit.save')}</Button>
        <Button type="button" variant="ghost" size="sm" disabled={disabled}
          onClick={() => target && void edit?.(target, { pinned: !value.pinned }, value.label ?? value.key)}>
          {t(value.pinned ? 'gateway.sessionEdit.unpin' : 'gateway.sessionEdit.pin')}
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={disabled}
          onClick={() => target && void edit?.(target, { unread: !value.unread }, value.label ?? value.key)}>
          {t(value.unread ? 'gateway.sessionEdit.markRead' : 'gateway.sessionEdit.markUnread')}
        </Button>
        {value.snoozedUntil !== undefined && <Button type="button" variant="ghost" size="sm" disabled={disabled}
          onClick={() => target && void edit?.(target, { snoozedUntil: null }, value.label ?? value.key)}>
          {t('gateway.sessionEdit.unsnooze')}
        </Button>}
        {target && !value.isMain && value.kind !== 'global' && value.kind !== 'unknown' && <Button type="button" variant="outline" size="sm"
          disabled={disabled} onClick={() => archive?.(target, !value.archived)}>
          {t(value.archived ? 'gateway.sessionEdit.restore' : 'gateway.sessionEdit.archive')}
        </Button>}
      </div>
      {!privilegedSettings && <p className="text-xs text-muted-foreground">{t('gateway.sessionEdit.adminLevels')}</p>}
      {value.toolOverrides && <dl className="grid grid-cols-2 gap-2 text-xs">
        {Object.entries(value.toolOverrides).map(([name, override]) => <div className="min-w-0" key={name}>
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="break-words">{typeof override === 'boolean' ? String(override)
            : Object.entries(override).map(([id, choice]) => `${id}: ${Array.isArray(choice) ? choice.join(', ') : choice}`).join(' · ')}</dd>
        </div>)}
      </dl>}
    </form>}
    <dl className="c01-session-metadata">
      {values.filter(([, content]) => content !== undefined).map(([name, content]) => <div className="min-w-0" key={name}>
        <dt>{t(`gateway.sessionEdit.${name}`)}</dt>
        <dd title={content}>{content}</dd>
      </div>)}
    </dl>
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {value.archived && <span>{t('gateway.sessions.archivedRow')}</span>}
      {value.pinned && <span>{t('gateway.sessionEdit.pinned')}</span>}
      {value.totalTokensFresh === false && value.totalTokens !== undefined && <span>{t('gateway.sessionEdit.staleTokens')}</span>}
    </div>
  </>;
}
