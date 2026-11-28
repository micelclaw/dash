/**
 * OpenClaw 2026.11.7 / e31bbf056de321127988ec5c1a36ff1b59297de0.
 * plugin-discovery.ts:rankedOverviewShelf; catalog-results.tsx:GroupedCatalog/CatalogSection;
 * packages/plugin-package-contract/src/catalog-order.ts:comparePluginCatalogEntries.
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
import type {CommonCatalogEntry,CommonCatalogCategorySource,CommonCatalogSource} from './common-catalog.types';

/** Complete native comparison; projections below only adapt Micelhub field names. */
export function comparePluginCatalogEntries(
  left:{id:string;catalog:{packageName?:string;downloads?:number;categoryRanks?:Record<string,number>}},
  right:{id:string;catalog:{packageName?:string;downloads?:number;categoryRanks?:Record<string,number>}},
  category?:string|null,
):number{
  if(category){
    const leftRank=left.catalog.categoryRanks?.[category]??Number.MAX_SAFE_INTEGER;
    const rightRank=right.catalog.categoryRanks?.[category]??Number.MAX_SAFE_INTEGER;
    if(leftRank!==rightRank)return leftRank-rightRank;
  }
  const downloads=(right.catalog.downloads??0)-(left.catalog.downloads??0);
  const leftIdentity=left.catalog.packageName??left.id;
  const rightIdentity=right.catalog.packageName??right.id;
  return downloads||(leftIdentity<rightIdentity?-1:leftIdentity>rightIdentity?1:0);
}
const orderProjection=(entry:CommonCatalogEntry)=>({id:entry.entry_id,catalog:{packageName:entry.name,downloads:entry.catalog_order?.downloads,categoryRanks:entry.catalog_order?.category_ranks}});
const compare=(left:CommonCatalogEntry,right:CommonCatalogEntry,category?:string)=>comparePluginCatalogEntries(orderProjection(left),orderProjection(right),category);
const selections=(entry:CommonCatalogEntry)=>entry.discovery_selections??(entry.discovery?[entry.discovery]:[]);

/** rankedOverviewShelf: same provider membership/rank, with source qualification. */
export function rankedOverviewShelf(items:CommonCatalogEntry[],membership:'featured'|'trending',source:CommonCatalogSource){
  const rank=(entry:CommonCatalogEntry)=>selections(entry).find(value=>value.kind===membership&&value.source===source)?.rank??Number.MAX_SAFE_INTEGER;
  return items.filter(entry=>selections(entry).some(value=>value.kind===membership&&value.source===source))
    .sort((left,right)=>rank(left)-rank(right)).slice(0,8);
}
export interface CatalogSection {id:string;source:CommonCatalogSource;kind:'featured'|'trending'|'category'|'other';title?:string;category?:string;entries:CommonCatalogEntry[];}
/** GroupedCatalog/CatalogSection port, retaining Micelhub source attribution and fallback entries. */
export function groupedCatalogSections(items:CommonCatalogEntry[],categories:CommonCatalogCategorySource[]):CatalogSection[]{
  const result:CatalogSection[]=[];
  for(const source of ['micelclaw','clawhub','openclaw'] as const){
    for(const membership of ['featured','trending'] as const){
      const entries=rankedOverviewShelf(items,membership,source);
      if(entries.length)result.push({id:`${source}:${membership}`,source,kind:membership,entries});
    }
    const assigned=items.filter(entry=>entry.source_refs[0]?.source===source);
    const used=new Set<string>();
    if(source==='clawhub')for(const taxonomy of categories.filter(value=>value.status==='ok')){
      for(const category of [...taxonomy.categories].filter(value=>value.slug!=='other').sort((left,right)=>(left.order??Number.MAX_SAFE_INTEGER)-(right.order??Number.MAX_SAFE_INTEGER))){
        const entries=assigned.filter(entry=>(taxonomy.id==='clawhub-skills'?entry.family==='native-skill':entry.family==='native-plugin'||entry.family==='native-bundle')&&entry.categories.includes(category.slug)).sort((left,right)=>compare(left,right,category.slug));
        if(!entries.length)continue;
        entries.forEach(entry=>used.add(entry.entry_id));
        result.push({id:`${taxonomy.id}:${category.slug}`,source,kind:'category',title:category.label,category:`${taxonomy.id}:${category.slug}`,entries:entries.slice(0,8)});
      }
    }
    const promoted=new Set(result.filter(section=>section.source===source&&section.kind!=='category').flatMap(section=>section.entries.map(entry=>entry.entry_id)));
    const remaining=assigned.filter(entry=>!used.has(entry.entry_id)&&!promoted.has(entry.entry_id)).sort(compare);
    if(remaining.length)result.push({id:`${source}:other`,source,kind:'other',entries:remaining});
  }
  return result;
}
