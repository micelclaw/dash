// Adapted from OpenClaw MIT, e31bbf056: ui/src/pages/chat/split-layout.ts,
// split-layout-types.ts and split-layout-persistence.ts.
// Panes point to admitted Dash resources. The workspace store owns persistence.

export type ChatSplitPane = { id: string; resourceId: string };

export type ChatSplitColumn = {
  id: string;
  panes: ChatSplitPane[];
  paneWeights: number[];
};

export type ChatSplitEdge = "left" | "right" | "up" | "down";

export type ChatSplitLayout = {
  columns: ChatSplitColumn[];
  columnWeights: number[];
  activePaneId: string;
};

function normalizeSplitLayoutWeights(weights: number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map(weight => weight / total);
}

function splitLayoutNumericSuffix(id: string, prefix: string): number {
  return id[0] === prefix ? Number(id.slice(1)) || 0 : 0;
}

export function singlePaneLayout(
  columnId: string,
  paneId: string,
  resourceId: string,
): ChatSplitLayout {
  return {
    columns: [{ id: columnId, panes: [{ id: paneId, resourceId }], paneWeights: [1] }],
    columnWeights: [1],
    activePaneId: paneId,
  };
}

const MIN_PAIR_SHARE = 0.15;

function nextSplitId(entries: readonly { id: string }[], prefix: "c" | "p"): string {
  const max = entries.reduce(
    (current, entry) => Math.max(current, splitLayoutNumericSuffix(entry.id, prefix)),
    0,
  );
  return `${prefix}${max + 1}`;
}

export function findPane(
  layout: ChatSplitLayout,
  paneId: string,
): { column: ChatSplitColumn; columnIndex: number; pane: ChatSplitPane; paneIndex: number } | null {
  for (const [columnIndex, column] of layout.columns.entries()) {
    const paneIndex = column.panes.findIndex((pane) => pane.id === paneId);
    const pane = column.panes[paneIndex];
    if (pane) {
      return { column, columnIndex, pane, paneIndex };
    }
  }
  return null;
}

export function panesOf(layout: ChatSplitLayout): ChatSplitPane[] {
  return layout.columns.flatMap((column) => column.panes);
}

export function insertPane(
  layout: ChatSplitLayout,
  targetPaneId: string,
  resourceId: string,
  edge: ChatSplitEdge,
): ChatSplitLayout {
  const location = findPane(layout, targetPaneId);
  if (!location) {
    return layout;
  }
  const newPaneId = nextSplitId(panesOf(layout), "p");
  const horizontal = edge === "left" || edge === "right";
  const weights = [...(horizontal ? layout.columnWeights : location.column.paneWeights)];
  const columns = [...layout.columns];
  const index = horizontal ? location.columnIndex : location.paneIndex;
  const sourceWeight = weights[index];
  if (sourceWeight === undefined) return layout;
  const insertIndex = index + (edge === "right" || edge === "down" ? 1 : 0);
  if (horizontal) {
    columns.splice(insertIndex, 0, {
      id: nextSplitId(layout.columns, "c"),
      panes: [{ id: newPaneId, resourceId }],
      paneWeights: [1],
    });
  } else {
    const panes = [...location.column.panes];
    panes.splice(insertIndex, 0, { id: newPaneId, resourceId });
    columns[location.columnIndex] = { ...location.column, panes, paneWeights: weights };
  }
  weights.splice(index, 1, sourceWeight / 2, sourceWeight / 2);
  return {
    ...layout,
    columns,
    columnWeights: horizontal ? weights : layout.columnWeights,
    activePaneId: newPaneId,
  };
}

export function closePane(
  layout: ChatSplitLayout,
  paneId: string,
): ChatSplitLayout | undefined {
  const location = findPane(layout, paneId);
  if (!location) {
    return layout;
  }
  const column = {
    ...location.column,
    panes: [...location.column.panes],
    paneWeights: [...location.column.paneWeights],
  };
  const next = {
    ...layout,
    columns: layout.columns.with(location.columnIndex, column),
    columnWeights: [...layout.columnWeights],
  };
  if (next.activePaneId === paneId) {
    next.activePaneId =
      column.panes[location.paneIndex - 1]?.id ??
      next.columns[location.columnIndex - 1]?.panes.at(-1)?.id ??
      next.columns.flatMap((entry) => entry.panes).find((pane) => pane.id !== paneId)?.id ??
      "";
  }
  column.panes.splice(location.paneIndex, 1);
  column.paneWeights.splice(location.paneIndex, 1);
  if (column.panes.length === 0) {
    next.columns.splice(location.columnIndex, 1);
    next.columnWeights.splice(location.columnIndex, 1);
  } else {
    column.paneWeights = normalizeSplitLayoutWeights(column.paneWeights);
  }
  if (next.columns.length === 0) return undefined;
  next.columnWeights = normalizeSplitLayoutWeights(next.columnWeights);
  return next;
}

