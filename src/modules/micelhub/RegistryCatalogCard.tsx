/** Continuidad presentation shared by Micelclaw and external registry entries (MH-D08).
 * Discovery/selection semantics come from the pinned OpenClaw source port;
 * the approved Micelhub mockup supplies only this visual adaptation.
 */
import {type ReactNode} from 'react';
import {ArrowUpRight,BookOpen,Layers,Package,PanelsTopLeft,Plug,Plus,Shield,ShieldCheck,Wrench} from 'lucide-react';
import {PackageIcon} from './PackageIcon';
import {Button} from '@/components/ui/button';
import {useI18n} from '@/i18n';
import {AppActionProgress,AppCatalogAction,AppLevelBadge,AppTag,OfficialBadge,type AppPrimaryAction} from './AppCatalogPresentation';
import type {CommonCatalogEntry} from './common-catalog.types';
import {CatalogCard} from './CatalogCard';

const componentIcons={capabilities:Layers,skills:BookOpen,tools:Wrench,mcp_servers:Plug,ui_extensions:PanelsTopLeft};
const originColors:Record<string,string>={Micelclaw:'#06b6d4',OpenClaw:'#be4562',Community:'#94a3b8',Tuya:'#94a3b8'};
function Tag({color,children}:{color?:string;children:ReactNode}){
  return <AppTag color={color??'var(--text-dim)'}>{children}</AppTag>;
}
export function RegistryCatalogCard({entry,onOpen,action,list=false,nativeAction}:{entry:CommonCatalogEntry;onOpen:()=>void;action?:AppPrimaryAction;list?:boolean;nativeAction?:ReactNode}){
  const {t}=useI18n();
  const selected=entry.alternatives[0];
  const official=entry.official?.artifact_id&&entry.official.artifact_id===selected?.artifact_id?entry.official:undefined;
  const audit=entry.security.state==='available'&&!!entry.security.artifact_id&&
    (entry.security.artifact_id===selected?.artifact_id||entry.family==='native-skill'&&entry.security.artifact_id===`clawhub-content-sha256:${(entry.native?.release as {security?:{sha256hash?:string}}|undefined)?.security?.sha256hash}`);
  const groups=Object.entries(entry.components).filter(([,group])=>group.items.length>0);
  const color=entry.app_level===3?'#a855f7':entry.app_level===2?'#3b82f6':entry.app_level===1?'var(--text-dim)':'#3b82f6';
  const type=entry.app_level?`L${entry.app_level}`:t(entry.family_state==='unknown'?'micelhub.common.unknownFamily':entry.family==='native-bundle'?'micelhub.common.bundle':'micelhub.common.plugin');
  const state=action?.registryState==='installed'?t('micelhub.appInstalled'):action?.registryState==='downloaded'?t('micelhub.common.downloaded'):t('micelhub.common.inCatalogue');
  const featured=(entry.discovery_selections??(entry.discovery?[entry.discovery]:[])).some(selection=>selection.kind==='featured');
  return <CatalogCard name={entry.title} appName={entry.name} version={entry.version} entryId={entry.entry_id} view="registry" onOpen={onOpen} list={list} className="mh-registry-card"
    status={<span className="h-2 w-2 shrink-0 rounded-full" style={{background:action?.registryState==='installed'?'var(--success,#22c55e)':action?.registryState==='downloaded'?'var(--amber)':'var(--text-muted)'}} data-registry-state={action?.registryState??'public'} aria-hidden="true"/>}
    icon={<PackageIcon key={`${entry.entry_id}:${entry.icon_url}`} entry={entry}/>}
    level={entry.app_level?<AppLevelBadge level={entry.app_level}/>:<span title={type} className="max-w-[45%] shrink-0 truncate rounded px-1.5 py-0.5 text-[10px]" style={{color,background:`color-mix(in srgb, ${color} 12%, transparent)`}}>{type}</span>}
    badges={<span className="flex min-w-0 flex-wrap items-center gap-1">
      {entry.origin&&<Tag color={originColors[entry.origin]}>{entry.origin==='Community'||entry.origin==='Tuya'?t('micelhub.community'):entry.origin}</Tag>}
      {official&&<OfficialBadge evidence={{...official,evidence_url:official.evidence}}/>}
      {entry.tier_required&&<Tag color={{free:'#22c55e',pro:'var(--amber)',plus:'#3b82f6'}[entry.tier_required]}>{entry.tier_required.charAt(0).toUpperCase()+entry.tier_required.slice(1)}</Tag>}
      {featured&&<Tag color="var(--amber)">{t('micelhub.featured')}</Tag>}
    </span>}
    description={entry.description||t('micelhub.noDescription')}
    components={<span className="mh-registry-components flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--text-dim)]" data-catalog-components="" title={entry.categories.join(' · ')}>
      {groups.map(([kind,group])=>{const Icon=componentIcons[kind as keyof typeof componentIcons];return <span key={kind} className="inline-flex items-center gap-1"><Icon size={13}/>{t(kind==='ui_extensions'?'micelhub.common.extensions':`micelhub.components.${kind}`)} {group.items.length}{group.state==='partial'?'+':''}</span>;})}
      {!groups.length&&Object.values(entry.components).some(group=>group.state==='unknown')&&<span className="inline-flex items-center gap-1"><Package size={13}/>{t('micelhub.common.unspecifiedContent')}</span>}
    </span>}
    metadata={<span className="flex w-full min-w-0 flex-col gap-1">
      <span className="flex min-w-0 items-center gap-1.5">{entry.version&&<span className="shrink-0">v{entry.version}</span>}{entry.version&&entry.publisher&&<span aria-hidden="true">·</span>}{entry.publisher&&<span className="min-w-0 truncate" title={entry.publisher.id}>{entry.publisher.name??entry.publisher.id}</span>}</span>

    </span>}
    audit={<span className="mh-registry-audit inline-flex items-center gap-1 border-t border-[var(--border)] pt-2 text-[var(--text-muted)]" data-artifact-audit={audit?'bound':'unknown'}>{audit?<ShieldCheck size={13}/>:<Shield size={13}/>}<span>{audit&&entry.security.verdict?`${entry.security.verdict} · ${entry.security.provider??''}`:t('micelhub.common.noBoundAudit')}{audit&&entry.security.has_warnings?` · ${t('micelhub.common.auditWarnings')}`:''}</span></span>}
    footer={<><span className="mr-auto text-[11px] text-[var(--text-muted)]">{state}</span><span className="flex flex-wrap items-center justify-end gap-1">
      <Button type="button" variant="ghost" size="sm" onClick={onOpen}>{t('micelhub.common.viewDetail')}<ArrowUpRight size={13}/></Button>
      {action?<AppCatalogAction view="registry" action={action}/>:nativeAction??<span role="group" tabIndex={0} aria-label={t('micelhub.common.nativeUnavailable')} title={t('micelhub.common.nativeUnavailable')}><Button size="sm" variant="outline" disabled><Plus size={13}/>{t('micelhub.install')}</Button></span>}
    </span>{action&&(action.busy||action.error||action.statusText&&!['installed','downloaded'].includes(action.registryState??''))&&<span className="basis-full"><AppActionProgress action={action}/></span>}</>}/>;
}
