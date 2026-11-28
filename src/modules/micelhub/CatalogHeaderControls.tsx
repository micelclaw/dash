/** Shared Micelhub header controls extracted unchanged from Available. */
import type {Ref,ReactNode} from 'react';
import {Search,X,LayoutGrid,List} from 'lucide-react';
import {useI18n} from '@/i18n';

// Origin tag colors (quién hizo la app). Micelclaw = cian (oficial), OpenClaw = granate
// (de serie), Community = slate (comunidad y aplicaciones propias).
export const ORIGIN_COLORS: Record<string, { bg: string; border: string; text: string }> = {
  Micelclaw: { bg: '#06b6d412', border: '#06b6d430', text: '#06b6d4' },
  OpenClaw:  { bg: '#9f123912', border: '#9f123930', text: '#9f1239' },
  Community: { bg: '#64748b12', border: '#64748b30', text: '#64748b' },
};

// Level tag colors
const LEVEL_COLORS: Record<string, { bg: string; border: string; text: string }> = {
  L1: { bg: '#64748b18', border: '#64748b40', text: 'var(--text-dim)' },
  L2: { bg: '#3b82f618', border: '#3b82f640', text: '#3b82f6' },
  L3: { bg: '#a855f718', border: '#a855f740', text: '#a855f7' },
};

// Tier (plan) tag colors — orden Free · Pro · Plus.
const TIER_COLORS: Record<string, { bg: string; border: string; text: string }> = {
  Free:    { bg: '#22c55e12', border: '#22c55e30', text: '#22c55e' },
  Pro:     { bg: '#d4a01712', border: '#d4a01730', text: 'var(--amber)' },
  Plus:    { bg: '#3b82f612', border: '#3b82f630', text: '#3b82f6' },
};

// Official requires publisher evidence; Featured retains its catalogue attribution.
export const DISTINTIVO_COLORS: Record<string, { bg: string; border: string; text: string }> = {
  Official: { bg: '#3b82f612', border: '#3b82f630', text: '#3b82f6' },
  Featured: { bg: '#f59e0b12', border: '#f59e0b30', text: '#f59e0b' },
};

export function TagButton({ label, compactLabel, active, colors, onClick, ariaLabel }: {
  ariaLabel?:string;
  label: string;
  compactLabel?:string;
  active: boolean;
  colors: { bg: string; border: string; text: string };
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      aria-label={ariaLabel}
      style={{
        padding: '3px 7px',
        fontSize: '0.6875rem',
        fontWeight: active ? 600 : 400,
        background: active ? colors.bg : 'transparent',
        border: `1px solid ${active ? colors.border : 'var(--border)'}`,
        borderRadius: 'var(--radius-sm)',
        color: active ? colors.text : 'var(--text-muted)',
        cursor: 'pointer',
        fontFamily: 'var(--font-sans)',
        transition: 'var(--transition-fast)',
      }}
    >
      {compactLabel?<><span className="sm:hidden">{compactLabel}</span><span className="hidden sm:inline">{label}</span></>:label}
    </button>
  );
}

export interface CatalogHeaderFilters {origins:string[];levels:string[];tiers:string[];distinctions:string[];}
export function CatalogSearch({value,onChange,inputRef}:{value:string;onChange:(value:string)=>void;inputRef?:Ref<HTMLInputElement>}){
  const {t}=useI18n();
  return <div className="micelhub-search flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3 focus-within:border-[var(--amber)]">
    <Search size={16} className="shrink-0 text-[var(--text-dim)]"/>
    <input ref={inputRef} type="search" aria-label={t('micelhub.search')} value={value} onChange={event=>onChange(event.target.value)} placeholder={t('micelhub.search')}
      className="h-9 min-w-0 flex-1 border-0 bg-transparent text-sm text-[var(--text)] outline-none [&::-webkit-search-cancel-button]:hidden"/>
    {value&&<button type="button" aria-label={t('micelhub.clearSearch')} onClick={()=>onChange('')} className="rounded p-1 text-[var(--text-dim)] hover:text-[var(--text)]"><X size={14}/></button>}
  </div>;
}
export function CatalogTagFilters({filters,onToggle}:{filters:CatalogHeaderFilters;onToggle:(group:keyof CatalogHeaderFilters,value:string)=>void}){
  const {t}=useI18n();
  const groups=[
    ['origins',['Micelclaw','OpenClaw','ClawHub']],
    ['distinctions',['Official','Featured','Trending']],
    ['levels',['L1','L2','L3']],
    ['tiers',['Free','Pro','Plus']],
  ] as const;
  const palette={...ORIGIN_COLORS,ClawHub:ORIGIN_COLORS.Community!,...LEVEL_COLORS,...TIER_COLORS,...DISTINTIVO_COLORS,Trending:TIER_COLORS.Free!};
  return <>{groups.map(([group,values])=><fieldset key={group} aria-label={group} className="flex items-center gap-1 border-r border-[var(--border)] pr-1">
    {values.map(value=><TagButton key={value} label={value==='Official'?t('micelhub.official'):value==='Featured'?t('micelhub.featured'):value==='Trending'?t('micelhub.common.trending'):value}
      active={filters[group].includes(value)} colors={palette[value as keyof typeof palette]!} onClick={()=>onToggle(group,value)}/>)}
  </fieldset>)}</>;
}
export function CatalogViewControls({viewMode,onViewMode,extra}:{viewMode:'grid'|'list';onViewMode:(mode:'grid'|'list')=>void;extra?:ReactNode}){
  const {t}=useI18n();return <div className="ml-auto flex shrink-0 items-center gap-1" aria-label="View">{extra}
      {([['grid',LayoutGrid,t('micelhub.grid')],['list',List,t('micelhub.list')]] as const).map(([mode,Icon,label])=><button key={mode} type="button" title={label} aria-label={label} aria-pressed={viewMode===mode} onClick={()=>onViewMode(mode)} className="rounded-[var(--radius-md)] border p-1.5" style={{borderColor:viewMode===mode?'var(--border)':'transparent',background:viewMode===mode?'var(--surface-hover)':'transparent',color:viewMode===mode?'var(--text)':'var(--text-dim)'}}><Icon size={16}/></button>)}
  </div>;
}
export function CatalogFilterBar({filters,onToggle,viewMode,onViewMode,children}:{filters:CatalogHeaderFilters;onToggle:(group:keyof CatalogHeaderFilters,value:string)=>void;viewMode:'grid'|'list';onViewMode:(mode:'grid'|'list')=>void;children:ReactNode}){
  return <div data-catalog-filter-bar="" className="flex flex-wrap items-center gap-1"><CatalogTagFilters filters={filters} onToggle={onToggle}/>{children}<CatalogViewControls viewMode={viewMode} onViewMode={onViewMode}/></div>;
}
