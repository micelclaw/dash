import {api} from './api';
import type {InstalledApp,InstallPayload} from '@/types/apps';

export interface RegistryPackage {
  name:string;version:string;description?:string;level?:string;claw_file?:string;manifest?:Record<string,unknown>;
  sha256?:string;acquisition?:'imported'|'downloaded';
  installed?:{id:string;version:string;status:string;source:string;updated_at:string}|null;
  version_relation?:'not_installed'|'same'|'selected_newer'|'selected_older'|'unknown';
  update_blocked_reason?:'level_change';
}
export interface PublicRegistryPackage {
  name:string;version:string;display_name:string;description:string;app_level:1|2|3;license:string;keywords:string[];
  repository:{url:string;revision:string};
  package:{url:string;sha256:string;bytes:number};source:{url:string;sha256:string;bytes:number};
  author?:string;origin?:'Micelclaw'|'OpenClaw'|'Tuya'|'Community';
  tier_required?:'free'|'pro'|'plus';icon?:string;icon_kind?:'emoji'|'lucide';color?:string;tags?:string[];
}
export interface RegistryDownloadProgress {
  name:string;version:string;phase:'downloading'|'checking'|'ready'|'failed';
  received_bytes:number;total_bytes:number;error_code?:string;
}
export function registryInstallConfirmation(app:RegistryPackage):NonNullable<InstallPayload['registry_confirmation']>|null {
  if(!app.claw_file||!app.sha256||!/^[a-f0-9]{64}$/.test(app.sha256)||app.installed===undefined||app.update_blocked_reason)return null;
  const installed=app.installed;
  if(installed&&installed.source!=='registry')return null;
  const mode=installed&&app.version_relation==='selected_newer'&&['active','available','disabled'].includes(installed.status)?'update':
    !installed||installed.version===app.version&&['available','disabled'].includes(installed.status)?'install':null;
  return mode?{version:app.version,sha256:app.sha256,mode,installed:structuredClone(installed)}:null;
}
export async function listLocalRegistry(signal?:AbortSignal){return (await api.get<{data:RegistryPackage[]}>('/apps/registry',undefined,{signal})).data;}
export async function listPublicRegistry(refresh=false){return (await api.get<{data:{schema_version:1;packages:PublicRegistryPackage[]}}>('/apps/registry/public',{refresh:refresh?'1':undefined})).data.packages;}
export async function downloadRegistryPackage(app:PublicRegistryPackage){return (await api.post<{data:RegistryPackage}>('/apps/registry/download',{name:app.name,version:app.version},{timeout:240_000})).data;}
export async function getRegistryDownloadProgress(app:Pick<PublicRegistryPackage,'name'|'version'>){
  return (await api.get<{data:RegistryDownloadProgress|null}>('/apps/registry/download-progress',{name:app.name,version:app.version})).data;
}
export async function removeRegistryDownload(app:RegistryPackage){
  if(!app.claw_file||!app.sha256)throw Error('An exact downloaded archive is required.');
  await api.post('/apps/registry/remove-download',{name:app.name,version:app.version,sha256:app.sha256,file:app.claw_file.split('/').pop()});
}
export async function importRegistryPackage(file:File){
  const form=new FormData();form.append('file',file);
  return api.upload('/apps/registry/import',form,'POST',{timeout:120_000});
}

export type RegistryDisplayState='public'|'downloaded'|'installed'|'update_available'|'inactive';
export function registryDisplayState(app:RegistryPackage,installed:InstalledApp[]):RegistryDisplayState{
  const actual=installed.find(row=>row.app_name===app.name&&row.status!=='archived');
  if(actual?.status==='active'&&actual.version===app.version)return 'installed';
  if(actual?.status==='active'&&app.version_relation==='selected_newer')return 'update_available';
  if(actual&&actual.version===app.version)return 'inactive';
  return app.claw_file?'downloaded':'public';
}
