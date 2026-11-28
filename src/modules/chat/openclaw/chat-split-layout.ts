/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/pages/chat/split-layout-types.ts, split-layout.ts
 */

export type ChatSplitPane = { id: string; sessionKey: string };
export type ChatSplitColumn = { id: string; panes: ChatSplitPane[]; paneWeights: number[] };
export type ChatSplitLayout = { columns: ChatSplitColumn[]; columnWeights: number[]; activePaneId: string };
export type ChatSplitEdge = 'left' | 'right' | 'up' | 'down';

const MIN_PAIR_SHARE = 0.15;

export function singlePaneLayout(columnId: string, paneId: string, sessionKey: string): ChatSplitLayout {
  return { columns: [{ id: columnId, panes: [{ id: paneId, sessionKey }], paneWeights: [1] }],
    columnWeights: [1], activePaneId: paneId };
}

export function splitRatio(weights: number[], index: number, context: string): number {
  const before = weights[index];
  const after = weights[index + 1];
  if (before === undefined || after === undefined) throw new Error(`Missing weights for ${context}`);
  return before / (before + after);
}

export function findPane(layout: ChatSplitLayout, paneId: string) {
  for (const [columnIndex, column] of layout.columns.entries()) {
    const paneIndex = column.panes.findIndex(pane => pane.id === paneId);
    const pane = column.panes[paneIndex];
    if (pane) return { column, columnIndex, pane, paneIndex };
  }
  return null;
}

function resizePair(weights: number[], boundaryIndex: number, pairRatio: number): number[] {
  const before = weights[boundaryIndex];
  const after = weights[boundaryIndex + 1];
  if (before === undefined || after === undefined) return weights;
  const pairSum = before + after;
  const ratio = Math.max(MIN_PAIR_SHARE, Math.min(1 - MIN_PAIR_SHARE, pairRatio));
  const nextBefore = pairSum * ratio;
  const nextAfter = pairSum * (1 - ratio);
  if (Object.is(before, nextBefore) && Object.is(after, nextAfter)) return weights;
  const next = [...weights];
  next[boundaryIndex] = nextBefore;
  next[boundaryIndex + 1] = nextAfter;
  return next;
}

export function resizeColumns(layout: ChatSplitLayout, boundaryIndex: number, pairRatio: number): ChatSplitLayout {
  const columnWeights = resizePair(layout.columnWeights, boundaryIndex, pairRatio);
  return columnWeights === layout.columnWeights ? layout : { ...layout, columnWeights };
}

export function resizePanes(layout: ChatSplitLayout, columnId: string, boundaryIndex: number, pairRatio: number): ChatSplitLayout {
  const columnIndex = layout.columns.findIndex(entry => entry.id === columnId);
  const column = layout.columns[columnIndex];
  if (!column) return layout;
  const paneWeights = resizePair(column.paneWeights, boundaryIndex, pairRatio);
  return paneWeights === column.paneWeights
    ? layout
    : { ...layout, columns: layout.columns.with(columnIndex, { ...column, paneWeights }) };
}

export function splitChatPane(layout: ChatSplitLayout, sourceId: string, newId: string, columnId: string,
  orientation: 'below' | 'right'): ChatSplitLayout {
  const source = findPane(layout, sourceId);
  return source ? insertChatPane(layout, sourceId, newId, columnId, source.pane.sessionKey, orientation === 'below' ? 'down' : 'right') : layout;
}

export function insertChatPane(layout: ChatSplitLayout, sourceId: string, newId: string, columnId: string,
  sessionKey: string, edge: ChatSplitEdge): ChatSplitLayout {
  const source = findPane(layout, sourceId);
  if (!source || findPane(layout, newId) || layout.columns.some(column => column.id === columnId)) return layout;
  const { column, columnIndex, paneIndex } = source;
  const added = { id: newId, sessionKey };
  if (edge === 'down' || edge === 'up') {
    const panes = [...column.panes];
    panes.splice(edge === 'down' ? paneIndex + 1 : paneIndex, 0, added);
    const weights = [...column.paneWeights];
    const share = weights[paneIndex]! * .5;
    weights.splice(paneIndex, 1, share, share);
    return { ...layout, activePaneId: newId, columns: layout.columns.with(columnIndex, { ...column, panes, paneWeights: weights }) };
  }
  const columns = [...layout.columns];
  columns.splice(edge === 'right' ? columnIndex + 1 : columnIndex, 0, { id: columnId, panes: [added], paneWeights: [1] });
  const weights = [...layout.columnWeights];
  const share = weights[columnIndex]! * .5;
  weights.splice(columnIndex, 1, share, share);
  return { ...layout, columns, columnWeights: weights, activePaneId: newId };
}

export function removeChatPane(layout: ChatSplitLayout, id: string): ChatSplitLayout {
  const location = findPane(layout, id);
  if (!location || layout.columns.length === 1 && location.column.panes.length === 1) return layout;
  const { column, columnIndex, paneIndex } = location;
  if (column.panes.length > 1) {
    const next = column.panes.filter(pane => pane.id !== id);
    const replacement = Math.min(paneIndex, next.length - 1);
    const weights = column.paneWeights.filter((_weight, index) => index !== paneIndex);
    weights[replacement] = weights[replacement]! + column.paneWeights[paneIndex]!;
    return { ...layout, activePaneId: layout.activePaneId === id ? next[replacement]!.id : layout.activePaneId,
      columns: layout.columns.with(columnIndex, { ...column, panes: next, paneWeights: weights }) };
  }
  const columns = layout.columns.filter(value => value !== column);
  const weights = layout.columnWeights.filter((_weight, index) => index !== columnIndex);
  const replacement = Math.min(columnIndex, weights.length - 1);
  weights[replacement] = weights[replacement]! + layout.columnWeights[columnIndex]!;
  return { columns, columnWeights: weights,
    activePaneId: layout.activePaneId === id ? columns[replacement]!.panes[0]!.id : layout.activePaneId };
}

export function setChatPaneSession(layout: ChatSplitLayout, paneId: string, sessionKey: string): ChatSplitLayout {
  const location = findPane(layout, paneId);
  if (!location || location.pane.sessionKey === sessionKey) return layout;
  return { ...layout, columns: layout.columns.with(location.columnIndex, { ...location.column,
    panes: location.column.panes.with(location.paneIndex, { ...location.pane, sessionKey }) }) };
}
