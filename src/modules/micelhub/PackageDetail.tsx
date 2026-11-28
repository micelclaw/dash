import { useState, type ReactNode } from 'react';
import { ArrowLeft, BookOpen, ChevronRight, Layers, PanelsTopLeft, Plug, Shield, Wrench } from 'lucide-react';
import { useI18n } from '@/i18n';
import { Button } from '@/components/ui/button';
import type { CatalogEntry } from '@/types/catalog';

type DetailProps = {
  name: string; title: string; version?: string; publisher?: string; description?: string; category?: string;
  icon: ReactNode; level?: ReactNode; badges?: ReactNode; view: string; onBack: () => void;
  groups?: CatalogEntry['components']; audit?: ReactNode; facts?: ReactNode; notices?: ReactNode;
  content?: ReactNode; readme?: ReactNode; skill?: ReactNode; config?: ReactNode; actions?: ReactNode;
};
const icons = { skills: BookOpen, tools: Wrench, ui_extensions: PanelsTopLeft, capabilities: Layers, mcp_servers: Plug };

export function PackageDetail(p: DetailProps) {
  const { t } = useI18n();
  const [selected, select] = useState('content');
  const panels = [
    { id: 'content', label: t('micelhub.componentsTitle'), body: <>
      {p.groups && <section aria-label={t('micelhub.componentsTitle')} data-catalog-components="">
        <h3 className="mb-3 font-semibold">{t('micelhub.packageContents')}</h3>
        {Object.entries(icons).map(([key, Icon]) => {
          const group = p.groups![key as keyof typeof icons];
          if (!group.items.length) return null;
          return <details key={key} className="group mb-2 rounded-md border border-[var(--border)] bg-[var(--card)]">
            <summary className="flex cursor-pointer items-center gap-2 px-3 py-2.5"><Icon size={15}/>
              <span className="flex-1">{t('micelhub.components.' + key)}</span>
              <span className="rounded bg-[var(--surface)] px-1.5 text-[11px]">{group.items.length}{group.state === 'partial' && '+'}</span>
              <ChevronRight size={13} className="group-open:rotate-90"/>
            </summary>
            <ul className="space-y-2 px-3 pb-3 pl-9">{group.items.map(item => <li key={item.id}>
              <code className="text-[11px]">{item.id}</code>{item.description && <p className="text-[var(--text-dim)]">{item.description}</p>}
            </li>)}</ul>
          </details>;
        })}
        {Object.entries(p.groups).some(([,g]) => g.state==='known' && !g.items.length) && <p className="mt-2 text-[11px] text-[var(--text-muted)]">{Object.entries(p.groups).filter(([,g])=>g.state==='known' && !g.items.length).map(([k])=>t('micelhub.components.'+k)+' · 0').join(' / ')}</p>}
        {Object.values(p.groups).some(g => g.state === 'unknown') && <p className="text-[var(--text-muted)]">{t('micelhub.componentsIncomplete')}</p>}
        {Object.values(p.groups).every(g => g.state === 'known' && !g.items.length) && <p>{t('micelhub.emptyContents')}</p>}
      </section>}{p.content}</> },
    { id: 'readme', label: 'README', body: p.readme }, { id: 'skill', label: 'SKILL.md', body: p.skill },
    { id: 'config', label: 'Config', body: p.config },
  ].filter(panel => panel.body != null);
  const active = panels.find(panel => panel.id === selected) ?? panels[0]!;
  return <div className="@container min-h-0 min-w-0 flex-1 overflow-y-auto px-2 py-3 sm:px-5" style={{height:'100%'}}>
    <section role="region" aria-label={p.title} data-app-name={p.name} data-app-version={p.version} data-catalog-view={p.view}
      data-package-detail="" className="mx-auto w-full max-w-[800px] rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-xs [overflow-wrap:anywhere]">
      <div className="mb-4 flex items-center justify-between text-[var(--text-muted)]"><Button variant="ghost" size="sm" onClick={p.onBack}><ArrowLeft size={15}/>{t('micelhub.back')}</Button>{p.category}</div>
      <header><div className="flex items-center gap-2.5">{p.icon}<h2 className="min-w-0 flex-1 text-[17px] font-semibold">{p.title}</h2>{p.level}</div>
        <div className="my-2 ml-9 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-dim)]">{p.publisher}{p.version && <span>v{p.version}</span>}{p.badges}</div>
        <p className="mt-3 leading-relaxed text-[var(--text-dim)]">{p.description}</p></header>
      {p.notices}
      <div role="tablist" aria-label={p.title} className="my-4 flex flex-wrap gap-4 border-b border-[var(--border)]">{panels.map((panel,i) =>
        <button type="button" key={panel.id} role="tab" aria-selected={active.id === panel.id} tabIndex={active.id === panel.id ? 0 : -1}
          onKeyDown={e => { const next = e.key === 'ArrowRight' ? (i+1)%panels.length : e.key === 'ArrowLeft' ? (i+panels.length-1)%panels.length : e.key === 'Home' ? 0 : e.key === 'End' ? panels.length-1 : -1;
            if(next >= 0){e.preventDefault();select(panels[next]!.id);(e.currentTarget.parentElement?.children[next] as HTMLElement)?.focus();} }}
          className="border-b-2 border-transparent pb-2 aria-selected:border-[var(--amber)] aria-selected:text-[var(--amber)]" onClick={() => select(panel.id)}>{panel.label}</button>)}</div>
      <div className="grid min-w-0 gap-[18px] @min-[620px]:grid-cols-[minmax(0,1fr)_190px]">
        <div role="tabpanel" className="min-w-0 space-y-3">{active.body}</div>
        <aside className="min-w-0 space-y-3"><section aria-label={t('micelhub.common.audit')} className="space-y-2 rounded-md border border-[var(--border)] bg-[var(--card)] p-3">
          <h3 className="flex items-center gap-2 font-semibold"><Shield size={15}/>{t('micelhub.common.audit')}</h3>{p.audit ?? t('micelhub.common.noBoundAudit')}</section>
          {p.version && <div><span className="text-[11px] text-[var(--text-muted)]">{t('micelhub.common.version')}</span><p>{p.version}</p></div>}{p.facts}</aside>
      </div>
      {p.actions && <footer className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-3">{p.actions}</footer>}
    </section>
  </div>;
}
