/** Own Micelclaw .claw review; the existing Registry store and Apps writer own effects. */
import {useEffect,useRef,useState} from 'react';
import {Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import {useI18n} from '@/i18n';
import {listLocalRegistry,registryInstallConfirmation,type RegistryPackage} from '@/services/public-registry.service';
import type {InstalledApp} from '@/types/apps';

const permissions=(value:unknown)=>Array.isArray(value)?value.filter((item):item is string=>typeof item==='string'):[];
export function ClawInstallReview({candidate,previous,onClose,onConfirm,onRefresh}:{candidate:RegistryPackage;previous?:InstalledApp;
  onClose:()=>void;onConfirm:(selected:RegistryPackage)=>Promise<void>;onRefresh:()=>void}){
  const {t}=useI18n(),[selected,setSelected]=useState<RegistryPackage|null>(null),[error,setError]=useState(false),[busy,setBusy]=useState(false);
  const submitting=useRef(false),alive=useRef(true);
  useEffect(()=>{
    alive.current=true;const controller=new AbortController();
    void listLocalRegistry(controller.signal).then(rows=>{
      if(controller.signal.aborted)return;
      const fresh=rows.find(row=>row.name===candidate.name&&row.version===candidate.version&&row.claw_file===candidate.claw_file);
      if(!fresh||fresh.sha256!==candidate.sha256||!registryInstallConfirmation(fresh)){setError(true);return;}
      setSelected(fresh);
    }).catch(()=>{if(!controller.signal.aborted)setError(true);});
    return()=>{alive.current=false;controller.abort();};
  },[candidate]);
  const confirmation=selected?registryInstallConfirmation(selected):null,update=confirmation?.mode==='update';
  const manifest=selected?.manifest,old=previous&&confirmation?.installed?.id===previous.id&&confirmation.installed.version===previous.version&&confirmation.installed.updated_at===previous.updated_at?previous.manifest:null;
  const permissionsKnown=Array.isArray(manifest?.permissions),currentPermissions=permissions(manifest?.permissions),oldPermissions=old&&Array.isArray(old.permissions)?permissions(old.permissions):null;
  const added=oldPermissions?currentPermissions.filter(value=>!oldPermissions.includes(value)):null;
  const removed=oldPermissions?oldPermissions.filter(value=>!currentPermissions.includes(value)):null;
  async function confirm(){
    if(!selected||!confirmation||submitting.current)return;
    submitting.current=true;setBusy(true);
    try{await onConfirm(selected);}catch{if(alive.current)setError(true);}
    finally{submitting.current=false;if(alive.current)setBusy(false);}
  }
  return <Dialog open onOpenChange={open=>{if(!open&&!submitting.current)onClose();}}>
    <DialogContent className="max-h-[85dvh] overflow-y-auto" onEscapeKeyDown={event=>{if(busy)event.preventDefault();}} onInteractOutside={event=>{if(busy)event.preventDefault();}}>
      <DialogHeader><DialogTitle>{t(update?'micelhub.claw.reviewUpdate':'micelhub.claw.reviewInstall')}</DialogTitle>
        <DialogDescription>{candidate.name} · .claw</DialogDescription></DialogHeader>
      {!selected&&!error&&<p role="status" className="text-xs">{t('micelhub.installFlow.checking')}</p>}
      {selected&&confirmation&&<div className="space-y-3 text-xs">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2">
          <dt>{t('micelhub.claw.installed')}</dt><dd>{confirmation.installed?.version??t('micelhub.claw.absent')}</dd>
          <dt>{t('micelhub.claw.selected')}</dt><dd>{selected.version}</dd>
          <dt>{t('micelhub.claw.currentState')}</dt><dd>{t(confirmation.installed?.status==='active'?'micelhub.claw.active':confirmation.installed?'micelhub.claw.inactive':'micelhub.claw.absent')}</dd>
          <dt>{t('micelhub.claw.requires')}</dt><dd className="break-words">Core {old?.min_core_version&&old.min_core_version!==manifest?.min_core_version?`${old.min_core_version} → `:''}{typeof manifest?.min_core_version==='string'?manifest.min_core_version:'—'} · {old?.tier_required&&old.tier_required!==manifest?.tier_required?`${old.tier_required} → `:''}{typeof manifest?.tier_required==='string'?manifest.tier_required:'—'}</dd>
        </dl>
        <p>{t(update?'micelhub.claw.preserve':'micelhub.claw.explicitInstall')}</p>
        <section className="space-y-1"><strong>{t('micelhub.claw.permissions')}</strong><p className="break-words">{permissionsKnown?currentPermissions.join(' · ')||t('micelhub.claw.noneDeclared'):'—'}</p>
          {oldPermissions?<><p>{t('micelhub.claw.added')}: {added?.join(' · ')||'—'}</p><p>{t('micelhub.claw.removed')}: {removed?.join(' · ')||'—'}</p></>:confirmation.installed&&<p>{t('micelhub.claw.previousUnknown')}</p>}</section>
        <details><summary className="cursor-pointer">SHA-256</summary><p className="break-all font-mono text-[11px]">{selected.sha256}</p></details>
      </div>}
      {error&&<div role="alert" className="space-y-2 text-xs"><p>{t('micelhub.claw.changed')}</p><Button size="sm" variant="outline" disabled={busy} onClick={onRefresh}>{t('micelhub.registryRefresh')}</Button></div>}
      <DialogFooter><Button variant="outline" disabled={busy} onClick={onClose}>{t('micelhub.cancel')}</Button>
        <Button disabled={!confirmation||error||busy} aria-busy={busy} onClick={()=>void confirm()}>{t(update?'micelhub.installFlow.confirmUpdate':'micelhub.installFlow.confirm')}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
