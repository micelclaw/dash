/** OpenClaw e31bbf0 skill-workshop-change-notice.ts (MIT). */
type Skill = { name: string; action: 'created' | 'updated' | 'archived' | 'restored' };
export interface WorkshopReviewNotice { agentId: string; runId: string; skills: Skill[] }
export const actions = { created: 'Creada', updated: 'Actualizada', archived: 'Archivada', restored: 'Restaurada' } as const;
export function readWorkshopReviewNotice(value: unknown): WorkshopReviewNotice | undefined {
  if (!value || typeof value !== 'object') return;
  const marker = value as Record<string, unknown>;
  if (marker.kind !== 'skill-workshop-change' || typeof marker.agentId !== 'string' || !marker.agentId ||
      typeof marker.runId !== 'string' || !/^skill-workshop-review:[a-z0-9_-]+$/iu.test(marker.runId) ||
      !Array.isArray(marker.skills) || !marker.skills.length || marker.skills.length > 200) return;
  const skills: Skill[] = [];
  for (const entry of marker.skills) {
    if (!entry || typeof entry.name !== 'string' || !entry.name || typeof entry.action !== 'string' ||
        !Object.hasOwn(actions, entry.action)) return;
    skills.push({ name: entry.name, action: entry.action as Skill['action'] });
  }
  return { agentId: marker.agentId, runId: marker.runId, skills };
}

