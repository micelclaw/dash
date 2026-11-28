/** React/Zustand owner port of OpenClaw e31bbf0 plugins-consent.ts:
 * runMutation/install, retireInspection/close and request-scope cleanup.
 * Core owns the native connection epoch, queue, correlated progress and receipt.
 * Micelhub extends the port with exact artifact review and HTTP recovery.
 * The upstream MIT notice is preserved below. */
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
import {createStore} from 'zustand/vanilla';
import {createPageRequest} from './catalog-page-request';
import type {CatalogInstallIntent,CatalogInstallReview,CatalogInstallTransport,CatalogInstallRead,CatalogInstallAvailability} from './catalog-install.types';
import {CatalogInstallAdmissionError} from './catalog-install.types';
export interface CatalogInstallState {
  owner:string;canMutate:boolean;intent:CatalogInstallIntent|null;review:CatalogInstallReview|null;
  reviewing:boolean;reviewError:string|null;submitting:boolean;recovering:boolean;
  operations:CatalogInstallOperation[];operation:CatalogInstallOperation|null;
  operationError:string|null;
  availability:{intent:CatalogInstallIntent;data:CatalogInstallAvailability|null;checkedAt:number}|null;inspecting:boolean;availabilityError:string|null;
}
export interface CatalogInstallOperation {
  intent:CatalogInstallIntent;preflight_id:string;receipt:CatalogInstallRead|{state:'not_admitted';retry_safe:true;error_code:string};op_id?:string;
  recovering:boolean;submitting:boolean;error:string|null;terminalAt?:number;
}
export interface CatalogInstallSavedContext {intent:CatalogInstallIntent;preflight_id:string;op_id?:string}
export interface CatalogInstallStorage {
  load(owner:string):CatalogInstallSavedContext|null;
  loadAll?(owner:string):CatalogInstallSavedContext[];
  save(owner:string,context:CatalogInstallSavedContext,terminal:boolean):void;
  remove?(owner:string,preflight_id:string):void;
  clear(owner:string):void;
}
const selectionKey=(intent:CatalogInstallIntent)=>JSON.stringify([intent.selection.source,intent.selection.family,intent.selection.owner??'',
  intent.selection.name,intent.selection.version,intent.alternative.channel,intent.alternative.package_ref,intent.alternative.version,intent.alternative.artifact_id??'',intent.mode]);
const sameSelection=(a:CatalogInstallIntent['selection'],b:CatalogInstallIntent['selection'])=>
  a.source===b.source&&a.family===b.family&&a.owner===b.owner&&a.name===b.name&&a.version===b.version;
export function sameCatalogInstallArtifact(a:Pick<CatalogInstallIntent,'selection'|'alternative'>,b:Pick<CatalogInstallIntent,'selection'|'alternative'>):boolean {
  return sameSelection(a.selection,b.selection)&&a.alternative.channel===b.alternative.channel&&a.alternative.package_ref===b.alternative.package_ref&&
    a.alternative.version===b.alternative.version&&a.alternative.artifact_id===b.alternative.artifact_id;
}
/** Only proven package references relate rows here. Core additionally resolves
 * all descriptor aliases and actual native IDs before admitting a writer. */
