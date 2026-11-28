/** Copyright (c) 2026 Micelclaw (Víctor García Valdunciel). All rights reserved. */
import { ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PackageIcon } from './PackageIcon';
import type { CatalogEntry } from '@/types/catalog';
import { useI18n } from '@/i18n';
import { AppActionProgress, AppBadges, CatalogComponents, CatalogNativeStatus, AppCatalogAction, AppLevelBadge, InstallationSize, type AppPrimaryAction, type CatalogView } from './AppCatalogPresentation';
import { CatalogCard } from './CatalogCard';

interface AppCardProps {
  app: CatalogEntry;
  origin?: string;
  list?: boolean;
  agents?: Array<{id:string;display_name:string;avatar:string|null;color?:string|null}>;
  selected?: boolean;
  onClick: () => void;
  onRefresh?: () => void;
  catalogView?: CatalogView;
  primaryAction?: AppPrimaryAction;
}

export function AppCard({ app, agents=[], origin, list, selected, onClick, catalogView = app.local_state.status === 'active' ? 'installed' : 'available', primaryAction }: AppCardProps) {
  const { t } = useI18n();
  const manifest = app.presentation;
  const name = manifest?.name || app.app_name;
  const registryState = primaryAction?.registryState ?? 'public';
  const dotColor = catalogView === 'registry'
    ? registryState === 'installed' ? 'var(--success, #22c55e)' : registryState === 'downloaded' ? 'var(--amber)' : 'var(--text-muted)'
    : app.local_state.status === 'error' || app.compatibility.state === 'incompatible' ? 'var(--error)'
    : app.compatibility.state === 'requirements_missing' ? 'var(--amber)'
    : catalogView === 'installed' ? 'var(--success, #22c55e)' : 'var(--text-muted)';

  return <CatalogCard list={list} name={name} appName={app.app_name} version={app.version} view={catalogView} selected={selected} onOpen={onClick}
      status={app.family === 'native-skill' ? <CatalogNativeStatus app={app} /> : <span className="h-2 w-2 shrink-0 rounded-full" style={{background:dotColor}} aria-hidden="true" data-registry-state={catalogView==='registry'?registryState:undefined}/>}
      icon={<PackageIcon manifest={manifest} size={23}/>} level={<AppLevelBadge level={app.app_level}/>}
      badges={<AppBadges app={app} origin={origin}/>} description={manifest?.description||t('micelhub.noDescription')} components={<CatalogComponents app={app}/>}
      metadata={<>
        {app.version && <span className="shrink-0">v{app.version}</span>}
        {manifest?.author && <><span aria-hidden="true">·</span><span className="min-w-0 truncate">{manifest.author}</span></>}
        {catalogView === 'installed' && <span className="ml-auto"><InstallationSize app={app} /></span>}
      </>}
      audit={list && t('micelhub.common.noBoundAudit')} footer={<>
      {catalogView==='available'&&primaryAction?.acquisition==='imported'&&<span className="mr-auto text-xs text-[var(--text-muted)]">{t('micelhub.imported')}</span>}
      {list && <span className="text-[11px] text-[var(--text-muted)]">{app.local_state.status==='active'?t('micelhub.appInstalled'):app.local_state.status==='available'?t('micelhub.available'):primaryAction?.statusText}</span>}
      {catalogView!=='registry'&&agents.length>0&&<span className="inline-flex items-center gap-0.5" data-assigned-agents="">
        {agents.slice(0,3).map(agent=><span key={agent.id} title={agent.display_name} aria-label={agent.display_name} tabIndex={0}
          className="inline-flex h-6 w-6 items-center justify-center rounded-full border text-xs" style={{borderColor:agent.color??'var(--border)',color:agent.color??'var(--text)'}}>
          {agent.avatar??agent.display_name.slice(0,1)}</span>)}
        {agents.length>3&&<span tabIndex={0} title={agents.slice(3).map(agent=>agent.display_name).join(', ')}>+{agents.length-3}</span>}
      </span>}
      <Button type="button" variant="ghost" size="sm" onClick={onClick}>{t('micelhub.common.viewDetail')}<ArrowUpRight size={13}/></Button>
      <AppActionProgress action={primaryAction} />
      <AppCatalogAction view={catalogView} action={primaryAction} />
      </>}/>;
}
