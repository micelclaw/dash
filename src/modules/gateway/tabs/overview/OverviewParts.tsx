import { useId, useState, type ReactNode } from 'react';

export const NOT_AVAILABLE = '—';
export const fixed = (value: number, digits = 1) => value.toFixed(digits).replace('.', ',');
export const percent = (fraction: number | undefined) => fraction === undefined ? NOT_AVAILABLE : `${Math.round(fraction * 100)}%`;
export const mb = (bytes: number) => Math.round(bytes / 1_048_576);
export const time = (value: string | undefined) => value ? new Date(value).toLocaleTimeString('es-ES') : NOT_AVAILABLE;

export function Value({ value, unit }: { value?: string | number; unit?: string }) {
  return <>{value ?? NOT_AVAILABLE}{value !== undefined && unit && <> <span className="unit">{unit}</span></>}</>;
}

export function Status({ tone = '', children }: { tone?: '' | 'good' | 'warn' | 'bad'; children: ReactNode }) {
  return <span className={`status ${tone}`} role="status"><i className="dot" aria-hidden="true" />{children}</span>;
}

export function SectionHead({ id, title, description, children }: { id: string; title: string; description?: string; children?: ReactNode }) {
  return <div className="section-head"><div><h2 id={id}>{title}</h2>{description && <p>{description}</p>}</div>{children}</div>;
}

export function Sparkline({ label, values, format, floor = 0, auto = false }: {
  label: string; values: readonly number[]; format: (value: number) => string; floor?: number; auto?: boolean;
}) {
  const id = useId();
  const [selection, setSelection] = useState<number>();
  const minimum = auto && values.length ? Math.min(...values) * .996 : 0;
  const maximum = Math.max(floor, ...values.map(value => value * (auto ? 1.004 : 1.06)), minimum + .0001);
  const points = values.map((value, index) => ({
    x: values.length === 1 ? 150 : index * 300 / (values.length - 1),
    y: 42 - (value - minimum) / (maximum - minimum) * 39,
  }));
  const line = points.map(({ x, y }) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  const first = points[0];
  const last = points.at(-1);
  const current = selection === undefined ? undefined : Math.min(selection, values.length - 1);
  const highlighted = current === undefined ? undefined : points[current];
  const highlightedValue = current === undefined ? undefined : values[current];

  return <div className="spark" role="img"
    aria-label={values.length ? `${label}. Última lectura: ${format(values.at(-1)!)}.` : `${label}. Sin muestras.`}
    onPointerMove={event => {
      const rect = event.currentTarget.getBoundingClientRect();
      const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      if (values.length) setSelection(Math.round(fraction * (values.length - 1)));
    }}
    onPointerLeave={() => setSelection(undefined)}>
    <svg viewBox="0 0 300 45" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id={id} x1="0%" x2="0%" y1="0%" y2="100%">
        <stop offset="0%" stopColor="var(--ov-chart)" stopOpacity=".19" />
        <stop offset="100%" stopColor="var(--ov-chart)" stopOpacity=".015" />
      </linearGradient></defs>
      <path d="M0 44H300" stroke="var(--border)" strokeDasharray={last ? undefined : '3 4'} vectorEffect="non-scaling-stroke" />
      {first && last && <>
        <polygon points={`${first.x},45 ${line} ${last.x},45`} fill={`url(#${id})`} />
        <polyline points={line} stroke="var(--ov-chart)" strokeWidth="1.35" vectorEffect="non-scaling-stroke" fill="none" />
        <circle cx={last.x} cy={last.y} r="2" fill="var(--ov-chart)" />
      </>}
    </svg>
    {highlighted && highlightedValue !== undefined && <span className="chart-tip" aria-hidden="true"
      style={{ left: `${Math.min(90, Math.max(10, highlighted.x / 3))}%` }}>{format(highlightedValue)}</span>}
  </div>;
}