export function catalogInstallBlocks(operations:CatalogInstallOperation[],intent?:Pick<CatalogInstallIntent,'selection'|'alternative'>|null,local?:CatalogInstallAvailability['local']):boolean {
  const refs=intent?[intent.selection.name,intent.alternative.package_ref,...(local?.state==='present'?local.package_refs??[]:[])]:[];
  return operations.some(operation=>['accepted','running'].includes(operation.receipt.state)||operation.receipt.state==='unknown'&&!!intent&&
    [operation.intent.selection.name,operation.intent.alternative.package_ref].some(name=>refs.includes(name)));
}
const message=(error:unknown)=>error instanceof Error?error.message:String(error);
export function createCatalogInstallController(transport:CatalogInstallTransport,options:{now?:()=>number;onCompleted?:()=>Promise<unknown>;storage?:CatalogInstallStorage}={}){
  const now=options.now??Date.now;
  const state:CatalogInstallState={owner:'',canMutate:false,intent:null,review:null,reviewing:false,reviewError:null,
    submitting:false,recovering:false,operations:[],operation:null,operationError:null,availability:null,inspecting:false,availabilityError:null};
  const store=createStore<CatalogInstallState>(()=>({...state}));
  const operations=new Map<string,CatalogInstallOperation>(),reads=new Map<string,AbortController>();
  let epoch=0,readEpoch=0,reviewEpoch=0,pendingReviewIntent:CatalogInstallIntent|null=null,mutationToken=0,connected=0,storageOwner='',reviewWarning:string|undefined,timer:ReturnType<typeof setTimeout>|undefined;
  function publish(){
    const rows=[...operations.values()].map(operation=>({...operation}));
    state.operations=rows;state.operation=rows[rows.length-1]??null;
    state.recovering=rows.some(operation=>operation.recovering);state.operationError=state.operation?.error??null;
    store.setState({...state,reviewing:reviewTask.pending,inspecting:availabilityTask.pending},true);
  }
  function stopRead(){readEpoch++;clearTimeout(timer);timer=undefined;for(const read of reads.values())read.abort();reads.clear();for(const operation of operations.values())operation.recovering=false;}
  function sweep(){for(const [key,operation]of operations)if(operation.terminalAt!==undefined&&now()-operation.terminalAt>=1_800_000){
    operations.delete(key);options.storage?.remove?.(storageOwner,key);
  }}
  const reviewTask=createPageRequest(publish,{
    task:async(args:{intent:CatalogInstallIntent;owner:string;epoch:number;warning?:string},{signal})=>({
      ...args,review:await transport.prepare(args.intent,signal,args.warning)}),
    onComplete:({intent,owner,epoch:captured,review})=>{
      if(state.owner!==owner||epoch!==captured||!state.intent||selectionKey(state.intent)!==selectionKey(intent))return;
      if(!sameSelection(review.selection,intent.selection)||review.alternative.channel!==intent.alternative.channel||
        review.alternative.package_ref!==intent.alternative.package_ref||review.alternative.version!==intent.alternative.version||
        review.alternative.artifact_id!==intent.alternative.artifact_id||review.request.mode!==intent.mode||!review.preflight_id||review.expires_at<=now()){
        state.reviewError='MICELHUB_INSTALL_REVIEW_CHANGED';return;
      }
      state.review=review;state.reviewError=null;
    },onError:error=>{state.reviewError=message(error);},
  });
  const availabilityTask=createPageRequest(publish,{
    task:async(args:{intent:CatalogInstallIntent;epoch:number},{signal})=>({...args,data:await transport.inspect!(args.intent,signal)}),
    onComplete:({intent,epoch:captured,data})=>{
      if(epoch!==captured||!state.availability||!sameCatalogInstallArtifact(state.availability.intent,intent))return;
      if(!sameCatalogInstallArtifact(data,intent)){state.availabilityError='MICELHUB_INSTALL_IDENTITY_CHANGED';return;}
      state.availability={intent,data,checkedAt:now()};state.availabilityError=null;
    },onError:error=>{state.availabilityError=message(error);},
  });
  async function inspectIntent(intent:CatalogInstallIntent,force=false){
    if(!state.canMutate||!transport.inspect)return null;
    if(!force&&state.availability&&sameCatalogInstallArtifact(state.availability.intent,intent)){
      if(availabilityTask.pending){await availabilityTask.read;return state.availability&&sameCatalogInstallArtifact(state.availability.intent,intent)?state.availability.data:null;}
      const age=now()-state.availability.checkedAt;
      if(state.availability.data&&age>=0&&age<15_000)return state.availability.data;
    }
    availabilityTask.cancel();state.availability={intent:structuredClone(intent),data:null,checkedAt:0};state.availabilityError=null;
    await availabilityTask.run({intent:structuredClone(intent),epoch});
    return state.availability&&sameCatalogInstallArtifact(state.availability.intent,intent)?state.availability.data:null;
  }
  function retireAvailability(){availabilityTask.cancel();state.availability=null;state.availabilityError=null;}
  function closeReview(){reviewEpoch++;pendingReviewIntent=null;reviewTask.cancel();state.intent=null;state.review=null;state.reviewError=null;reviewWarning=undefined;publish();}
  function saveContext(operation:CatalogInstallOperation){if(storageOwner)options.storage?.save(storageOwner,
    {intent:operation.intent,preflight_id:operation.preflight_id,op_id:operation.op_id},['completed','failed'].includes(operation.receipt.state));}
  function acceptReceipt(value:CatalogInstallRead,operation:CatalogInstallOperation){
    if('op_id'in value){
      if(value.preflight_id!==operation.preflight_id||!sameSelection(value.selection,operation.intent.selection)||
        (operation.op_id&&value.op_id!==operation.op_id))throw new Error('MICELHUB_INSTALL_RECEIPT_UNCONFIRMED');
      operation.op_id=value.op_id;
    }
    operation.receipt=value;operation.error=null;
    operation.terminalAt=['completed','failed'].includes(value.state)?operation.terminalAt??now():undefined;saveContext(operation);
  }
  function afterCompleted(operation:NonNullable<CatalogInstallState['operation']>){
    if(state.availability&&sameCatalogInstallArtifact(state.availability.intent,operation.intent))void inspectIntent(operation.intent,true);
    void options.onCompleted?.().catch(()=>{});
  }
  function schedule(){
    clearTimeout(timer);
    if(connected&&[...operations.values()].some(operation=>['accepted','running'].includes(operation.receipt.state)))timer=setTimeout(()=>void recoverAll(true),1000);
  }
  async function recover(preflight_id=state.operation?.preflight_id){
    const operation=preflight_id?operations.get(preflight_id):undefined;if(!operation||operation.receipt.state==='not_admitted'||!state.canMutate||reads.has(operation.preflight_id))return;
    const owner=state.owner,captured=epoch;
    const readAbort=new AbortController(),signal=readAbort.signal;reads.set(operation.preflight_id,readAbort);operation.recovering=true;publish();
    try{
      const receipt=await transport.read(operation.op_id?{op_id:operation.op_id}:{preflight_id:operation.preflight_id},signal);
      if(captured!==epoch||owner!==state.owner||operations.get(operation.preflight_id)!==operation||signal.aborted)return;
      const previous=operation.receipt.state;acceptReceipt(receipt,operation);
      if(receipt.state==='completed'&&previous!=='completed')afterCompleted(operation);
    }catch(error){if(captured===epoch&&operations.get(operation.preflight_id)===operation&&!signal.aborted)operation.error=message(error);}
    finally{if(captured===epoch&&reads.get(operation.preflight_id)===readAbort){operation.recovering=false;reads.delete(operation.preflight_id);publish();schedule();}}
  }
  async function recoverAll(activeOnly=false){
    sweep();publish();
    const captured=epoch,lifetime=readEpoch,keys=[...operations.values()].filter(operation=>!activeOnly||['accepted','running'].includes(operation.receipt.state)).map(operation=>operation.preflight_id);
    let next=0;
    await Promise.all(Array.from({length:Math.min(4,keys.length)},async()=>{while(captured===epoch&&lifetime===readEpoch&&next<keys.length)await recover(keys[next++]!);}));
  }
  function setOwner(owner:string,canMutate:boolean,retentionOwner=owner){
    if(state.owner===owner&&state.canMutate===canMutate)return;
    epoch++;reviewEpoch++;pendingReviewIntent=null;mutationToken++;stopRead();reviewTask.cancel();retireAvailability();
    if(storageOwner&&storageOwner!==retentionOwner)options.storage?.clear(storageOwner);
    storageOwner=retentionOwner;
    operations.clear();
    Object.assign(state,{owner,canMutate,intent:null,review:null,reviewError:null,submitting:false,
      recovering:false,operation:null,operationError:null});
    const legacy=canMutate&&storageOwner&&!options.storage?.loadAll?options.storage?.load(storageOwner):null;
    const saved=canMutate&&storageOwner?(options.storage?.loadAll?.(storageOwner)??(legacy?[legacy]:[])):[];
    for(const context of saved.slice(0,256))operations.set(context.preflight_id,{...structuredClone(context),receipt:{state:'unknown',retry_safe:false},recovering:false,submitting:false,error:null});
    publish();if(saved.length&&connected)void recoverAll();
  }
  async function begin(intent:CatalogInstallIntent,warning_operation_id?:string){
    if(!state.canMutate||state.submitting||catalogInstallBlocks([...operations.values()],intent))return;
    closeReview();pendingReviewIntent=structuredClone(intent);const captured=epoch,reviewLifetime=reviewEpoch;
    sweep();if(operations.size>=256){pendingReviewIntent=null;state.intent=structuredClone(intent);state.reviewError='MICELHUB_INSTALL_HISTORY_FULL';publish();return;}
    if(transport.inspect){const available=await inspectIntent(intent);if(epoch!==captured||reviewEpoch!==reviewLifetime||!available||available.action==='none'||catalogInstallBlocks([...operations.values()],intent,available.local)){if(reviewEpoch===reviewLifetime)pendingReviewIntent=null;return;}intent={...intent,mode:available.action};}
    if(epoch!==captured||reviewEpoch!==reviewLifetime)return;
    pendingReviewIntent=null;state.intent=structuredClone(intent);reviewWarning=warning_operation_id;publish();
    await reviewTask.run({intent:structuredClone(intent),owner:state.owner,epoch,warning:warning_operation_id});
  }
  async function confirm(acknowledgeWarning=false,acknowledgePolicy=false){
    const {review,intent}=state;
    if(!state.canMutate||state.submitting||reviewTask.pending||!review||!intent||catalogInstallBlocks([...operations.values()],intent)||review.expires_at<=now()||
      review.requires_warning_ack&&!acknowledgeWarning||!!review.install_policy_warning!==acknowledgePolicy)return;
    const owner=state.owner,captured=epoch,readLifetime=readEpoch,token=++mutationToken;
    // Publish busy before the first await, as the native mutation owner does.
    state.submitting=true;
    const operation:CatalogInstallOperation={intent:structuredClone(intent),preflight_id:review.preflight_id,receipt:{state:'unknown',retry_safe:false},recovering:false,submitting:true,error:null};
    operations.set(operation.preflight_id,operation);saveContext(operation);closeReview();
    try{
      const receipt=await transport.start(review.preflight_id,acknowledgeWarning,acknowledgePolicy);
      if(epoch!==captured||owner!==state.owner||token!==mutationToken)return;
      acceptReceipt(receipt,operation);
      if(receipt.state==='completed')afterCompleted(operation);
    }catch(error){
      if(epoch!==captured||owner!==state.owner||token!==mutationToken)return;
      // Lost HTTP response: recover by confirmation; never repeat POST install.
      if(error instanceof CatalogInstallAdmissionError){
        operation.receipt={state:'not_admitted',retry_safe:true,error_code:error.code};
        operation.terminalAt=now();options.storage?.remove?.(storageOwner,operation.preflight_id);operation.error=null;
      }else{operation.error=message(error);if(readEpoch===readLifetime)await recover(operation.preflight_id);}
    }finally{
      if(epoch===captured&&token===mutationToken){state.submitting=false;operation.submitting=false;publish();schedule();}
    }
  }
  return {store,setOwner,begin,confirm,closeReview,recover,
    async retryReview(){
      const intent=state.intent,warning=reviewWarning,captured=epoch;if(!intent)return;
      closeReview();pendingReviewIntent=intent;const lifetime=reviewEpoch;if(transport.inspect)await inspectIntent(intent,true);
      if(epoch===captured&&lifetime===reviewEpoch)await begin(intent,warning);
    },
    inspect:inspectIntent,
    selectionChanged(selection:CatalogInstallIntent|null){
      if(state.intent&&(!selection||!sameCatalogInstallArtifact(state.intent,selection)))closeReview();
      if(pendingReviewIntent&&(!selection||!sameCatalogInstallArtifact(pendingReviewIntent,selection)))closeReview();
      if(!selection){retireAvailability();publish();}else if(state.canMutate)void inspectIntent(selection);
    },
    connect(){connected++;if(connected===1&&operations.size)void recoverAll();return()=>{connected=Math.max(0,connected-1);if(!connected){stopRead();closeReview();retireAvailability();publish();}};},
    reviewPolicy(preflight_id=state.operation?.preflight_id){const op=preflight_id?operations.get(preflight_id):undefined;if(op&&'install_policy_warning'in op.receipt&&op.receipt.install_policy_warning&&'op_id'in op.receipt)
      return begin(op.intent,op.receipt.op_id);return Promise.resolve();},
  };
}
