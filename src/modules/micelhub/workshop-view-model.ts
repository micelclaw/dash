/** OpenClaw e31bbf0 (MIT), skill-workshop/view.tsx, view-shared.tsx and api.ts.
 * React consumes the same ordering and undo rules with the public Core DTOs. */
import { visitTextDiff } from '../chat/openclaw/review-diff/tool-call-diff.ts';
import type { WorkshopChange, WorkshopSnapshot } from './workshop.service';

export type Mutation = { name: string; kind: 'archive' | 'restore' | 'apply' | 'discard'; version?: string; draft?: string };

export function sortWorkshopSkills(snapshot: WorkshopSnapshot | undefined, changes: WorkshopChange[], sort: string) {
  const latest = new Map<string, number>();
  for (const change of changes) {
    if (!latest.has(change.skill_name)) latest.set(change.skill_name, change.created_at_ms);
  }
  const activity = (skill: WorkshopSnapshot['skills'][number]) =>
    Math.max(skill.updated_at_ms ?? 0, skill.last_used_at_ms ?? 0, latest.get(skill.name) ?? 0);
  return [...snapshot?.skills ?? []].sort((a, b) => {
    if (sort === 'name') return a.name.localeCompare(b.name);
    if (sort === 'recent') return activity(b) - activity(a);
    return (b.use_count ?? 0) - (a.use_count ?? 0) || activity(b) - activity(a) || a.name.localeCompare(b.name);
  });
}

export function archivedWorkshopSkills(snapshot?: WorkshopSnapshot) {
  return (snapshot?.archived ?? []).filter(skill => !skill.live && skill.versions.length > 0)
    .sort((a,b) => (b.versions[0]?.created_at_ms ?? 0) - (a.versions[0]?.created_at_ms ?? 0));
}

export function undoFor(change: WorkshopChange, versions?: WorkshopSnapshot['archived'][number]['versions']): Mutation | undefined {
  if (!change.version_id) return ['create','restore'].includes(change.action) ? {name:change.skill_name,kind:'archive'} : undefined;
  if (versions?.some(row=>row.id===change.version_id))
    return {name:change.skill_name,kind:'restore',version:change.version_id};
}


export function activityTime(timestamp: number, now = Date.now()) {
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60000));
  if (minutes < 1) return 'Ahora';
  if (minutes < 60) return `Hace ${minutes} min`;
  if (minutes < 1440) return `Hace ${Math.floor(minutes / 60)} h`;
  const days = Math.floor(minutes / 1440);
  return days === 1 ? 'Ayer' : days < 7 ? `Hace ${days} días` : new Date(timestamp).toLocaleDateString();
}

type DiffLine = { kind: "same" | "add" | "remove"; text: string };

// Skills cap at 200 KB, which can mean tens of thousands of lines; the LCS table is quadratic.
const MAX_DIFF_CELLS = 2_000_000;

/** Line diff (LCS over the lines between the common prefix and suffix); null when too large. */
export function diffLines(before: string, after: string): DiffLine[] | null {
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start += 1;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if ((midA.length + 1) * (midB.length + 1) > MAX_DIFF_CELLS) {
    return null;
  }
  const lines: DiffLine[] = a.slice(0, start).map((text) => ({ kind: "same", text }));
  visitTextDiff(midA, midB, (kind, text) => {
    lines.push({ kind: kind === "ctx" ? "same" : kind === "del" ? "remove" : "add", text });
  });
  for (const text of a.slice(endA)) {
    lines.push({ kind: "same", text });
  }
  return lines;
}
/** SKILL.md frontmatter is shown as the header; the body renders as markdown. */
export function splitFrontmatter(content: string): { description?: string; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content);
  if (!match) {
    return { body: content };
  }
  const description = /^description:\s*(.*)$/m.exec(match[1] ?? "")?.[1]?.trim();
  return { description, body: content.slice(match[0].length).replace(/^\s*\n/, "") };
}
