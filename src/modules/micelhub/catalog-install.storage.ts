/** Bounded tab-local recovery references; no credentials, review or audit payload. */
import type {CatalogInstallStorage,CatalogInstallSavedContext} from './catalog-install.controller';
const key='micelhub-native-operations-v2',legacyKey='micelhub-native-operation-v1',maxBytes=3*1024*1024;
type Row={context:CatalogInstallSavedContext;terminal_at?:number};
type Saved={owner:string;contexts:Row[]};
function context(value:unknown):value is CatalogInstallSavedContext {
  if(!value||typeof value!=='object')return false;
  const v=value as CatalogInstallSavedContext,i=v.intent,s=i?.selection,a=i?.alternative;
  return typeof v.preflight_id==='string'&&v.preflight_id.length>0&&v.preflight_id.length<=100&&
    (v.op_id===undefined||typeof v.op_id==='string'&&v.op_id.length>0&&v.op_id.length<=100)&&
    !!i&&['install','update'].includes(i.mode)&&typeof i.title==='string'&&i.title.length<=8192&&
    !!s&&['clawhub','openclaw'].includes(s.source)&&['native-plugin','native-bundle'].includes(s.family)&&
    (s.owner===undefined||typeof s.owner==='string'&&s.owner.length<=214)&&
    typeof s.name==='string'&&s.name.length>0&&s.name.length<=214&&typeof s.version==='string'&&s.version.length>0&&s.version.length<=128&&
    !!a&&['clawhub','npm'].includes(a.channel)&&typeof a.package_ref==='string'&&a.package_ref.length>0&&a.package_ref.length<=214&&
    a.version===s.version&&(a.artifact_id===undefined||typeof a.artifact_id==='string'&&a.artifact_id.length<=200);
}
function reference(value:CatalogInstallSavedContext):CatalogInstallSavedContext {
  const {selection:s,alternative:a,mode,title}=value.intent;
  return {preflight_id:value.preflight_id,...(value.op_id?{op_id:value.op_id}:{}),intent:{title,mode,
    selection:{source:s.source,family:s.family,name:s.name,version:s.version,...(s.owner?{owner:s.owner}:{})},
    alternative:{channel:a.channel,package_ref:a.package_ref,version:a.version,...(a.artifact_id?{artifact_id:a.artifact_id}:{})}}};
}
export function createCatalogInstallStorage(storage:Pick<Storage,'getItem'|'setItem'|'removeItem'>,now=Date.now):CatalogInstallStorage {
  function persist(saved:Saved){
    const raw=JSON.stringify(saved);if(raw.length>maxBytes)throw new Error('Recovery storage limit');
    if(saved.contexts.length)storage.setItem(key,raw);else storage.removeItem(key);
    // Do not discard the previous reference when writing its replacement failed.
    storage.removeItem(legacyKey);
  }
  function read():Saved|null {try{
    const raw=storage.getItem(key),legacy=raw===null,encoded=legacy?storage.getItem(legacyKey):raw;
    if(!encoded||encoded.length>(legacy?32768:maxBytes))return null;
    const value=JSON.parse(encoded);
    if(!value||typeof value.owner!=='string'||value.owner.length>512)return null;
    const candidates:unknown[]=legacy?[{context:value.context,terminal_at:value.terminal_at}]:value.contexts;
    if(!Array.isArray(candidates)||candidates.length>256)return null;
    const rows:Row[]=[],ids=new Set<string>();
    for(const candidate of candidates){
      const row=candidate as Row;
      if(!row||!context(row.context)||ids.has(row.context.preflight_id))return null;
      ids.add(row.context.preflight_id);
      if(row.terminal_at!==undefined){
        if(typeof row.terminal_at!=='number'||!Number.isFinite(row.terminal_at))return null;
        if(now()-row.terminal_at>=1_800_000)continue;
      }
      rows.push({context:reference(row.context),...(row.terminal_at!==undefined?{terminal_at:row.terminal_at}:{})});
    }
    const saved={owner:value.owner,contexts:rows};
    if(legacy||rows.length!==candidates.length){try{persist(saved);}catch{/* Keep readable references when storage is unavailable. */}}
    return saved;
  }catch{return null;}}
  const loadAll=(owner:string)=>{const saved=read();return saved?.owner===owner?saved.contexts.map(row=>structuredClone(row.context)):[];};
  return {loadAll,load:owner=>{const rows=loadAll(owner);return rows[rows.length-1]??null;},
    save(owner,saved,terminal){try{
      if(!context(saved))return;
      const previous=read(),rows=previous?.owner===owner?previous.contexts:[],index=rows.findIndex(row=>row.context.preflight_id===saved.preflight_id);
      if(index<0&&rows.length>=256)return;
      const row:Row={context:reference(saved),...(terminal?{terminal_at:index>=0?rows[index]!.terminal_at??now():now()}:{})};
      if(index>=0)rows[index]=row;else rows.push(row);
      persist({owner,contexts:rows});
    }catch{/* Storage can be disabled; in-memory recovery remains available. */}},
    remove(owner,id){try{const saved=read();if(saved?.owner===owner)persist({...saved,contexts:saved.contexts.filter(row=>row.context.preflight_id!==id)});}catch{/* storage retired */}},
    clear(owner){try{if(read()?.owner===owner){storage.removeItem(key);storage.removeItem(legacyKey);}}catch{/* storage retired */}}};
}
