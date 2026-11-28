/** Snake-case public Core DTO. It contains no inferred installation or authority. */
import type { CatalogComponentGroup, CatalogOrigin } from '@/types/catalog';
import type { PublicRegistryPackage } from '@/services/public-registry.service';

export type CommonCatalogSource='micelclaw'|'clawhub'|'openclaw';
export type CommonCatalogFamily='micelclaw-app'|'native-skill'|'native-plugin'|'native-bundle';
export type CommonCatalogIntent='all'|'featured'|'trending';
export interface CommonCatalogSelection {
  source:CommonCatalogSource;family:CommonCatalogFamily;name:string;owner?:string;version:string;
}
export interface CommonCatalogQuery {
  q:string;sources:CommonCatalogSource[];families?:CommonCatalogFamily[];categories?:string[];
  includeTrending?:boolean;discovery:CommonCatalogIntent;compatibility:'all'|'compatible';limit?:number;cursor?:string;
}
export interface CommonCatalogEntry {
  entry_id:string;family:CommonCatalogFamily;family_state?:'known'|'unknown';name:string;title:string;description?:string;version?:string;
  publisher?:{id:string;name?:string};source_refs:Array<{source:CommonCatalogSource;id:string;url:string}>;
  categories:string[];origin?:CatalogOrigin;icon_url?:string;owner_image_url?:string;app_level?:1|2|3;tier_required?:string;
  official?:{publisher:string;artifact_id:string;evidence:string};
  discovery?:{kind:'featured'|'trending';source:CommonCatalogSource;rank?:number};
  discovery_selections?:Array<NonNullable<CommonCatalogEntry['discovery']>>;
  catalog_order?:{downloads?:number;category_ranks?:Record<string,number>};
  components:Record<'capabilities'|'skills'|'tools'|'mcp_servers'|'ui_extensions',CatalogComponentGroup>;
  compatibility:{state:'unknown'|'compatible'|'incompatible'|'requirements_missing';reasons:string[];requirements?:Record<string,unknown>};
  local_state:{visibility:'unknown'};
  alternatives:Array<{channel:'micelclaw'|'clawhub'|'npm';package_ref:string;version?:string;artifact_id?:string;integrity?:string;support:'existing-writer'|'unverified'}>;
  security:{state:'unknown'|'available'|'unavailable'|'mismatch';provider?:string;artifact_id?:string;verdict?:string;has_warnings?:boolean;report?:Record<string,unknown>;error_code?:string};
  release?:{published_at?:string;changelog?:string;readme?:string;files?:Array<{path:string;sha256?:string;size?:number}>;
    documents?:Record<string,{state:'available'|'unavailable';content?:string;error_code?:string}>;
    card?:{state:'available'|'unavailable';content?:string;error_code?:string;content_sha256?:string}};
  versions?:Array<{version:string;changelog?:string}>;versions_partial?:boolean;
  native?:{registry?:PublicRegistryPackage;[key:string]:unknown};
}
export interface CommonCatalogSourceState {
  id:string;source:CommonCatalogSource;status:'ok'|'error'|'unsupported';exhausted:boolean;cursor?:string;
  error?:{code:string;status?:number;retry_after?:string};
}
export interface CommonCatalogPage {
  entries:CommonCatalogEntry[];sources:CommonCatalogSourceState[];next_cursor?:string;
  categories?:CommonCatalogCategorySource[];
  compatibility_context:{state:'known'|'unknown';gateway_version?:string;checked_at:string;reason?:string};
  inventory:{state:'not_requested'};
}
export interface CommonCatalogCategorySource {
  id:string;source:'clawhub'|'micelclaw';status:'ok'|'error';categories:Array<{slug:string;label:string;description?:string;icon?:string;order?:number;pinnedPackages?:string[]}>;
  error?:{code:string};
}
export interface CommonCatalogTransport {
  browse(query:CommonCatalogQuery,signal:AbortSignal):Promise<CommonCatalogPage>;
  categories(signal:AbortSignal):Promise<CommonCatalogCategorySource[]>;
  detail(selection:CommonCatalogSelection,signal:AbortSignal):Promise<CommonCatalogEntry>;
}
