import { Check, Download, Loader2, Power } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import type { CatalogEntry } from '@/types/catalog';
import { catalogOfficial } from './catalog';
import { NativeSkillStateStatus } from './NativeSkillStateStatus';

export type CatalogView = 'registry' | 'available' | 'installed';

import {catalogAcquireActionStyle} from './CatalogCard';

/** The page owns mutations; every surface renders the same contextual action. */
export interface AppPrimaryAction {
  onClick(): void | Promise<void>;
  busy?: boolean;
  disabled?: boolean;
  label?: string;
  statusText?: string;
  acquisition?:'imported'|'downloaded';
  progress?: number | null;
  title?: string;
  error?: string;
  secondary?: Array<{label:string;onClick:()=>void;disabled?:boolean}>;
  registryState?: 'public' | 'downloaded' | 'installed';
}

export const LEVEL_COLORS: Record<number, string> = {
  1: 'var(--text-dim)', 2: '#3b82f6', 3: '#a855f7',
};
const ORIGIN_COLORS: Record<string, string> = {
  Micelclaw: '#06b6d4', OpenClaw: '#be4562', Tuya: '#f59e0b', Community: '#94a3b8',
};
const PLAN_COLORS: Record<string, string> = {
  free: '#22c55e', pro: 'var(--amber)', plus: '#3b82f6',
};

export function AppLevelBadge({ level }: { level?: number }) {
  const color = level === undefined ? undefined : LEVEL_COLORS[level];
  return color ? <Badge variant="outline" className="shrink-0 px-1.5 py-0 text-[10px]" style={{ color, borderColor:'transparent', borderRadius:'var(--radius-sm)', background:`color-mix(in srgb, ${color} 12%, transparent)` }}>L{level}</Badge> : null;
}

export function AppTag({ children, color }: { children: React.ReactNode; color: string }) {
  return <span className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] leading-[1.3]" style={{ color, background:`color-mix(in srgb, ${color} 10%, transparent)` }}>{children}</span>;
}

export function AppBadges({ app, origin, showLevel = false, showOrigin = true, showPlan = true, showDistinctions = true }: {
  app: CatalogEntry;
  origin?: string;
  showLevel?: boolean;
  showOrigin?: boolean;
  showPlan?: boolean;
  showDistinctions?: boolean;
}) {
  const { t } = useI18n();
  const plan = app.presentation.tier_required;
  const official = catalogOfficial(app);
  return <div className="flex min-w-0 flex-wrap items-center gap-1">
    {showDistinctions && app.local_state.included && <AppTag color="var(--text-dim)">{t('micelhub.included')}</AppTag>}
    {showDistinctions && app.local_state.assignable === false && <AppTag color="var(--amber)">{t('micelhub.assignmentBlocked')}</AppTag>}
    {showLevel && <AppLevelBadge level={app.app_level} />}
    {showOrigin && origin && <AppTag color={ORIGIN_COLORS[origin] ?? 'var(--text-dim)'}>{origin === 'Community' ? t('micelhub.community') : origin}</AppTag>}
    {showPlan && plan && PLAN_COLORS[plan] && <AppTag color={PLAN_COLORS[plan]}>{plan.charAt(0).toUpperCase() + plan.slice(1)}</AppTag>}
    {showDistinctions && official && <OfficialBadge evidence={official} />}
    {showDistinctions && app.featured && <span title={`${t('micelhub.featured')}: ${app.featured.source}`}><AppTag color="var(--amber)">{t('micelhub.featured')}</AppTag></span>}
    {showDistinctions && app.local_state.status === 'error' && <Badge variant="destructive" className="px-1.5 py-0 text-[10px]">{t('micelhub.error')}</Badge>}
  </div>;
}

export function formatAppSize(bytes: number): string {
  const format = (value: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value);
  if (bytes < 1024) return `${format(bytes)} B`;
  if (bytes < 1024 * 1024) return `${format(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${format(bytes / (1024 * 1024))} MB`;
  return `${format(bytes / (1024 * 1024 * 1024))} GB`;
}

export function InstallationSize({ app }: { app: CatalogEntry }) {
  const { t } = useI18n();
  const bytes = app.installation_size_bytes;
  const known = typeof bytes === 'number' && Number.isFinite(bytes) && bytes >= 0;
  const text = known ? formatAppSize(bytes) : '—';
  return <span
    className="shrink-0 tabular-nums"
    data-installation-size={known ? bytes : 'unknown'}
    title={t(known ? 'micelhub.installationSizeHint' : 'micelhub.sizeUnknown')}
    aria-label={`${t('micelhub.size')}: ${known ? text : t('micelhub.sizeUnknown')}`}
  >{text}</span>;
}