export function setPaneResource(
  layout: ChatSplitLayout,
  paneId: string,
  resourceId: string,
): ChatSplitLayout {
  const location = findPane(layout, paneId);
  if (!location || location.pane.resourceId === resourceId) {
    return layout;
  }
  const column = {
    ...location.column,
    panes: location.column.panes.with(location.paneIndex, { ...location.pane, resourceId }),
  };
  return { ...layout, columns: layout.columns.with(location.columnIndex, column) };
}

export function setActivePane(layout: ChatSplitLayout, paneId: string): ChatSplitLayout {
  return layout.activePaneId === paneId || !findPane(layout, paneId)
    ? layout
    : { ...layout, activePaneId: paneId };
}

function resizePair(weights: number[], boundaryIndex: number, pairRatio: number): number[] {
  const before = weights[boundaryIndex];
  const after = weights[boundaryIndex + 1];
  if (before === undefined || after === undefined) {
    return weights;
  }
  const pairSum = before + after;
  const ratio = Math.max(MIN_PAIR_SHARE, Math.min(1 - MIN_PAIR_SHARE, pairRatio));
  const nextBefore = pairSum * ratio;
  const nextAfter = pairSum * (1 - ratio);
  if (Object.is(before, nextBefore) && Object.is(after, nextAfter)) {
    return weights;
  }
  const next = [...weights];
  next[boundaryIndex] = nextBefore;
  next[boundaryIndex + 1] = nextAfter;
  return next;
}

export function resizeColumns(
  layout: ChatSplitLayout,
  boundaryIndex: number,
  pairRatio: number,
): ChatSplitLayout {
  const columnWeights = resizePair(layout.columnWeights, boundaryIndex, pairRatio);
  return columnWeights === layout.columnWeights ? layout : { ...layout, columnWeights };
}

export function resizePanes(
  layout: ChatSplitLayout,
  columnId: string,
  boundaryIndex: number,
  pairRatio: number,
): ChatSplitLayout {
  const columnIndex = layout.columns.findIndex((entry) => entry.id === columnId);
  const column = layout.columns[columnIndex];
  if (!column) {
    return layout;
  }
  const paneWeights = resizePair(column.paneWeights, boundaryIndex, pairRatio);
  return paneWeights === column.paneWeights
    ? layout
    : { ...layout, columns: layout.columns.with(columnIndex, { ...column, paneWeights }) };
}

export function readWorkspaceLayout(value: unknown, openIds: string[]): ChatSplitLayout | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { columns, columnWeights, activePaneId } = value as Partial<ChatSplitLayout>;
  if (!Array.isArray(columns) || columns.length > openIds.length || columns.length === 0
    || typeof activePaneId !== 'string') return undefined;
  const columnIds = new Set<string>();
  const paneIds = new Set<string>();
  const resources = new Set<string>();
  const validWeights = (weights: unknown, count: number): weights is number[] => (
    Array.isArray(weights) && weights.length === count
    && weights.every(weight => typeof weight === 'number' && Number.isFinite(weight) && weight > 0)
    && Number.isFinite(weights.reduce((sum, weight) => sum + weight, 0))
  );
  if (!validWeights(columnWeights, columns.length)) return undefined;
  const restored: ChatSplitColumn[] = [];
  for (const column of columns) {
    if (!column || !/^c[1-9][0-9]{0,5}$/u.test(column.id) || columnIds.has(column.id)
      || !Array.isArray(column.panes) || column.panes.length > openIds.length || !column.panes.length
      || !validWeights(column.paneWeights, column.panes.length)) return undefined;
    columnIds.add(column.id);
    const panes: ChatSplitPane[] = [];
    for (const pane of column.panes) {
      if (!pane || !/^p[1-9][0-9]{0,5}$/u.test(pane.id) || paneIds.has(pane.id)
        || !openIds.includes(pane.resourceId) || resources.has(pane.resourceId)) return undefined;
      paneIds.add(pane.id);
      resources.add(pane.resourceId);
      panes.push({ id: pane.id, resourceId: pane.resourceId });
    }
    restored.push({ id: column.id, panes, paneWeights: normalizeSplitLayoutWeights(column.paneWeights) });
  }
  if (!paneIds.has(activePaneId)) return undefined;
  return { columns: restored, columnWeights: normalizeSplitLayoutWeights(columnWeights), activePaneId };
}

export function selectPaneResource(layout: ChatSplitLayout, resourceId: string): ChatSplitLayout {
  const existing = panesOf(layout).find(pane => pane.resourceId === resourceId);
  return existing ? setActivePane(layout, existing.id) : setPaneResource(layout, layout.activePaneId, resourceId);
}
