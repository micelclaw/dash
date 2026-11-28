import type {CommonCatalogEntry,CommonCatalogSelection} from './common-catalog.types';
export type CatalogInstallAlternative=Pick<CommonCatalogEntry['alternatives'][number],'channel'|'package_ref'|'version'|'artifact_id'>;
export interface CatalogInstallIntent {selection:CommonCatalogSelection;alternative:CatalogInstallAlternative;mode:'install'|'update';title:string}
export interface CatalogInstallPolicyWarning {
  install_policy_code:'install_policy_warning_acknowledgement_required';target_name:string;target_type:'plugin';request_mode:'install'|'update';reason:string;
  findings?:Array<{rule_id:string;severity:'info'|'warn'|'critical';message:string;file?:string;line?:number;evidence?:string}>;
}
export interface CatalogInstallReview {
  preflight_id:string;expires_at:number;selection:CommonCatalogSelection;alternative:CatalogInstallAlternative;
  request:{source:'clawhub'|'npm';package_name?:string;spec?:string;version?:string;expected_integrity:string;mode:'install'|'update'};
  requires_warning_ack:boolean;install_policy_warning?:CatalogInstallPolicyWarning;
  security:CommonCatalogEntry['security'];components:CommonCatalogEntry['components'];compatibility:CommonCatalogEntry['compatibility'];
  local?:CatalogInstallAvailability['local'];
}
export interface CatalogInstallAvailability {
  selection:CommonCatalogSelection;alternative:CatalogInstallAlternative;action:'install'|'update'|'none';reason?:string;
  version_relation:'selected_newer'|'same'|'selected_older'|'unknown';selected_artifact:'same'|'different'|'unknown';
  local:{state:'unknown';reason:string}|{state:'present';plugin_id:string;version?:string;enabled:boolean;runtime_state?:string;package_refs?:string[];source:{kind:string;package_ref?:string;integrity?:string};management?:'channels'|'models'|'plugins';management_targets?:Array<{id:string;account?:string}>};
}
export interface CatalogInstallReceipt {
  op_id:string;preflight_id:string;selection:CommonCatalogSelection;
  state:'accepted'|'running'|'completed'|'failed'|'unknown';retry_safe:boolean;created_at:number;updated_at:number;
  error_code?:string;install_policy_warning?:CatalogInstallPolicyWarning;
  activities:Array<{activity_id:string;stage:'resolve'|'download'|'extract'|'files'|'dependencies'|'runtime';status:'started'|'completed'|'failed'}>;
  result?:{plugin_id:string;version?:string;selected_version?:string;restart_required:boolean;runtime_operation_id:string;generation:number};
}
export type CatalogInstallRead=CatalogInstallReceipt|{state:'unknown';retry_safe:false};
/** Explicit HTTP refusal before operation admission, distinct from a native receipt. */
export class CatalogInstallAdmissionError extends Error {constructor(readonly code:string){super(code);}}
export interface CatalogInstallTransport {
  inspect?(intent:CatalogInstallIntent,signal:AbortSignal):Promise<CatalogInstallAvailability>;
  prepare(intent:CatalogInstallIntent,signal:AbortSignal,warning_operation_id?:string):Promise<CatalogInstallReview>;
  start(preflight_id:string,acknowledge_warning:boolean,acknowledge_install_policy_warning:boolean):Promise<CatalogInstallReceipt>;
  read(query:{op_id?:string;preflight_id?:string},signal:AbortSignal):Promise<CatalogInstallRead>;
}
