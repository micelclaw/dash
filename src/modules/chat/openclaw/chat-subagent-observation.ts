export type ChatSubagent = {
  key: string;
  session_id?: string;
  label?: string;
  display_name?: string;
  status?: string;
  runtime_ms?: number;
  has_active_run?: boolean;
  stop_run_id?: string;
};

export type ChatSubagentObservation = {
  session_id: string;
  sessions: ChatSubagent[];
  next_offset?: number | null;
  native?: { coverage: 'live'; children: { id: string; label: string; status: 'running' | 'completed' | 'failed' | 'interrupted' }[];
    truncated?: boolean };
};

export const subagentLabel = (row: ChatSubagent) => row.label || row.display_name || 'Subagente';

const subagentGroups = {
  running: 'En ejecución', waiting: 'En espera', done: 'Completado', stopped: 'Interrumpidos', failed: 'Fallidos',
} as const;
export const subagentGroupEntries = Object.entries(subagentGroups) as
  [keyof typeof subagentGroups, string][];

/** e31bbf0 · chat-subagents-panel-desktop.tsx — grouping follows the observed run. */
export function subagentGroup(row: ChatSubagent): keyof typeof subagentGroups {
  if (row.status === 'queued') return 'waiting';
  if (row.has_active_run) return 'running';
  if (row.status === 'failed' || row.status === 'timeout') return 'failed';
  if (row.status === 'killed' || row.status === 'interrupted' || row.status === 'aborted') return 'stopped';
  return 'done';
}

export function subagentDuration(ms: number | undefined, includeSeconds: boolean) {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return undefined;
  if (Math.round(ms) < 1000) return `${Math.round(ms)} ms`;
  const seconds = includeSeconds ? Math.floor(ms / 1000) : Math.round(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const remainder = seconds % 60;
  if (includeSeconds) return [hours ? `${hours} h` : undefined, hours || minutes ? `${minutes} min` : undefined,
    `${remainder} s`].filter(Boolean).join(' ');
  const parts = [[Math.floor(hours / 24), 'd'], [hours % 24, 'h'], [minutes, 'min'], [remainder, 's']] as const;
  return parts.filter(([value]) => Boolean(value)).slice(0, 2).map(([value, unit]) => `${value} ${unit}`).join(' ');
}

export function subagentState(status?: string, active?: boolean) {
  if (active ?? (status === 'running')) return 'En ejecución';
  switch (status) {
    case 'queued': return 'En espera';
    case 'done':
    case 'completed': return 'Terminado';
    case 'failed':
    case 'timeout': return 'Falló';
    case 'aborted':
    case 'interrupted':
    case 'killed': return 'Interrumpido';
    default: return undefined;
  }
}

/** Stored session status may lag; the active-run fact determines the grouping. */
export function reportChatSubagents(observed: ChatSubagentObservation) {
  const active: string[] = [];
  const earlier: string[] = [];
  const add = (label: string, status: string | undefined, running: boolean) => {
    (running ? active : earlier).push(status ? `${label} · ${status}` : label);
  };
  for (const row of observed.sessions) {
    const running = row.has_active_run === true;
    add(subagentLabel(row), subagentState(row.status, running), running);
  }
  for (const child of observed.native?.children ?? []) add(child.label, subagentState(child.status), child.status === 'running');
  const lines = [
    'En ejecución', ...(active.length ? active : ['Ninguno']),
    'Anteriores', ...(earlier.length ? earlier : ['Ninguno']),
  ];
  if (observed.next_offset != null || observed.native?.truncated) lines.push('Hay más subagentes. Consulta el panel o la lista de Sesiones.');
  return lines;
}