export function AppActionProgress({ action }: { action?: AppPrimaryAction }) {
  const { t } = useI18n();
  if (!action) return null;
  const progress = typeof action.progress === 'number' && Number.isFinite(action.progress)
    ? Math.min(100, Math.max(0, action.progress)) : undefined;
  return <>
    {action.busy && <div className="w-full space-y-1.5" role="status">
      {action.statusText && <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-dim)]"><span>{action.statusText}</span>{progress !== undefined && <span className="tabular-nums">{Math.round(progress)}%</span>}</div>}
      <div role="progressbar" aria-label={action.statusText || action.label || t('micelhub.workingOn')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="h-1 overflow-hidden rounded-full bg-[var(--surface-hover)]">
        <div className={`h-full rounded-full bg-[var(--amber)] transition-[width] ${progress === undefined ? 'w-2/5 animate-pulse' : ''}`} style={progress === undefined ? undefined : { width: `${progress}%` }} />
      </div>
    </div>}
    {!action.busy && action.statusText && <span className="text-xs text-[var(--text-dim)]">{action.statusText}</span>}
    {action.error && <p role="alert" className="text-xs text-[var(--error)]">{action.error}</p>}
  </>;
}

export function AppCatalogAction({ view, action }: { view: CatalogView; action?: AppPrimaryAction }) {
  const { t } = useI18n();
  if (!action) return null;
  if(view==='registry'&&action.registryState==='installed')return null;
  const label = action.label ?? t(view === 'registry' ? 'micelhub.download' : view === 'available' ? 'micelhub.install' : 'micelhub.uninstall');
  const Icon = view === 'registry' ? Download : Power;
  return <>{action.secondary?.map(item=><Button key={item.label} size="sm" variant="ghost" disabled={action.busy||item.disabled} onClick={event=>{event.stopPropagation();item.onClick();}}>{item.label}</Button>)}<Button size="sm" variant="outline" disabled={action.busy || action.disabled} title={action.title} aria-busy={action.busy || undefined}
    className={view === 'installed' ? 'text-[var(--warning)]' : ''}
    style={view==='registry'?catalogAcquireActionStyle:undefined}
    onClick={(event) => { event.stopPropagation(); void action.onClick(); }}>
    {action.busy ? <Loader2 size={13} className="animate-spin" /> : <Icon size={13} />}{label}
  </Button></>;
}

/** Official is independent of catalogue tags and security findings. */
export function OfficialBadge({ evidence }: { evidence: NonNullable<CatalogEntry['official']> }) {
  const { t } = useI18n();
  return <span className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-blue-500/10 px-1.5 py-0.5 text-[11px] leading-[1.3] text-blue-500" title={`${t('micelhub.officialPublisher')}: ${evidence.publisher}`}>
    <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-blue-500" aria-hidden="true"><Check size={10} color="white" strokeWidth={3}/></span>
    {t('micelhub.official')}
  </span>;
}

export function CatalogComponents({ app, detail = false }: { app: CatalogEntry; detail?: boolean }) {
  const { t } = useI18n();
  const groups = Object.entries(app.components);
  const unknown = groups.some(([, group]) => group.state !== 'known');
  return <div className={detail ? 'space-y-3 text-xs' : 'flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--text-dim)]'} data-catalog-components="">
    {groups.filter(([, group]) => group.items.length > 0).map(([kind, group]) => <div key={kind}>
      <span className={detail ? 'font-semibold' : ''}>{t(`micelhub.components.${kind}`)}: {group.items.length}{group.state === 'partial' ? '+' : ''}</span>
      {detail && <ul className="mt-1 space-y-1 pl-3">{group.items.map(item => <li key={item.id} className="break-words">{item.id}{item.description && <span className="text-[var(--text-dim)]"> — {item.description}</span>}</li>)}</ul>}
    </div>)}
    {detail && unknown && <p className="text-[var(--text-dim)]">{t('micelhub.componentsIncomplete')}</p>}
  </div>;
}

export function CatalogNativeStatus({ app }: { app: CatalogEntry }) {
  return app.resource.kind === 'native-skill' ? <NativeSkillStateStatus skill={app.resource.skill} /> : null;
}
