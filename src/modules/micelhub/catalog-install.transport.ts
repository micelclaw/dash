import {api,ApiError} from '@/services/api';
import type {CatalogInstallTransport,CatalogInstallReview,CatalogInstallReceipt,CatalogInstallRead,CatalogInstallAvailability} from './catalog-install.types';
import {CatalogInstallAdmissionError} from './catalog-install.types';
const beforeAdmission=new Set(['VALIDATION_ERROR','UNAUTHORIZED','FORBIDDEN','MICELHUB_INSTALL_CONFIRMATION_UNAVAILABLE',
  'MICELHUB_INSTALL_AUTHORITY_CHANGED','MICELHUB_INSTALL_CONFIRMATION_EXPIRED','MICELHUB_INSTALL_WARNING_ACK_REQUIRED',
  'MICELHUB_INSTALL_POLICY_ACK_REQUIRED','MICELHUB_INSTALL_OPERATION_PENDING']);
export const catalogInstallTransport:CatalogInstallTransport={
  async inspect(intent,signal){const {selection,alternative,mode}=intent;
    const {data}=await api.post<{data:CatalogInstallAvailability}>('/micelhub/install/inspect',{selection,alternative,mode},{signal,timeout:55_000});return data;},
  async prepare(intent,signal,warning_operation_id){const {selection,alternative,mode}=intent;
    const {data}=await api.post<{data:CatalogInstallReview}>('/micelhub/install/preflight',{selection,alternative,mode,warning_operation_id},{signal,timeout:55_000});return data;},
  async start(preflight_id,acknowledge_warning,acknowledge_install_policy_warning){
    try{const {data}=await api.post<{data:CatalogInstallReceipt}>('/micelhub/install/operations',
      {preflight_id,acknowledge_warning,acknowledge_install_policy_warning},{timeout:30_000});return data;}
    catch(error){if(error instanceof ApiError&&[400,401,403,409].includes(error.status??0)&&beforeAdmission.has(error.code))
      throw new CatalogInstallAdmissionError(error.code);throw error;}},
  async read(query,signal){const {data}=await api.get<{data:CatalogInstallRead}>('/micelhub/install/operations',query,{signal,timeout:15_000});return data;},
};
