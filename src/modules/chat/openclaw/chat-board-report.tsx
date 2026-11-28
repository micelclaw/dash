/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/lib/board/widgets/report.tsx and src/boards/board-report.ts.
 */
import { useMemo } from 'react';

type Labelled = { label: string; detail?: string };
type ChartBlock = { type: 'chart'; title?: string; style?: 'bar' | 'line'; points: { label: string; value: number }[] };
type ReportBlock = ChartBlock
  | { type: 'text'; title?: string; text: string }
  | { type: 'metrics'; items: (Labelled & { value: string })[] }
  | { type: 'table'; title?: string; columns: string[]; rows: string[][] }
  | { type: 'links'; title?: string; items: (Labelled & { url: string })[] };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function onlyKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.keys(value).every(key => keys.includes(key));
}

function boundedText(value: unknown, max: number, min = 1): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max;
}

function list(value: unknown, max: number, min = 1): value is unknown[] {
  return Array.isArray(value) && value.length >= min && value.length <= max;
}

function safeLink(value: unknown): value is string {
  if (!boundedText(value, 2048)) return false;
  return URL.canParse(value) && ['http:', 'https:'].includes(new URL(value).protocol);
}

function labelled(value: unknown): value is Record<string, unknown> & Labelled {
  return record(value) && boundedText(value.label, 160) && (value.detail === undefined || boundedText(value.detail, 240, 0));
}

function reportBlock(value: unknown): value is ReportBlock {
  if (!record(value) || value.title !== undefined && !boundedText(value.title, 120)) return false;
  switch (value.type) {
    case 'text': return onlyKeys(value, ['type', 'title', 'text']) && boundedText(value.text, 4000);
    case 'metrics': return onlyKeys(value, ['type', 'items']) && list(value.items, 8) &&
      value.items.every(item => labelled(item) && onlyKeys(item, ['label', 'value', 'detail']) && boundedText(item.value, 80));
    case 'table': {
      const columns = value.columns;
      return onlyKeys(value, ['type', 'title', 'columns', 'rows']) && list(columns, 8) &&
        columns.every(column => boundedText(column, 160)) && list(value.rows, 40, 0) &&
        value.rows.every(row => list(row, columns.length, columns.length) && row.every(cell => boundedText(cell, 500, 0)));
    }
    case 'chart': return onlyKeys(value, ['type', 'title', 'style', 'points']) &&
      (value.style === undefined || value.style === 'bar' || value.style === 'line') && list(value.points, 40) &&
      value.points.every(point => record(point) && onlyKeys(point, ['label', 'value']) && boundedText(point.label, 160) &&
        typeof point.value === 'number' && Math.abs(point.value) <= Number.MAX_SAFE_INTEGER);
    case 'links': return onlyKeys(value, ['type', 'title', 'items']) && list(value.items, 20) &&
      value.items.every(item => labelled(item) && onlyKeys(item, ['label', 'url', 'detail']) && safeLink(item.url));
    default: return false;
  }
}

function readReport(props: unknown) {
  if (!record(props) || !onlyKeys(props, ['blocks']) || !list(props.blocks, 24) || !props.blocks.every(reportBlock)) return undefined;
  return new TextEncoder().encode(JSON.stringify(props)).byteLength <= 8192 ? props.blocks : undefined;
}

function ReportChart({ block }: { block: ChartBlock }) {
  const values = block.points.map(point => point.value);
  const minimum = Math.min(0, ...values);
  const span = Math.max(0, ...values) - minimum || 1;
  const y = (value: number) => 164 - ((value - minimum) / span) * 148;
  const baseline = y(0);
  const width = 608 / values.length;
  const line = block.style === 'line';
  const points = values.map((value, index) => ({
    x: line ? values.length === 1 ? 320 : 16 + index * 608 / (values.length - 1) : 16 + (index + .5) * width,
    y: y(value),
  }));
  return <figure className="chat-board-report__chart">
    {block.title && <figcaption>{block.title}</figcaption>}
    <svg viewBox="0 0 640 180" aria-hidden="true">
      <line x1="16" x2="624" y1={baseline} y2={baseline} className="chat-board-report__axis" />
      {line && <polyline points={points.map(point => `${point.x},${point.y}`).join(' ')} className="chat-board-report__line" />}
      {points.map((point, index) => line ? <circle key={index} cx={point.x} cy={point.y} r="3" /> :
        <rect key={index} x={point.x - width * .35} y={Math.min(point.y, baseline)} width={width * .7}
          height={Math.max(1, Math.abs(point.y - baseline))} rx="2" />)}
    </svg>
    <dl className="chat-board-report__values">
      {block.points.map((point, index) => <div key={index}><dt>{point.label}</dt><dd>{point.value}</dd></div>)}
    </dl>
  </figure>;
}

function ReportBlockView({ block }: { block: ReportBlock }) {
  switch (block.type) {
    case 'text': return <section>{block.title && <h3>{block.title}</h3>}<p>{block.text}</p></section>;
    case 'metrics': return <dl className="chat-board-report__metrics">
      {block.items.map((item, index) => <div key={index}>
        <dt>{item.label}</dt><dd>{item.value}</dd>{item.detail && <dd className="chat-board-report__metric-detail">{item.detail}</dd>}
      </div>)}
    </dl>;
    case 'table': return <div className="chat-board-report__table"><table>
      {block.title && <caption>{block.title}</caption>}
      <thead><tr>{block.columns.map((column, index) => <th scope="col" key={index}>{column}</th>)}</tr></thead>
      <tbody>{block.rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>)}</tbody>
    </table></div>;
    case 'chart': return <ReportChart block={block} />;
    case 'links': return <section>
      {block.title && <h3>{block.title}</h3>}
      <ul className="chat-board-report__links">{block.items.map((item, index) => <li key={index}>
        <a href={new URL(item.url).href} target="_blank" rel="noopener noreferrer">{item.label}</a>
        {item.detail && <span>{item.detail}</span>}
      </li>)}</ul>
    </section>;
  }
}

export function ChatBoardReport({ title, props }: { title: string; props: unknown }) {
  const blocks = useMemo(() => readReport(props), [props]);
  if (!blocks) return <p className="chat-board-report" role="alert">No se pudo mostrar el informe.</p>;
  return <article className="chat-board-report" aria-label={title}>
    {blocks.map((block, index) => <ReportBlockView key={`${index}:${block.type}`} block={block} />)}
  </article>;
}
