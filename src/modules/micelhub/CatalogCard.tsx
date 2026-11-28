/** Shared compact card geometry for Registry, Available and Installed. */
import type {CSSProperties,ReactNode} from 'react';
import type {CatalogView} from './AppCatalogPresentation';
import {cn} from '@/lib/utils';

export interface CatalogCardProps {
  name:string;appName:string;version?:string;entryId?:string;view:CatalogView;selected?:boolean;
  onOpen:()=>void;status:ReactNode;icon:ReactNode;level?:ReactNode;badges?:ReactNode;
  description:ReactNode;components?:ReactNode;metadata?:ReactNode;footer?:ReactNode;
  className?:string;list?:boolean;audit?:ReactNode;
}
export function CatalogCard({name,appName,version,entryId,view,selected,onOpen,status,icon,level,badges,description,components,metadata,footer,className,list,audit}:CatalogCardProps){
  if(list) return <article aria-label={name} data-app-name={appName} data-app-version={version} data-entry-id={entryId} data-catalog-view={view} data-catalog-card="compact"
    className="mb-2 grid min-w-0 gap-3 rounded-lg border border-[var(--border)] bg-[var(--card)] p-3.5 text-xs @min-[620px]:grid-cols-[minmax(0,1fr)_minmax(145px,0.65fr)_minmax(110px,max-content)]">
    <div className="min-w-0 space-y-2"><button type="button" aria-label={name} onClick={onOpen} className="flex w-full items-center gap-2 text-left">{status}{icon}<span className="min-w-0 flex-1 break-words text-sm font-semibold">{name}</span>{level}</button>
      <div className="text-[11px] text-[var(--text-muted)]">{metadata}</div>{badges}<p className="break-words text-[var(--text-dim)]">{description}</p></div>
    <div className="flex min-w-0 flex-col gap-2 @min-[620px]:border-l @min-[620px]:border-[var(--border)] @min-[620px]:pl-3">{components}{audit}</div>
    <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 @min-[620px]:flex-col @min-[620px]:items-end @min-[620px]:justify-start @min-[620px]:[&>span]:mr-0 @min-[620px]:[&>span]:flex-col">{footer}</div>
  </article>;
  return <article aria-label={name} data-app-name={appName} data-app-version={version} data-entry-id={entryId} data-catalog-view={view} data-catalog-card="shared"
    className={cn('group flex h-full min-w-0 flex-col rounded-[var(--radius-lg)] border bg-[var(--card)] transition-colors hover:border-[var(--border-hover)] focus-within:border-[var(--amber)]',className)}
    style={{borderColor:selected?'var(--amber)':'var(--border)'}}>
    <button type="button" onClick={onOpen} aria-label={name} aria-pressed={!!selected}
      className="mh-registry-main flex min-w-0 flex-1 flex-col gap-2.5 rounded-t-[var(--radius-lg)] p-3.5 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]">
      <span className="flex w-full min-w-0 items-center gap-2">{status}<span className="inline-flex shrink-0">{icon}</span><span className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--text)]" title={name}>{name}</span>{level}</span>
      {badges}
      <span className="mh-registry-description line-clamp-2 min-h-[2.8em] text-xs leading-[1.4] text-[var(--text-dim)]">{description}</span>
      {components}
      <span className="mt-auto flex w-full min-w-0 items-center gap-1.5 text-[11px] text-[var(--text-dim)]">{audit ? <span className="flex w-full flex-col gap-1">{metadata}{audit}</span> : metadata}</span>
    </button>
    {footer&&<div className="mh-registry-foot flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] px-3.5 py-2.5">{footer}</div>}
  </article>;
}
export const catalogGridColumns='repeat(auto-fill, minmax(min(100%,280px), 1fr))';
export const catalogAcquireActionStyle:CSSProperties={color:'var(--amber)',borderColor:'color-mix(in srgb, var(--amber) 32%, transparent)',background:'color-mix(in srgb, var(--amber) 8%, transparent)',borderRadius:'var(--radius-sm)'};
