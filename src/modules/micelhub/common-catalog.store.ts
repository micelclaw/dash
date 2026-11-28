import { useAuthStore } from '@/stores/auth.store';
import { createCommonCatalogController } from './common-catalog.controller';
import { commonCatalogTransport } from './common-catalog.transport';

export const commonCatalogController=createCommonCatalogController(commonCatalogTransport);
const principal=()=>{const state=useAuthStore.getState();return `${state.user?.id??''}:${state.sessionGeneration}:${state.user?.role??''}`;};
commonCatalogController.setOwner(principal());
// Identity invalidation is synchronous, rather than waiting for a component effect.
useAuthStore.subscribe(()=>{const owner=principal();if(commonCatalogController.store.getState().owner!==owner)commonCatalogController.setOwner(owner);});
