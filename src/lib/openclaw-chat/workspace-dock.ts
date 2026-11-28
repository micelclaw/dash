// Dock directions and size bounds adapted from OpenClaw MIT e31bbf056,
// ui/src/pages/chat/sidebar-layout-types.ts and sidebar-layout-geometry.ts.
export type WorkspaceDock = 'left' | 'right' | 'bottom';

export type WorkspacePlacement = {
  dock: WorkspaceDock;
  width: number;
  height: number;
  expanded: boolean;
};

export const defaultWorkspacePlacement: WorkspacePlacement = {
  dock: 'right',
  width: 520,
  height: 360,
  expanded: false,
};

export const workspaceDockBounds = {
  width: { min: 260, max: 1200 },
  height: { min: 220, max: 800 },
};

export function clampWorkspaceDockSize(value: number, axis: 'width' | 'height'): number {
  const { min, max } = workspaceDockBounds[axis];
  return Math.min(max, Math.max(min, value));
}

export function readWorkspacePlacement(value: unknown): WorkspacePlacement | undefined {
  if (typeof value !== 'object' || !value) return undefined;
  const { dock, width, height, expanded } = value as Partial<WorkspacePlacement>;
  if (dock !== 'left' && dock !== 'right' && dock !== 'bottom') return undefined;
  return {
    dock,
    width: typeof width === 'number' && Number.isFinite(width)
      ? clampWorkspaceDockSize(width, 'width') : defaultWorkspacePlacement.width,
    height: typeof height === 'number' && Number.isFinite(height)
      ? clampWorkspaceDockSize(height, 'height') : defaultWorkspacePlacement.height,
    expanded: expanded === true,
  };
}
