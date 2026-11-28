/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · components/chat-session-workspace-breadcrumb.tsx.
 */
import { ChevronRight } from 'lucide-react';

export function WorkspaceBreadcrumb({ path, rootLabel, onBrowsePath }: {
  path: string;
  rootLabel: string;
  onBrowsePath: (path: string) => void;
}) {
  const parts = path.split('/').filter(Boolean);
  const parents = parts.length ? [{ label: rootLabel, path: '' },
    ...parts.slice(0, -1).map((label, index) => ({ label, path: parts.slice(0, index + 1).join('/') }))] : [];
  return <nav className="chat-workspace-breadcrumb" aria-label="Ruta del espacio de trabajo">
    {parents.map(parent => <span key={parent.path}>
      <button type="button" title={parent.label} onClick={() => onBrowsePath(parent.path)}>{parent.label}</button>
      <ChevronRight size={14} aria-hidden="true" />
    </span>)}
    <span className="chat-workspace-breadcrumb__name" aria-current="location" title={parts.at(-1) ?? rootLabel}>{parts.at(-1) ?? rootLabel}</span>
  </nav>;
}
