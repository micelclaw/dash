/** React port of OpenClaw e31bbf0 consent-dialog.tsx,
 * install-action.tsx and plugin-row-message.tsx, composed with the native owner.
 * Micelhub uses its own modal/theme and exact catalog/audit review (MH-D08).
 * The complete upstream MIT notice is preserved below. */
/**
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
import {useEffect,useRef,useState} from 'react';
import {useStore} from 'zustand';
import {Link,useSearchParams} from 'react-router';
import {Check,ChevronDown,Loader2,Plus} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {catalogAcquireActionStyle} from './CatalogCard';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '@/components/ui/dialog';
import {Popover,PopoverContent,PopoverTrigger} from '@/components/ui/popover';
import {useI18n} from '@/i18n';
import {catalogInstallController as controller} from './catalog-install.store';
import type {CatalogInstallIntent,CatalogInstallReview,CatalogInstallAlternative,CatalogInstallAvailability} from './catalog-install.types';
import {sameCatalogInstallArtifact,catalogInstallBlocks} from './catalog-install.controller';
import type {CommonCatalogEntry,CommonCatalogSelection} from './common-catalog.types';

export function catalogInstallIntent(entry:CommonCatalogEntry,selection:CommonCatalogSelection,alternative=0):CatalogInstallIntent|null {
  const selected=entry.alternatives[alternative];
  if(!['native-plugin','native-bundle'].includes(entry.family)||entry.family_state==='unknown'||!selected||
    !['clawhub','npm'].includes(selected.channel)||selected.version!==selection.version||
    (selected.channel==='clawhub'?!selected.artifact_id:!selected.integrity))return null;
  return {selection,alternative:{channel:selected.channel,package_ref:selected.package_ref,version:selected.version,artifact_id:selected.artifact_id},
    mode:'install',title:entry.title};
}
function ReviewBody({review}:{review:CatalogInstallReview}){
  const {t}=useI18n(),[auditAck,setAuditAck]=useState(false),[policyAck,setPolicyAck]=useState(false),[clock,setClock]=useState(()=>Date.now());
  const state=useStore(controller.store),policy=review.install_policy_warning;
  useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(timer);},[]);
  const expired=review.expires_at<=clock;
  const groupRows=Object.entries(review.components).filter(([,group])=>group.items.length);
  const report=review.security.report,trust=report?.trust as {reasons?:unknown}|undefined;
  return <div className="space-y-4 text-xs">
    {review.local?.state==='present'&&<p>{t('micelhub.installFlow.installedVersion')}: {review.local.version??t('micelhub.common.unknown')} · {review.local.source.kind}</p>}
    <div className="space-y-1 break-all text-[var(--text-dim)]"><p>{review.request.source} · {review.request.package_name??review.request.spec} · {review.selection.version}</p>
      <details><summary>{t('micelhub.installFlow.artifact')}</summary><code>{review.request.expected_integrity}</code></details></div>
    <section className="space-y-2"><h3 className="font-semibold">{t('micelhub.componentsTitle')}</h3>
      {groupRows.map(([kind,group])=><div key={kind}><span>{t(`micelhub.components.${kind}`)}</span><p className="break-words text-[var(--text-dim)]">{group.items.map(item=>item.id).join(', ')}</p></div>)}
      {Object.values(review.components).some(group=>group.state!=='known')&&<p className="text-[var(--text-dim)]">{t('micelhub.componentsIncomplete')}</p>}
    </section>
    <section className="space-y-1"><h3 className="font-semibold">{t('micelhub.common.compatibility')}</h3><p>{t(`micelhub.common.${review.compatibility.state}`)}</p>{review.compatibility.reasons.map(reason=><p className="break-words text-[var(--text-dim)]" key={reason}>{reason}</p>)}</section>
    <section className="space-y-2"><h3 className="font-semibold">{t('micelhub.common.audit')}</h3>
      <p>{review.security.state==='available'?`${review.security.provider??''}${review.security.verdict?` · ${review.security.verdict}`:''}`:
        t(review.security.state==='mismatch'?'micelhub.common.auditMismatch':'micelhub.installFlow.auditUnavailable')}</p>
      {typeof report?.overview==='string'&&<p className="whitespace-pre-wrap break-words">{report.overview}</p>}
      {Array.isArray(trust?.reasons)&&trust.reasons.filter((reason):reason is string=>typeof reason==='string').map(reason=><p key={reason} className="break-words">{reason}</p>)}
      {review.requires_warning_ack&&<label className="flex items-start gap-2 text-[var(--amber)]"><input type="checkbox" checked={auditAck} onChange={event=>setAuditAck(event.target.checked)}/>{t('micelhub.installFlow.ackAudit')}</label>}
    </section>
    {policy&&<section role="alert" className="space-y-2 rounded border border-[var(--border)] p-3"><h3 className="font-semibold">{t('micelhub.installFlow.nativePolicy')}</h3><p className="whitespace-pre-wrap break-words">{policy.reason}</p>
      {policy.findings?.map((finding,index)=><div key={`${finding.rule_id}:${index}`} className="space-y-1"><strong>{t(`micelhub.installFlow.severity.${finding.severity}`)}</strong><p className="break-words">{finding.message}</p>
        <details><summary>{t('micelhub.installFlow.technicalDetails')}</summary><p className="break-all">{finding.rule_id}{finding.file&&<> · {finding.file}{finding.line?`:${finding.line}`:''}</>}</p>{finding.evidence&&<p className="whitespace-pre-wrap break-words">{finding.evidence}</p>}</details></div>)}
      <label className="flex items-start gap-2"><input type="checkbox" checked={policyAck} onChange={event=>setPolicyAck(event.target.checked)}/>{t('micelhub.installFlow.ackPolicy')}</label>
    </section>}
    {expired&&<p role="status">{t('micelhub.installFlow.expired')}</p>}
    <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border)] pt-3"><Button size="sm" variant="outline" onClick={()=>controller.closeReview()}>{t('micelhub.cancelChanges')}</Button>
      {expired?<Button size="sm" onClick={()=>void controller.retryReview()}>{t('micelhub.installFlow.checkAgain')}</Button>:
        <Button size="sm" disabled={!state.canMutate||state.submitting||review.requires_warning_ack&&!auditAck||!!policy&&!policyAck}
          onClick={()=>void controller.confirm(auditAck,policyAck)}>{t(policy?'micelhub.installFlow.approvePolicy':review.request.mode==='update'?'micelhub.installFlow.confirmUpdate':'micelhub.installFlow.confirm')}</Button>}
    </div>
  </div>;
}
export function CatalogLocalPluginStatus({intent}:{intent:CatalogInstallIntent|null}){
  const state=useStore(controller.store),{t}=useI18n(),available=intent&&state.availability&&sameCatalogInstallArtifact(state.availability.intent,intent)?state.availability:null;
  if(!state.canMutate||!intent)return null;
  if(!available||state.inspecting)return <p role="status" className="text-[var(--text-dim)]">{t('micelhub.installFlow.checkLocal')}</p>;
  if(state.availabilityError)return <div role="status" className="space-y-2"><p>{t('micelhub.installFlow.localReadFailed')}</p><Button size="sm" variant="outline" onClick={()=>void controller.inspect(intent,true)}>{t('micelhub.retry')}</Button></div>;
  const data=available.data;if(!data)return null;
  return <section aria-label={t('micelhub.installFlow.localState')} className="space-y-1 text-[var(--text-dim)]">
    {data.local.state==='present'?<>
      <p>{t('micelhub.installFlow.installedVersion')}: {data.local.version??t('micelhub.common.unknown')} · {data.local.source.kind}</p>
      <p>{t(data.selected_artifact==='same'?'micelhub.installFlow.sameArtifact':'micelhub.installFlow.otherArtifact')}</p>
      {data.action==='none'&&<p>{t(`micelhub.installFlow.reason.${['version_same','version_selected_older','version_unknown','installed_source_not_updatable'].includes(data.reason??'')?data.reason:'unavailable'}`)}</p>}
    </>:<>
      <p>{t(data.local.reason==='ambiguous_identity'?'micelhub.installFlow.localAmbiguous':data.local.reason==='inspection_mismatch'?'micelhub.installFlow.localMismatch':'micelhub.installFlow.localUnknown')}</p>
      {['ambiguous_identity','inspection_mismatch'].includes(data.local.reason)&&<Button size="sm" variant="outline" onClick={()=>void controller.inspect(intent,true)}>{t('micelhub.retry')}</Button>}
    </>}
  </section>;
}
function NativeManageLink({local}:{local:Extract<CatalogInstallAvailability['local'],{state:'present'}>}){
  const [search]=useSearchParams(),{t}=useI18n(),management=local.management??'plugins';
  const targets=local.management_targets??(management==='plugins'?[{id:local.plugin_id}]:[]);
  const destination=(resource?:{id:string;account?:string})=>{
    const query=new URLSearchParams(search);for(const key of ['focus','channel','account','provider','view'])query.delete(key);
    query.set('tab',management);
    if(management==='plugins')query.set('focus',resource?.id??local.plugin_id);
    if(management==='models'&&resource){query.set('view','catalog');query.set('provider',resource.id);}
    if(management==='channels'&&resource?.account){query.set('channel',resource.id);query.set('account',resource.account);}
    return {pathname:management==='plugins'?'/micelhub':'/gateway',search:query.toString()};
  };
  if(targets.length>1)return <Popover><PopoverTrigger asChild><Button size="sm" variant="outline">{t('micelhub.installFlow.manage')}<ChevronDown size={12}/></Button></PopoverTrigger>
    <PopoverContent align="end" className="max-h-[60dvh] w-[min(340px,calc(100vw-24px))] overflow-y-auto">{targets.map(target=><Button key={`${target.id}:${target.account??''}`} asChild variant="ghost" size="sm" className="w-full justify-start"><Link to={destination(target)} onClick={event=>event.stopPropagation()}>{target.id}{target.account?` · ${target.account}`:''}</Link></Button>)}</PopoverContent></Popover>;
  return <Button asChild size="sm" variant="outline"><Link to={destination(targets[0])} onClick={event=>event.stopPropagation()}>{t(targets.length?'micelhub.installFlow.manage':management==='channels'?'micelhub.installFlow.openChannels':'micelhub.installFlow.openModels')}</Link></Button>;
}
export function CatalogInstallReviewDialog(){
  const state=useStore(controller.store),{t}=useI18n();
  return <Dialog open={!!state.intent&&state.canMutate} onOpenChange={open=>{if(!open)controller.closeReview();}}>
    <DialogContent className="max-h-[85dvh] w-[calc(100vw-24px)] overflow-y-auto" aria-describedby="catalog-install-description">
      <DialogTitle className="pr-7 text-base">{t(state.intent?.mode==='update'?'micelhub.installFlow.reviewUpdateTitle':'micelhub.installFlow.reviewTitle')}</DialogTitle>
      <DialogDescription id="catalog-install-description" className="mb-4 mt-2 break-words">{state.intent?.title} · {state.intent?.selection.version}</DialogDescription>
      {state.reviewing&&<p role="status" className="flex items-center gap-2 text-xs"><Loader2 size={14} className="animate-spin"/>{t('micelhub.installFlow.checking')}</p>}
      {state.reviewError&&<div role="alert" className="space-y-2 text-xs"><p>{t(state.reviewError==='MICELHUB_INSTALL_HISTORY_FULL'?'micelhub.installFlow.historyFull':'micelhub.installFlow.reviewFailed')}</p><Button variant="outline" size="sm" onClick={()=>void controller.retryReview()}>{t('micelhub.retry')}</Button></div>}
      {state.review&&<ReviewBody key={state.review.preflight_id} review={state.review}/>}
    </DialogContent>
  </Dialog>;
}
export function CatalogInstallStatus({preflightId}:{preflightId?:string}={}){
  const state=useStore(controller.store),{t}=useI18n(),operation=preflightId?state.operations.find(row=>row.preflight_id===preflightId):state.operation;
  if(!operation)return null;
  const receipt=operation.receipt,activities='activities'in receipt?receipt.activities:[];
  const active=operation.submitting||['accepted','running'].includes(receipt.state);
  return <section role={receipt.state==='failed'?'alert':'status'} aria-label={t('micelhub.installFlow.progressTitle')} className="space-y-2 rounded border border-[var(--border)] bg-[var(--card)] p-3 text-xs" data-native-install-state={receipt.state} data-native-preflight={operation.preflight_id}>
    <div className="flex items-center justify-between gap-2"><strong className="min-w-0 break-words">{operation.intent.title}</strong>
      <span className="inline-flex shrink-0 items-center gap-1">{active&&<Loader2 size={12} className="animate-spin"/>}{t(`micelhub.installFlow.state.${receipt.state}`)}</span></div>
    {!!activities.length&&<ol className="space-y-1">{activities.map(activity=><li key={activity.activity_id} className="flex items-center gap-2">
      {activity.status==='completed'?<Check size={12}/>:activity.status==='started'?<Loader2 size={12} className="animate-spin"/>:<span>!</span>}
      <span>{t(`micelhub.installFlow.stage.${activity.stage}`)} · {t(`micelhub.installFlow.activity.${activity.status}`)}</span></li>)}</ol>}
    {'result'in receipt&&receipt.result?.selected_version&&<p>{t('micelhub.installFlow.selectedRelease')}: {receipt.result.selected_version}</p>}
    {'result'in receipt&&receipt.result?.restart_required&&<p>{t('micelhub.installFlow.restartRequired')}</p>}
    {receipt.state==='completed'&&'result'in receipt&&receipt.result&&!receipt.result.version&&<p>{t('micelhub.installFlow.noDeclaredVersion')}</p>}
    {receipt.state==='unknown'&&<p>{t('error_code'in receipt&&receipt.error_code==='MICELHUB_INSTALL_SAVED_DRAIN_PENDING'?'micelhub.installFlow.savedDrainPending':'micelhub.installFlow.unknownRecovery')}</p>}
    {operation.error&&<p>{t('micelhub.installFlow.readFailed')}</p>}
    {'install_policy_warning'in receipt&&receipt.install_policy_warning&&<><p className="whitespace-pre-wrap break-words">{receipt.install_policy_warning.reason}</p><Button size="sm" variant="outline" disabled={!state.canMutate||state.submitting} onClick={()=>void controller.reviewPolicy(operation.preflight_id)}>{t('micelhub.installFlow.reviewPolicy')}</Button></>}
    {(receipt.state==='unknown'||operation.error)&&<Button size="sm" variant="outline" disabled={operation.recovering} onClick={()=>void controller.recover(operation.preflight_id)}>{t('micelhub.installFlow.recover')}</Button>}
    {(receipt.state==='failed'||receipt.state==='not_admitted')&&receipt.retry_safe&&(!('install_policy_warning'in receipt)||!receipt.install_policy_warning)&&<Button size="sm" variant="outline" onClick={()=>void controller.begin(operation.intent)}>{t('micelhub.installFlow.checkAgain')}</Button>}
  </section>;
}
export function CatalogInstallHistory(){
  const state=useStore(controller.store),{t}=useI18n(),older=state.operations.slice(0,-1);
  if(!state.operation)return null;
  return <aside aria-label={t('micelhub.installFlow.operations')} className="space-y-2"><CatalogInstallStatus/>
    {!!older.length&&<details><summary className="cursor-pointer text-xs text-[var(--text-dim)]">{t('micelhub.installFlow.otherOperations')} ({older.length}) · {older.filter(row=>row.receipt.state==='unknown').length} {t('micelhub.installFlow.uncertain')}</summary>
      <div className="max-h-[50dvh] space-y-2 overflow-y-auto pt-2">{older.reverse().map(row=><CatalogInstallStatus key={row.preflight_id} preflightId={row.preflight_id}/>)}</div></details>}
  </aside>;
}
function NativeInstallProgressButton({preflightId}:{preflightId:string}){
  const {t}=useI18n(),[open,setOpen]=useState(false),[pinned,setPinned]=useState(false);
  const host=useRef<HTMLSpanElement>(null),popup=useRef<HTMLDivElement>(null),hovering=useRef(false),closing=useRef(false);
  const contains=(value:EventTarget|null)=>value instanceof Node&&(host.current?.contains(value)||popup.current?.contains(value));
  const close=()=>{closing.current=true;setPinned(false);setOpen(false);};
  const enter=()=>{hovering.current=true;setOpen(true);};
  const leave=(related:EventTarget|null)=>{hovering.current=false;if(!pinned&&!contains(document.activeElement)&&!contains(related))close();};
  return <Popover open={open} onOpenChange={value=>{if(!value)close();else setOpen(true);}}>
    <span ref={host} onMouseEnter={enter} onMouseLeave={event=>leave(event.relatedTarget)}
      onFocus={event=>{if(closing.current){closing.current=false;return;}if(!contains(event.relatedTarget))setOpen(true);}}
      onBlur={event=>{if(!pinned&&!hovering.current&&!contains(event.relatedTarget))close();}}>
      <PopoverTrigger asChild><Button size="sm" variant="outline" aria-label={t('micelhub.installFlow.viewStatus')} onClick={event=>{
        event.preventDefault();event.stopPropagation();const next=!pinned;setPinned(next);if(next)setOpen(true);else close();
      }}>{t('micelhub.installFlow.viewStatus')}<ChevronDown size={12}/></Button></PopoverTrigger>
    </span>
    <PopoverContent ref={popup} align="end" className="max-h-[70dvh] w-[min(360px,calc(100vw-24px))] overflow-y-auto"
      onOpenAutoFocus={event=>event.preventDefault()} onPointerDownOutside={event=>event.preventDefault()} onFocusOutside={event=>event.preventDefault()}
      onMouseEnter={enter} onMouseLeave={event=>leave(event.relatedTarget)}
      onBlur={event=>{if(!pinned&&!hovering.current&&!contains(event.relatedTarget))close();}}><CatalogInstallStatus preflightId={preflightId}/></PopoverContent>
  </Popover>;
}
export function CatalogNativeInstallAction({intent,disabled=false,onInspect,selection,alternative}:{intent:CatalogInstallIntent|null;disabled?:boolean;onInspect?:()=>void;selection?:CommonCatalogSelection;alternative?:CatalogInstallAlternative}){
  const state=useStore(controller.store),{t}=useI18n();
  const identity=intent??(selection&&alternative?{selection,alternative}:null);
  const operation=identity?[...state.operations].reverse().find(row=>sameCatalogInstallArtifact(identity,row.intent)):undefined;
  const matches=!!identity&&!!operation&&sameCatalogInstallArtifact(identity,operation.intent);
  const available=identity&&state.availability&&sameCatalogInstallArtifact(identity,state.availability.intent)?state.availability.data:null;
  const active=state.submitting||catalogInstallBlocks(state.operations,identity,available?.local);
  if(available?.action==='none'&&available.local.state==='present')return onInspect
    ? <span className="text-xs text-[var(--text-muted)]">{available.selected_artifact==='same'?t('micelhub.appInstalled'):t('micelhub.installFlow.otherArtifact')}</span>
    : <NativeManageLink local={available.local}/>;
  if(matches&&operation)return <NativeInstallProgressButton key={operation.preflight_id} preflightId={operation.preflight_id}/>;
  return <span role="group" tabIndex={(intent||onInspect)&&state.canMutate?undefined:0} title={!state.canMutate?t('micelhub.installFlow.adminRequired'):!intent&&!onInspect?t('micelhub.common.nativeUnavailable'):undefined}>
    <Button size="sm" variant="outline" style={catalogAcquireActionStyle} disabled={disabled||!intent&&!onInspect||!state.canMutate||active||available?.action==='none'||!!intent&&(!available||state.inspecting)}
      onClick={event=>{event.stopPropagation();if(onInspect)onInspect();else if(intent)void controller.begin({...intent,mode:available?.action==='update'?'update':'install'});}}><Plus size={13}/>
      {t(available?.action==='update'?'micelhub.installFlow.update':'micelhub.install')}</Button>
  </span>;
}
