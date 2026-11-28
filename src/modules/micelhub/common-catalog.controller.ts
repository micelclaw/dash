/**
 * Pure helpers from OpenClaw 2026.11.7, e31bbf056de321127988ec5c1a36ff1b59297de0,
 * ui/src/pages/plugins/plugin-discovery.ts and plugins-detail-reads.ts.
 * Solid publication/cleanup is adapted to a Zustand owner; transport/facets are Micelhub extensions.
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
import { createStore } from 'zustand/vanilla';
import { createPageRequest } from './catalog-page-request';
import type {
  CommonCatalogEntry, CommonCatalogPage, CommonCatalogQuery, CommonCatalogTransport,
  CommonCatalogSource, CommonCatalogFamily, CommonCatalogIntent, CommonCatalogSelection, CommonCatalogCategorySource,
} from './common-catalog.types';

const errorMessage=(error:unknown)=>error instanceof Error?error.message:String(error);
const initialQuery=():CommonCatalogQuery=>({q:'',sources:['micelclaw','clawhub','openclaw'],discovery:'all',compatibility:'all',limit:20});
const selectionKey=(query:CommonCatalogQuery)=>JSON.stringify({...query,cursor:undefined,sources:[...query.sources].sort(),families:query.families?[...query.families].sort():undefined,categories:query.categories?[...query.categories].sort():undefined});
export interface CommonCatalogDetailState {
  summary:CommonCatalogEntry;selection:CommonCatalogSelection|null;data:CommonCatalogEntry|null;
  error:string|null;alternative:number;
  knownVersions:string[];
}
export interface CommonCatalogState {
  owner:string;query:CommonCatalogQuery;result:CommonCatalogPage|null;hasCurrentResult:boolean;
  categories:CommonCatalogCategorySource[];categoriesError:string|null;
  error:string|null;loadMoreError:string|null;detail:CommonCatalogDetailState|null;
  loading:boolean;loadingMore:boolean;loadingCategories:boolean;loadingDetail:boolean;
  display:{origins:string[];levels:number[];tiers:string[];official:boolean;featured:boolean;trending:boolean};
}
const initialDisplay=()=>({origins:['Micelclaw','OpenClaw','Community'],levels:[] as number[],tiers:[] as string[],official:false,featured:false,trending:false});
type DetailRequest={selection:CommonCatalogSelection;expected?:CommonCatalogEntry['alternatives'][number];resolveFamily:boolean};

/** Pinned request/selection/debounce/cursor lifetimes, extended for Micelhub sources. */
export function createCommonCatalogController(transport:CommonCatalogTransport){
  let connected=false,committedQuery='',resultSelection:string|null=null;
  let categoriesReady=false,categoriesStarted=false;
  const pages=new Map<string,{page:CommonCatalogPage;at:number;scrollTop:number;pageCount:number}>();
  function remember(selection:string,page:CommonCatalogPage,pageCount:number){
    const scrollTop=pages.get(selection)?.scrollTop??0;
    pages.delete(selection);
    if(page.sources.some(source=>source.status==='error'))return;
    if(pages.size>=6)pages.delete(pages.keys().next().value!);
    pages.set(selection,{page,at:Date.now(),scrollTop,pageCount});
  }
  let search:ReturnType<typeof setTimeout>|null=null;
  const state:CommonCatalogState={owner:'',query:initialQuery(),result:null,hasCurrentResult:false,categories:[],categoriesError:null,
    error:null,loadMoreError:null,detail:null,loading:false,loadingMore:false,loadingCategories:false,loadingDetail:false,display:initialDisplay()};
  const snapshot=():CommonCatalogState=>({...state,query:{...state.query},hasCurrentResult:!!state.result&&resultSelection===currentKey(),
    loading:search!==null||browseTask.pending,loadingMore:moreTask.pending,loadingCategories:categoriesTask.pending,loadingDetail:detailTask.pending});
  function currentQuery():CommonCatalogQuery{return {...state.query,q:committedQuery,cursor:undefined};}
  function currentKey(){return selectionKey({...state.query,q:state.query.q.trim()});}
  function publish(){store.setState(snapshot(),true);}
  function cancelSearch(){if(search!==null)clearTimeout(search);search=null;}
  function mergeCategories(incoming:CommonCatalogCategorySource[]){
    const merged=new Map(state.categories.map(source=>[source.id,source]));
    for(const source of incoming)if(source.status==='ok'||merged.get(source.id)?.status!=='ok')merged.set(source.id,source);
    state.categories=[...merged.values()];
    categoriesReady=['micelclaw','clawhub-skills','clawhub-plugins'].every(id=>merged.get(id)?.status==='ok');
    state.categoriesError=state.categories.some(source=>source.status==='error')?'MICELHUB_CATEGORIES_UNAVAILABLE':null;
  }
  function applyPage(value:{page:CommonCatalogPage;selection:string;pageCount:number}){
    state.result=value.page;resultSelection=value.selection;state.error=null;state.loadMoreError=null;
    if(value.page.categories?.length)mergeCategories(value.page.categories);
    remember(value.selection,value.page,value.pageCount);
  }
  function mergePage(previous:CommonCatalogPage,page:CommonCatalogPage){
    const entries=new Map(previous.entries.map(entry=>[entry.entry_id,entry]));
    for(const entry of page.entries)entries.set(entry.entry_id,entry);
    return {...page,entries:[...entries.values()]};
  }
  const browseTask=createPageRequest(publish,{
    task:async(query:CommonCatalogQuery,{signal})=>{
      const selection=selectionKey(query),previousCount=pages.get(selection)?.pageCount??1;
      let page=await transport.browse(query,signal),pageCount=1;
      while(page.next_cursor&&pageCount<previousCount&&!page.sources.some(source=>source.status==='error')){
        page=mergePage(page,await transport.browse({...query,cursor:page.next_cursor},signal));
        pageCount++;
      }
      return {page,selection,pageCount};
    },
    onComplete:applyPage,onError:error=>{state.error=errorMessage(error);},
  });
  const moreTask=createPageRequest(publish,{
    task:async(query:CommonCatalogQuery,{signal})=>({page:await transport.browse(query,signal),requestedCursor:query.cursor,selection:selectionKey(query)}),
    onComplete:value=>{
      if(!state.result||state.result.next_cursor!==value.requestedCursor||value.selection!==currentKey())return;
      // The Core's artifact identity reconciles source pages; later projections
      // replace placeholders, exactly as the native discovery owner does.
      state.result=mergePage(state.result,value.page);state.loadMoreError=null;
      remember(value.selection,state.result,(pages.get(value.selection)?.pageCount??1)+1);
    },onError:error=>{state.loadMoreError=errorMessage(error);},
  });
  const categoriesTask=createPageRequest(publish,{
    task:(_arg:undefined,{signal})=>transport.categories(signal),
    onComplete:mergeCategories,
    onError:error=>{if(!categoriesReady)state.categoriesError=errorMessage(error);},
  });
  const detailTask=createPageRequest(publish,{
    task:async(request:DetailRequest,{signal})=>({request,value:await transport.detail(request.selection,signal)}),
    onComplete:({value,request})=>{
      if(!state.detail)return;
      const {selection,expected}=request;
      const alternative=expected?value.alternatives.findIndex(item=>item.channel===expected.channel&&item.package_ref===expected.package_ref&&item.version===expected.version&&
        (!expected.artifact_id||item.artifact_id===expected.artifact_id)&&(!expected.integrity||!!expected.artifact_id||item.integrity===expected.integrity)):0;
      const family=value.family===selection.family||request.resolveFamily&&['native-plugin','native-bundle'].includes(value.family);
      const identity=value.name===selection.name||selection.source==='openclaw'&&value.name===expected?.package_ref;
      if(!family||!identity||value.version!==selection.version||selection.owner&&value.publisher?.id!==selection.owner||alternative<0){
        state.detail={...state.detail,data:null,error:'MICELHUB_SELECTION_CHANGED'};return;
      }
      if(state.result && expected?.artifact_id && expected.artifact_id===value.alternatives[alternative]?.artifact_id){
        state.result={...state.result,entries:state.result.entries.map(row=>
          row.entry_id===state.detail!.summary.entry_id && row.version===selection.version && row.alternatives[0]?.artifact_id===expected.artifact_id
            ? {...row,components:value.components} : row)};
      }
      state.detail={...state.detail,data:value,error:null,alternative,knownVersions:[...new Set([...(value.versions??[]).map(item=>item.version),...(value.version?[value.version]:[])])]};
    },
    onError:error=>{if(state.detail)state.detail={...state.detail,error:errorMessage(error)};},
  });
  const store=createStore<CommonCatalogState>(()=>snapshot());
  function detailRequest(detail:CommonCatalogDetailState):DetailRequest|null{
    if(!detail.selection)return null;
    const value=detail.data??detail.summary;
    const current=value.alternatives[detail.data?detail.alternative:0];
    const expected=current?{...current,version:detail.selection.version,
      ...(current.version!==detail.selection.version?{artifact_id:undefined,integrity:undefined}:{})}:undefined;
    return {selection:detail.selection,expected,resolveFamily:detail.summary.family_state==='unknown'&&detail.selection.source==='openclaw'};
  }
  function disconnect(){connected=false;categoriesStarted=false;cancelSearch();browseTask.cancel();moreTask.cancel();categoriesTask.cancel();detailTask.cancel();publish();}
  function setOwner(owner:string){
    if(state.owner===owner)return;
    disconnect();pages.clear();categoriesReady=false;categoriesStarted=false;committedQuery='';resultSelection=null;
    Object.assign(state,{owner,query:initialQuery(),result:null,categories:[],categoriesError:null,error:null,loadMoreError:null,detail:null,display:initialDisplay()});publish();
  }
  async function loadSelection(){
    if(!connected)return;
    state.error=null;state.loadMoreError=null;moreTask.reset();
    const query=currentQuery(),selection=selectionKey(query);
    if(!query.sources.length){browseTask.reset();state.result=null;resultSelection=null;publish();return;}
    const saved=pages.get(selection);
    if(saved){
      browseTask.reset();state.result=saved.page;resultSelection=selection;publish();
      if(Date.now()-saved.at<60_000)return;
    }
    await browseTask.run(query);
  }
  async function ensureCategories(retry=false){
    if(categoriesReady||(categoriesStarted&&(categoriesTask.pending||!retry)))return;
    categoriesStarted=true;state.categoriesError=null;await categoriesTask.run(undefined);
  }
  function updateQuery(q:string){
    const previous=state.query.q.trim(),next=q.trim();
    state.query={...state.query,q};cancelSearch();
    if(next===committedQuery&&(previous===next||resultSelection===currentKey())){publish();return;}
    // Retire pending incremental/selection reads as soon as input changes.
    moreTask.cancel();browseTask.cancel();
    if(!next){committedQuery='';void loadSelection();publish();return;}
    search=setTimeout(()=>{search=null;committedQuery=next;void loadSelection();},250);publish();
  }
  function change(patch:Partial<CommonCatalogQuery>){
    cancelSearch();state.query={...state.query,...patch,cursor:undefined};committedQuery=state.query.q.trim();
    void loadSelection();publish();
  }
  async function open(entry:CommonCatalogEntry,selectedVersion=entry.version){
    detailTask.cancel();
    const previous=state.detail;
    const nativeSource=entry.family==='micelclaw-app'?'micelclaw':selectedVersion!==entry.version&&entry.alternatives.some(alternative=>alternative.channel==='clawhub')?'clawhub':entry.source_refs[0]?.source;
    const selection:CommonCatalogSelection|null=selectedVersion&&nativeSource?{source:nativeSource,family:entry.family,name:entry.name,
      owner:entry.family==='native-skill'?entry.publisher?.id:undefined,version:selectedVersion}:null;
    const same=previous?.summary.entry_id===entry.entry_id&&previous?.selection&&selection&&JSON.stringify(previous.selection)===JSON.stringify(selection);
    state.detail={summary:entry,selection,data:same?previous.data:null,error:selection?null:'MICELHUB_VERSION_UNAVAILABLE',alternative:0,
      knownVersions:[...new Set([...(previous?.summary.name===entry.name&&previous.summary.family===entry.family&&previous.summary.publisher?.id===entry.publisher?.id?previous.knownVersions:[]),...(entry.versions??[]).map(item=>item.version),...(selectedVersion?[selectedVersion]:[])])]};publish();
    const request=detailRequest(state.detail);if(request&&connected)await detailTask.run(request);
  }
  return {
    store,setOwner,
    scrollPosition(owner:string,query:CommonCatalogQuery,top?:number){
      const saved=owner===state.owner?pages.get(selectionKey({...query,q:query.q.trim()})):undefined;
      if(saved&&top!==undefined)saved.scrollTop=top;
      return saved?.scrollTop??0;
    },
    connect(owner:string){setOwner(owner);connected=true;committedQuery=state.query.q.trim();void loadSelection();void ensureCategories();
      const request=state.detail&&detailRequest(state.detail);if(request)void detailTask.run(request);},
    disconnect,
    refresh:async()=>{pages.clear();cancelSearch();committedQuery=state.query.q.trim();await loadSelection();},
    loadMore:async()=>{
      const cursor=state.result?.next_cursor;if(!connected||!cursor||moreTask.pending||browseTask.pending||search!==null||resultSelection!==currentKey())return;
      state.loadMoreError=null;await moreTask.run({...currentQuery(),cursor});
    },
    ensureCategories,updateQuery,
    selectIntent:(intent:CommonCatalogIntent,includeTrending=false)=>change({discovery:intent,includeTrending}),
    selectSection:(source:CommonCatalogSource,intent:CommonCatalogIntent,category?:string)=>change({q:'',sources:[source],discovery:intent,categories:category?[category]:undefined}),
    selectCategories:(categories:string[])=>change({categories:categories.length?[...categories].sort():undefined}),
    selectSources:(sources:CommonCatalogSource[])=>change({sources}),
    selectFamilies:(families:CommonCatalogFamily[])=>change({families:families.length?families:undefined}),
    updateDisplay:(patch:Partial<CommonCatalogState['display']>)=>{state.display={...state.display,...patch};publish();},
    setCompatible:(enabled:boolean)=>change({compatibility:enabled?'compatible':'all'}),
    open,
    retryDetail:async()=>{const request=state.detail&&detailRequest(state.detail);if(request&&state.detail){state.detail={...state.detail,error:null};await detailTask.run(request);}},
    selectVersion:(version:string)=>{const entry=state.detail?.data??state.detail?.summary;if(entry)void open(entry,version);},
    selectAlternative:(alternative:number)=>{if(state.detail?.data&&state.detail.data.alternatives[alternative]){state.detail={...state.detail,alternative};publish();}},
    closeDetail:()=>{detailTask.reset();state.detail=null;publish();},
    /** Identity/reconnection owners retire every read before dropping accepted data. */
    invalidate:()=>{const owner=state.owner;state.owner='';setOwner(owner);},
  };
}
