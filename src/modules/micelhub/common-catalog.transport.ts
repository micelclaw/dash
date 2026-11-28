import { api } from '@/services/api';
import type { CommonCatalogTransport, CommonCatalogPage, CommonCatalogEntry, CommonCatalogCategorySource } from './common-catalog.types';

export const commonCatalogTransport:CommonCatalogTransport={
  async browse(query,signal){
    const {data}=await api.get<{data:CommonCatalogPage}>('/micelhub/catalog',{
      q:query.q,sources:query.sources.join(','),families:query.families?.join(','),categories:query.categories?.join(','),
      include_trending:query.includeTrending?'true':undefined,discovery:query.discovery,compatibility:query.compatibility,limit:query.limit??20,cursor:query.cursor,
      overview:!query.q.trim()&&query.discovery==='all'&&!query.categories?.length&&!query.families?.length&&query.compatibility==='all'?'true':undefined,
    },{signal,timeout:30_000});return data;
  },
  async categories(signal){
    const {data}=await api.get<{data:CommonCatalogCategorySource[]}>('/micelhub/catalog/categories',undefined,{signal});return data;
  },
  async detail(selection,signal){
    const {data}=await api.get<{data:CommonCatalogEntry}>('/micelhub/catalog/detail',{...selection},{signal,timeout:30_000});return data;
  },
};
