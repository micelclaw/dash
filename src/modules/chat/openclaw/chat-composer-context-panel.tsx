/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-composer-context-panel.tsx.
 */
import { ChevronRight, RotateCw } from 'lucide-react';
import { ProviderBrandIcon } from '@/config/provider-icons';
import { formatContextTokens, type ChatContextQuota, type ChatContextReport, type getContextNoticeViewModel } from './chat-composer-context-model';

const windowLabels: Record<string, string> = { '5h': '5 horas', Week: 'Semanal', Day: 'Diario' };
const estimatedCost = new Intl.NumberFormat('es', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });

function resetTime(value: number | undefined) {
  if (value === undefined) return undefined;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return undefined;
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString('es', { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString('es', { weekday: 'short' });
}

function quotaAmount(amount: number, unit: string) {
  if (/^[A-Za-z]{3}$/u.test(unit)) {
    return new Intl.NumberFormat('es', { style: 'currency', currency: unit, maximumFractionDigits: 2 }).format(amount);
  }
  return `${amount.toLocaleString('es', { maximumFractionDigits: 2 })} ${unit}`;
}

function QuotaRow({ label, percent, value, reset }: { label: string; percent: number; value?: string; reset?: string }) {
  const used = Math.min(100, Math.round(percent));
  return <div className="context-usage__limit" role="progressbar" aria-label={label}
    aria-valuemin={0} aria-valuemax={100} aria-valuenow={used} aria-valuetext={value ?? `${used}%`}>
    <span className="context-usage__limit-fill" style={{ width: `${used}%` }} />
    <span className="context-usage__limit-tick" aria-hidden="true" />
    <div className="context-usage__limit-content">
      <span className="context-usage__limit-label">{label}</span>
      {reset && <span className="context-usage__limit-reset" title={`Reinicio: ${reset}`}><RotateCw size={10} aria-hidden="true" />{reset}</span>}
      <strong className="context-usage__limit-value" data-tone={used >= 90 ? 'danger' : used >= 75 ? 'warning' : undefined}>
        {value ?? `${used}%`}
      </strong>
    </div>
  </div>;
}

const categories = [
  ['messages', 'Mensajes y otros'], ['files', 'Archivos del espacio de trabajo'], ['tools', 'Esquemas de herramientas'],
  ['skills', 'Catálogo de Skills'], ['system', 'Instrucciones del sistema'],
] as const;

export function ChatComposerContextPanel({ model, quota, report, reportPending, onOpenContext }: {
  model: ReturnType<typeof getContextNoticeViewModel>;
  quota?: ChatContextQuota;
  report?: ChatContextReport | null;
  reportPending?: boolean;
  onOpenContext?: () => void;
}) {
  return <section className="context-usage__panel">
    {model && <>
      <div className="context-usage__header">
        <span>{model.fromLastPrompt ? 'Presupuesto del último mensaje' : 'Ventana de contexto'}</span>
        <strong>{model.detail} · {model.approximate ? '~' : ''}{model.pct}%</strong>
      </div>
      {reportPending ? <div className="context-usage__skeleton" role="status" aria-label="Cargando desglose de contexto">
        <div />{categories.map(([id]) => <span key={id} />)}
      </div> : <>
        <div className="context-usage__context-meter" role="meter" aria-label="Contexto"
          aria-valuemin={0} aria-valuemax={model.limit} aria-valuenow={Math.min(model.used, model.limit)} aria-valuetext={model.detail}>
          {report ? categories.map(([id]) => <span key={id} data-category={id}
            style={{ width: `${Math.min(100, (report[id] ?? 0) * 100 / model.limit)}%` }} />)
            : <span style={{ width: `${model.pct}%` }} />}
        </div>
        {report && <dl className="context-usage__legend">
          {categories.map(([id, label]) => <div key={id} data-category={id}>
            <dt>{label}</dt><dd>{report[id] === null ? 'Sin verificar' : `~${formatContextTokens(report[id])}`}</dd>
          </div>)}
        </dl>}
      </>}
      {onOpenContext && <button type="button" className="context-usage__open" onClick={onOpenContext}>
        Ver contexto <ChevronRight size={11} aria-hidden="true" />
      </button>}
      <div className="context-usage__latest">
        <span>Última ejecución</span>
        <dl className="context-usage__stats">
          <div><dt>Entrada</dt><dd>{formatContextTokens(model.input)}</dd></div>
          <div><dt>Salida</dt><dd>{formatContextTokens(model.output)}</dd></div>
          {!quota && model.cost !== undefined && <div><dt title="Coste estimado">Coste</dt><dd>{estimatedCost.format(model.cost)}</dd></div>}
        </dl>
      </div>
    </>}
    {quota && <div className="context-usage__tray">
      <div className="context-usage__identity">
        <ProviderBrandIcon providerId={quota.provider} label={quota.displayName} size={16} />
        <span className="context-usage__account" title={quota.accountEmail ?? quota.displayName}>{quota.accountEmail ?? quota.displayName}</span>
        {quota.plan && <span className="context-usage__plan-badge">{quota.plan}</span>}
      </div>
      <div className="context-usage__limits">
        {quota.windows.map((window, index) => <QuotaRow key={index}
          label={(Object.hasOwn(windowLabels, window.label) && windowLabels[window.label]) || window.label}
          percent={window.usedPercent} reset={resetTime(window.resetAt)} />)}
        {quota.budgets.map((budget, index) => <QuotaRow key={index} label={budget.label || 'Créditos de uso'} percent={100 * budget.used / budget.limit}
          value={`${quotaAmount(budget.used, budget.unit)} / ${quotaAmount(budget.limit, budget.unit)}`} />)}
      </div>
    </div>}
  </section>;
}
