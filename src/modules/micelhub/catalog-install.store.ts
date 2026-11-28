import {useAuthStore} from '@/stores/auth.store';
import {commonCatalogController} from './common-catalog.store';
import {createCatalogInstallController} from './catalog-install.controller';
import {catalogInstallTransport} from './catalog-install.transport';
import type {CatalogInstallIntent} from './catalog-install.types';
import {createCatalogInstallStorage} from './catalog-install.storage';
const storage=(()=>{try{return createCatalogInstallStorage(window.sessionStorage);}catch{return undefined;}})();
export const catalogInstallController=createCatalogInstallController(catalogInstallTransport,{storage,onCompleted:()=>commonCatalogController.refresh()});
const updateOwner=()=>{const state=useAuthStore.getState();catalogInstallController.setOwner(
  `${state.user?.id??''}:${state.sessionGeneration}:${state.user?.role??''}`,['owner','admin'].includes(state.user?.role??''),
  state.user?.id?`${state.user.id}:${state.user.role}`:'');};
updateOwner();useAuthStore.subscribe(updateOwner);
commonCatalogController.store.subscribe(state=>{
  const detail=state.detail,entry=detail?.data,alternative=entry?.alternatives[detail?.alternative??0];
  const current:CatalogInstallIntent|null=detail?.selection&&alternative&&entry&&['native-plugin','native-bundle'].includes(entry.family)&&entry.family_state!=='unknown'?{selection:detail.selection,
    alternative:{channel:alternative.channel,package_ref:alternative.package_ref,version:alternative.version,artifact_id:alternative.artifact_id},mode:'install',title:entry.title}:null;
  catalogInstallController.selectionChanged(current);
});
