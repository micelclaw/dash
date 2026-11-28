export const TOOL_PRESETS = ['minimal', 'coding', 'messaging', 'full'] as const;
export type ToolPreset = typeof TOOL_PRESETS[number];

export interface BaseToolSelection {
  profile: ToolPreset | null;
  also_allow: string[];
  deny: string[];
}

export interface ProfileTool {
  name: string;
  origin: string;
  profiles: string[];
}

export function isBaseTool(tool: ProfileTool): boolean {
  return tool.origin === 'openclaw_native' || tool.origin === 'micelclaw_system';
}

export function presetHasTool(tool: ProfileTool, profile: ToolPreset): boolean {
  return isBaseTool(tool) && (tool.origin === 'openclaw_native' && profile === 'full' || tool.profiles.includes(profile));
}

export function selectionHasTool(tool: ProfileTool, selection: BaseToolSelection): boolean {
  return selection.profile !== null && isBaseTool(tool) && !selection.deny.includes(tool.name)
    && (selection.also_allow.includes(tool.name) || presetHasTool(tool, selection.profile));
}

export function toggleToolSelection(tool: ProfileTool, selection: BaseToolSelection): BaseToolSelection {
  if (selection.profile === null || !isBaseTool(tool)) return selection;
  const allow = new Set(selection.also_allow);
  const deny = new Set(selection.deny);
  const inPreset = presetHasTool(tool, selection.profile);
  if (selectionHasTool(tool, selection)) {
    allow.delete(tool.name);
    if (inPreset) deny.add(tool.name);
  } else {
    deny.delete(tool.name);
    if (!inPreset) allow.add(tool.name);
  }
  return { profile: selection.profile, also_allow: [...allow].sort(), deny: [...deny].sort() };
}
