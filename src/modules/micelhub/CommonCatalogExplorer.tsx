/**
 * Pure helpers from OpenClaw 2026.11.7, e31bbf056de321127988ec5c1a36ff1b59297de0,
 * ui/src/pages/plugins/catalog-results.tsx:CatalogCard/renderError/LoadMore and
 * catalog-detail.tsx:CatalogDetailContent/renderPluginReadme; plugins-detail-reads.ts.
 * React presentation uses Continuidad and Micelclaw tokens; .claw actions/views remain native to Micelclaw.
 * The MIT notice covers the adapted upstream portions.
 *
 * MIT License
 * Copyright (c) 2026 OpenClaw Foundation
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { ArrowLeft, Loader2, ChevronDown } from 'lucide-react';
import MarkdownRenderer from '@/components/markdown/MarkdownRenderer';
import { Button } from '@/components/ui/button';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { PackageIcon } from './PackageIcon';
import { useI18n } from '@/i18n';
import { commonCatalogController as controller } from './common-catalog.store';
import type { CommonCatalogDetailState, CommonCatalogState } from './common-catalog.controller';
import type { CommonCatalogEntry, CommonCatalogSource } from './common-catalog.types';
import type { PublicRegistryPackage } from '@/services/public-registry.service';
import { registryApp } from './catalog';
import { CatalogFilterBar, type CatalogHeaderFilters } from './CatalogHeaderControls';
import {catalogGridColumns} from './CatalogCard';
import { RegistryCatalogCard } from './RegistryCatalogCard';
import { groupedCatalogSections, type CatalogSection } from './common-catalog.presentation';
import { PackageDetail } from './PackageDetail';
import { AppDetail } from './AppDetail';
import { AppTag, OfficialBadge, type AppPrimaryAction } from './AppCatalogPresentation';
import {CatalogNativeInstallAction,CatalogInstallReviewDialog,CatalogInstallHistory,CatalogLocalPluginStatus,catalogInstallIntent} from './CatalogInstall';
import {catalogInstallController} from './catalog-install.store';

const sources:CommonCatalogSource[]=['micelclaw','clawhub','openclaw'];
function provenOfficial(entry:CommonCatalogEntry,alternative=0){return entry.official&&entry.official.artifact_id===entry.alternatives[alternative]?.artifact_id?entry.official:undefined;}
function featured(entry:CommonCatalogEntry){return (entry.discovery_selections??(entry.discovery?[entry.discovery]:[])).some(value=>value.kind==='featured');}
function Chip({active,onClick,children}:{active:boolean;onClick:()=>void;children:React.ReactNode}){
  return <button type="button" aria-pressed={active} onClick={onClick} className="rounded border px-2 py-1 text-[11px] transition-colors"
    style={{borderColor:active?'var(--amber)':'var(--border)',color:active?'var(--text)':'var(--text-dim)',background:active?'var(--surface-hover)':'transparent'}}>{children}</button>;
}
function NativeDetail({detail,loading}:{detail:CommonCatalogDetailState;loading:boolean}){
  const {t}=useI18n(),entry=detail.data;
  const selected=entry?.alternatives[detail.alternative],readAlternative=entry?.alternatives[0];
  const bound=!!entry&&detail.alternative===0||!!entry&&!!selected?.artifact_id&&selected.artifact_id===readAlternative?.artifact_id&&selected.version===readAlternative?.version&&selected.package_ref===readAlternative?.package_ref;
  const proof=entry&&provenOfficial(entry,detail.alternative);
  const shown = entry ?? detail.summary;
  const md = (text: string) => <div className="prose prose-sm max-w-none break-words [&_pre]:overflow-x-auto"><MarkdownRenderer content={text} highlight={false}/></div>;
  const retry = <Button size="sm" variant="outline" onClick={()=>void controller.retryDetail()}>{t('micelhub.retry')}</Button>;
  const documentBody = (file?:{content?:string;state:string}) => file?.content ? md(file.content) :
    file?.state==='unavailable' ? <div role="alert">{t('micelhub.common.readError')} {retry}</div> : undefined;
  const docs = entry?.release?.documents;
  return <PackageDetail key={shown.entry_id} name={shown.name} title={detail.summary.title} version={detail.selection?.version} publisher={shown.publisher?.name ?? shown.publisher?.id}
    view="registry" onBack={()=>controller.closeDetail()} description={shown.description} category={shown.categories.join(' · ')}
    icon={<PackageIcon entry={shown} size={27}/>} level={shown.app_level ? 'L'+shown.app_level : t(shown.family==='native-bundle'?'micelhub.common.bundle':'micelhub.common.plugin')}
    badges={<>{shown.origin && <AppTag color={shown.origin==='OpenClaw'?'#be4562':'var(--text-dim)'}>{shown.origin==='Community'?t('micelhub.community'):shown.origin}</AppTag>}{proof&&<OfficialBadge evidence={{...proof,evidence_url:proof.evidence}}/>}</>}
    notices={<>      {loading&&<p role="status" className="flex items-center gap-2"><Loader2 size={14} className="animate-spin"/>{t('micelhub.registryLoading')}</p>}
      {detail.error&&<div role="alert" className="space-y-2"><p>{t(detail.selection?'micelhub.common.readError':'micelhub.common.noVersion')}</p>{detail.selection&&<Button size="sm" variant="outline" onClick={()=>void controller.retryDetail()}>{t('micelhub.retry')}</Button>}</div>}
</>}
    groups={bound ? entry?.components : undefined}
    content={<>{entry && !bound && <p role="status">{t('micelhub.common.alternativeScope')}</p>}
      {bound && entry?.family==='native-skill' && <section aria-label={t('micelhub.common.skillCard')}><details><summary>{t('micelhub.common.skillCard')}</summary>{entry.release?.card?.content ? md(entry.release.card.content) : <>{t(entry.release?.card?.error_code && entry.release.card.error_code!=='MICELHUB_CARD_NOT_FOUND'?'micelhub.common.readError':'micelhub.common.noSkillCard')} {retry}</>}</details></section>}
      {bound && !!entry?.release?.files?.length && <details><summary>{t('micelhub.common.files')} ({entry.release.files.length})</summary>{entry.release.files.map(file=><p key={file.path}>{file.path}</p>)}</details>}
      {bound && entry?.release?.changelog && <details><summary>{t('micelhub.common.changelog')}</summary>{entry.release.changelog}</details>}</>}
    readme={bound ? documentBody(docs?.['README.md']??docs?.['readme.md']) ?? (entry?.release?.readme ? md(entry.release.readme) : t('micelhub.common.noReadme')) : undefined}
    skill={bound ? documentBody(docs?.['SKILL.md']) : undefined}
    audit={bound && entry ? (entry.security.state==='available'?<><p>{entry.security.provider}</p>{entry.security.verdict&&<p>{t('micelhub.common.originalVerdict')}: <strong>{entry.security.verdict}</strong></p>}{entry.security.has_warnings&&<p role="status" className="text-[var(--amber)]">{t('micelhub.common.warnings')}</p>}{entry.security.report && <details><summary className="cursor-pointer">{t('micelhub.common.audit')}</summary><AuditReport report={entry.security.report}/></details>}</>:<p>{t(entry.security.state==='mismatch'?'micelhub.common.auditMismatch':'micelhub.common.noBoundAudit')}{entry.security.error_code && retry}</p>) : undefined}
    facts={<>      {!!detail.knownVersions.length&&<label className="flex items-center gap-2 text-xs">{t('micelhub.common.version')}<select aria-label={t('micelhub.common.version')} value={detail.selection?.version??''} onChange={event=>controller.selectVersion(event.target.value)} className="min-w-0 rounded border border-[var(--border)] bg-[var(--surface)] p-1 text-[var(--text)]">{detail.knownVersions.map(version=><option key={version} value={version}>{version}</option>)}</select></label>}
      {entry?.versions_partial&&<p className="text-[11px] text-[var(--text-dim)]">{t('micelhub.common.partialVersions')}</p>}
      {entry&&entry.alternatives.length>0&&<label className="block space-y-1 text-xs"><span>{t('micelhub.common.alternative')}</span><select className="w-full min-w-0 rounded border border-[var(--border)] bg-[var(--surface)] p-1.5 text-[var(--text)]" aria-label={t('micelhub.common.alternative')} value={detail.alternative} onChange={event=>controller.selectAlternative(Number(event.target.value))}>{entry.alternatives.map((alternative,index)=><option key={`${alternative.channel}:${index}`} value={index}>{alternative.channel} · {alternative.package_ref}{alternative.version?` @ ${alternative.version}`:''}</option>)}</select></label>}
      {entry?.catalog_order?.downloads!==undefined && <div>{t('micelhub.downloadCount')}<p>{entry.catalog_order.downloads.toLocaleString()}</p></div>}
      {bound && entry?.release?.published_at && <div>{t('micelhub.publishedDate')}<p>{new Date(entry.release.published_at).toLocaleDateString()}</p></div>}
      {bound && entry && <section><h3>{t('micelhub.common.compatibility')}</h3>{t('micelhub.common.'+entry.compatibility.state)}{entry.compatibility.reasons.map(reason=><p key={reason}>{reason}</p>)}</section>}
      {entry && detail.selection && <CatalogLocalPluginStatus intent={catalogInstallIntent(entry,detail.selection,detail.alternative)}/>}</>}
    actions={entry && detail.selection && <CatalogNativeInstallAction intent={catalogInstallIntent(entry,detail.selection,detail.alternative)} selection={detail.selection} alternative={selected} disabled={loading||!!detail.error||bound&&entry.compatibility.state==='incompatible'}/>}/>;

}
function AuditReport({report}:{report?:Record<string,unknown>}){
  if(!report)return null;
  const overview=typeof report.overview==='string'?report.overview:undefined;
  const trust=report.trust as {reasons?:unknown}|undefined;
  const security=report.security as {scanners?:Record<string,{summary?:unknown;status?:unknown;recommendation?:unknown}>}|undefined;
  return <div className="space-y-2 text-[var(--text-dim)]">{overview&&<p className="whitespace-pre-wrap break-words">{overview}</p>}
    {Array.isArray(trust?.reasons)&&trust.reasons.filter((reason):reason is string=>typeof reason==='string').map(reason=><p key={reason}>{reason}</p>)}
    {security?.scanners&&Object.entries(security.scanners).filter(([,scanner])=>scanner&&typeof scanner==='object').map(([name,scanner])=><div key={name}><strong>{name}</strong>{typeof scanner.status==='string'&&<> · {scanner.status}</>}{typeof scanner.recommendation==='string'&&<p>{scanner.recommendation}</p>}{typeof scanner.summary==='string'&&<p className="whitespace-pre-wrap break-words">{scanner.summary}</p>}</div>)}
  </div>;
}

/** A list projection is never accepted as the result of an exact descriptor read. */
function MicelclawDetail({detail,loading,getAction}:{detail:CommonCatalogDetailState;loading:boolean;getAction:(entry:PublicRegistryPackage)=>AppPrimaryAction}){
  const {t}=useI18n(),raw=detail.data?.native?.registry;
  const action=raw?getAction(raw):undefined;
  return <div className="flex h-full min-h-0 flex-col">
    {loading&&<p role="status" className="flex items-center gap-2 p-4 text-xs"><Loader2 size={14} className="animate-spin"/>{t('micelhub.registryLoading')}</p>}
    {detail.error&&<div role="alert" className="space-y-2 p-4 text-xs"><p>{t('micelhub.common.readError')}</p><Button size="sm" variant="outline" onClick={()=>void controller.retryDetail()}>{t('micelhub.retry')}</Button></div>}
    {raw&&action?<AppDetail key={detail.data!.entry_id} releaseEntry={detail.data ?? undefined} app={registryApp(undefined,raw)} catalogView="registry" primaryAction={{...action,disabled:action.disabled||loading||!!detail.error}} onBack={()=>controller.closeDetail()} onRefresh={()=>void controller.refresh()}/>
      :<section role="region" aria-label={detail.summary.title} className="space-y-3 p-4"><Button variant="ghost" size="sm" onClick={()=>controller.closeDetail()}><ArrowLeft size={15}/>{t('micelhub.back')}</Button><h2 className="text-sm font-semibold">{detail.summary.title}</h2></section>}
  </div>;
}

function displayMatches(entry:CommonCatalogEntry,display:CommonCatalogState['display']){
  const level=entry.family==='native-skill'?1:entry.family==='micelclaw-app'?entry.app_level:3;
  const marks=display.official||display.featured||display.trending;
  return (!display.levels.length||!!level&&display.levels.includes(level))&&
    (!display.tiers.length||!!entry.tier_required&&display.tiers.includes(entry.tier_required))&&
    (!marks||display.official&&!!provenOfficial(entry)||display.featured&&featured(entry)||
      display.trending&&(entry.discovery_selections??(entry.discovery?[entry.discovery]:[])).some(d=>d.kind==='trending'));
}
export function CatalogCategories({selected,onChange}:{selected:string[];onChange:(keys:string[])=>void}){
  const state=useStore(controller.store),{t}=useI18n();
  return <Popover onOpenChange={open=>{if(open)void controller.ensureCategories(true);}}><PopoverTrigger asChild><Button variant="outline" size="sm">{t('micelhub.common.categories')}<ChevronDown size={12}/></Button></PopoverTrigger>
    <PopoverContent className="max-h-[60vh] overflow-y-auto">
    {state.categories.map(source=><fieldset key={source.id} className="my-2 flex flex-wrap gap-1"><legend className="mb-1 text-[var(--text-dim)]">{source.id==='micelclaw'?'Apps Micelclaw':source.id==='clawhub-skills'?'Skills ClawHub':'Plugins ClawHub'}</legend>{source.categories.map(category=>{
      const key=`${source.id}:${category.slug}`;return <Chip key={key} active={selected.includes(key)} onClick={()=>onChange(selected.includes(key)?selected.filter(k=>k!==key):[...selected,key])}>{source.id==='micelclaw'&&category.slug==='productivity'?t('micelhub.productivity'):source.id==='micelclaw'&&category.slug==='automation'?t('micelhub.automation'):category.label}</Chip>;
    })}</fieldset>)}
    {state.categoriesError&&<p role="alert">{t('micelhub.common.categoriesError')} <button onClick={()=>void controller.ensureCategories(true)}>{t('micelhub.retry')}</button></p>}
    </PopoverContent></Popover>;
}
export function CommonCatalogBar({viewMode,onViewMode}:{viewMode:'grid'|'list';onViewMode:(mode:'grid'|'list')=>void}){
  const state=useStore(controller.store),display=state.display;
  const filters:CatalogHeaderFilters={origins:state.query.sources.map(s=>s==='micelclaw'?'Micelclaw':s==='openclaw'?'OpenClaw':'ClawHub'),levels:display.levels.map(n=>'L'+n),tiers:display.tiers.map(s=>s[0]!.toUpperCase()+s.slice(1)),distinctions:[...(display.official?['Official']:[]),...(display.featured?['Featured']:[]),...(display.trending?['Trending']:[])]};
  return <CatalogFilterBar viewMode={viewMode} onViewMode={onViewMode} filters={filters} onToggle={(group,value)=>{
    const selected=filters[group].includes(value)?filters[group].filter(v=>v!==value):[...filters[group],value];
    if(group==='origins')controller.selectSources(selected.map(s=>s.toLowerCase() as CommonCatalogSource));
    if(group==='levels')controller.updateDisplay({levels:selected.map(s=>Number(s.slice(1)))});
    if(group==='tiers')controller.updateDisplay({tiers:selected.map(s=>s.toLowerCase())});
    if(group==='distinctions'){
      controller.updateDisplay({official:selected.includes('Official'),featured:selected.includes('Featured'),trending:selected.includes('Trending')});
      controller.selectIntent(selected.length===1&&selected[0]==='Trending'?'trending':'all',selected.length>1&&selected.includes('Trending'));
    }
  }}><CatalogCategories selected={state.query.categories??[]} onChange={controller.selectCategories}/></CatalogFilterBar>;
}
export function CommonCatalogExplorer({principal,viewMode,getMicelclawAction,link,linkVersion}:{link?:string|null;linkVersion?:string|null;principal:string;viewMode:'grid'|'list';getMicelclawAction:(entry:PublicRegistryPackage)=>AppPrimaryAction}){
  const state=useStore(controller.store),{t}=useI18n();
  const root=useRef<HTMLDivElement|null>(null),lastCard=useRef<string|null>(null),hadDetail=useRef(false);
  const opener = useRef<HTMLElement|null>(null);
  const positionKey=JSON.stringify(state.query);
  useLayoutEffect(()=>{
    if(!state.hasCurrentResult||state.owner!==principal)return;
    const viewport=root.current?.querySelector<HTMLElement>('[data-radix-scroll-area-viewport]');
    if(!viewport)return;
    const query=controller.store.getState().query;
    viewport.scrollTop=controller.scrollPosition(principal,query);
    const save=()=>controller.scrollPosition(principal,query,viewport.scrollTop);
    viewport.addEventListener('scroll',save,{passive:true});
    return ()=>viewport.removeEventListener('scroll',save);
  },[principal,state.owner,state.hasCurrentResult,positionKey]);
  const openedLink = useRef('');
  useEffect(()=>{
    if (!link || !state.hasCurrentResult || state.owner!==principal) return;
    const key=JSON.stringify([principal,link,linkVersion]);
    if(openedLink.current===key)return;
    const entry=state.result?.entries.find(row=>row.entry_id===link);
    if(!entry)return;
    openedLink.current=key;
    const card=root.current?.querySelector<HTMLElement>(`[data-catalog-entry-id="${CSS.escape(entry.entry_id)}"]`);
    lastCard.current=card?.dataset.catalogCardId??null;
    opener.current=card?.querySelector('button')??null;
    void controller.open(entry,linkVersion??entry.version);
  },[link,linkVersion,principal,state.owner,state.result,state.hasCurrentResult]);
  useEffect(()=>{controller.connect(principal);return()=>controller.disconnect();},[principal]);
  useEffect(()=>catalogInstallController.connect(),[principal]);
  useEffect(()=>{if(hadDetail.current&&!state.detail&&lastCard.current){
    const target=root.current?.querySelector<HTMLButtonElement>(`[data-catalog-card-id="${CSS.escape(lastCard.current)}"] button`);
    ((opener.current?.isConnected ? opener.current : target)??root.current?.parentElement?.querySelector<HTMLInputElement>('.micelhub-search input'))?.focus({preventScroll:true});}
    hadDetail.current=!!state.detail;},[state.detail]);
  if(state.owner!==principal)return <p role="status" className="p-4">{t('micelhub.registryLoading')}</p>;
  const entries=state.hasCurrentResult?state.result?.entries??[]:[];
  const shown=entries.filter(entry=>displayMatches(entry,state.display));
  const grouped=!state.query.q.trim()&&state.query.discovery==='all'&&!state.query.categories?.length;
  const sections:CatalogSection[]=grouped?groupedCatalogSections(shown,state.categories):sources.map(source=>({id:`${source}:results`,source,kind:'other',entries:shown.filter(entry=>entry.source_refs[0]?.source===source)}));
  const open=(entry:CommonCatalogEntry,slot:string)=>{opener.current=document.activeElement as HTMLElement;lastCard.current=slot;void controller.open(entry);};
  const inspectForInstall=async(entry:CommonCatalogEntry,slot:string)=>{
    lastCard.current=slot;await controller.open(entry);
    const current=controller.store.getState(),detail=current.detail;
    if(current.owner!==principal||!detail?.data||!detail.selection||detail.summary.entry_id!==entry.entry_id||detail.error||current.loadingDetail)return;
    const intent=catalogInstallIntent(detail.data,detail.selection,detail.alternative);
    if(intent)await catalogInstallController.begin(intent);
  };
  const detail=state.detail;
  const detailView=detail?.summary.family==='micelclaw-app'
    ?<MicelclawDetail detail={detail} loading={state.loadingDetail} getAction={getMicelclawAction}/>
    :detail?<NativeDetail detail={detail} loading={state.loadingDetail}/>:null;

  return <><CatalogInstallReviewDialog/><div ref={root} className="flex min-h-0 min-w-0 flex-1 flex-col" data-common-catalog="">
    <CatalogInstallHistory/>
    <div style={detail?{display:'none'}:undefined} className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <ScrollArea className="min-h-0 flex-1"><div className="space-y-3 p-4">
        {state.loading&&!state.hasCurrentResult&&<p role="status" className="flex items-center gap-2 text-xs"><Loader2 size={14} className="animate-spin"/>{t('micelhub.registryLoading')}</p>}
        {state.error&&<p role="alert" className="text-sm">{t('micelhub.common.readError')} <Button size="sm" variant="outline" onClick={()=>void controller.refresh()}>{t('micelhub.retry')}</Button></p>}
        {state.result?.sources.filter(source=>source.status!=='ok').map(source=><div key={source.id} role="status" className="rounded border border-[var(--border)] bg-[var(--card)] p-3 text-xs"><strong>{t(`micelhub.common.source.${source.source}`)}</strong><p>{t(source.status==='unsupported'?'micelhub.common.sourceUnsupported':'micelhub.common.sourceError')}</p>{source.status==='error'&&<Button size="sm" variant="outline" onClick={()=>void controller.refresh()}>{t('micelhub.retry')}</Button>}</div>)}
        {state.query.compatibility==='compatible'&&state.result?.compatibility_context.state==='unknown'&&<p role="status" className="text-xs">{t('micelhub.common.contextUnknown')}</p>}
        {!state.loading&&!state.error&&shown.length===0&&<p className="p-6 text-center text-sm text-[var(--text-dim)]">{t('micelhub.noSearchResults')}</p>}
        {sources.filter(source=>sections.some(section=>section.source===source&&section.entries.length)).map(source=><section key={source} aria-label={t(`micelhub.common.source.${source}`)} className="space-y-3">
          <h3 className="text-xs font-semibold text-[var(--text-dim)]">{t(`micelhub.common.source.${source}`)}</h3>
          {sections.filter(section=>section.source===source&&section.entries.length).map(section=><div key={section.id} data-catalog-section={section.id} className="space-y-2">
          {section.kind!=='other'&&<div className="flex items-center justify-between gap-2"><h4 className="text-xs font-medium">{section.title??t(`micelhub.common.${section.kind==='featured'?'catalogHighlights':section.kind}`)}</h4><button type="button" className="text-[11px] text-[var(--text-dim)] hover:text-[var(--text)]" onClick={()=>controller.selectSection(source,section.kind==='category'?'all':section.kind as 'featured'|'trending',section.category)}>{t('micelhub.common.viewAll')}</button></div>}
          <div className={viewMode==='grid'?'grid gap-3':'space-y-0'} style={viewMode==='grid'?{gridTemplateColumns:catalogGridColumns}:undefined}>{section.entries.map(entry=>{
          const raw=entry.family==='micelclaw-app'?entry.native?.registry:undefined;
          const slot=`${section.id}:${entry.entry_id}`;
          const selection=entry.version&&entry.source_refs[0]?{source:entry.source_refs[0].source,family:entry.family,name:entry.name,version:entry.version}:undefined;
          const supported=selection&&['native-plugin','native-bundle'].includes(entry.family)&&entry.family_state!=='unknown'&&entry.compatibility.state!=='incompatible';
          return <div key={entry.entry_id} data-catalog-entry-id={entry.entry_id} data-catalog-card-id={slot} className="min-w-0"><RegistryCatalogCard entry={entry} list={viewMode==='list'} action={raw?getMicelclawAction(raw):undefined} onOpen={()=>open(entry,slot)}
            nativeAction={!raw?<CatalogNativeInstallAction intent={null} selection={selection} alternative={entry.alternatives[0]} onInspect={supported?()=>void inspectForInstall(entry,slot):undefined}/>:undefined}/></div>;
        })}</div></div>)}</section>)}
        {state.loadMoreError&&<p role="alert" className="text-xs">{t('micelhub.common.readError')} <Button variant="outline" size="sm" onClick={()=>void controller.loadMore()}>{t('micelhub.retry')}</Button></p>}
        {state.result?.next_cursor&&state.hasCurrentResult&&<div className="flex justify-center"><Button variant="outline" disabled={state.loadingMore||state.loading} onClick={()=>void controller.loadMore()}>{state.loadingMore?t('micelhub.common.loadingMore'):t('micelhub.common.loadMore')}</Button></div>}
      </div></ScrollArea>
    </div>
    {detail&&<div className="flex min-w-0 flex-1 flex-col overflow-hidden">{detailView}</div>}
  </div></>;
}
