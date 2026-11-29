/**
 * Copyright (c) 2026 Micelclaw (Víctor García Valdunciel)
 * All rights reserved.
 *
 * This file is part of Micelclaw OS and is proprietary software.
 * Unauthorized copying, modification, distribution, or use of this
 * file, via any medium, is strictly prohibited.
 *
 * See LICENSE in the root of this repository for full terms.
 * https://micelclaw.com
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { ArrowLeft, X, Pencil, Eye, Save, Loader2, Plus, Trash2 } from 'lucide-react';
import MarkdownRenderer from '@/components/markdown/MarkdownRenderer';
import { toast } from 'sonner';
import { useI18n, type MessageValues } from '@/i18n';
import { api, ApiError } from '@/services/api';
import { FileIcon } from '@/components/shared/FileIcon';
import { getAgentFileMeta } from './agent-file-meta';
import { formatFileSize } from '@/lib/file-utils';
import type { FileRecord } from '@/types/files';
import type { ManagedAgent } from './types';

const RESERVED_FILES = new Set(['IDENTITY.md', 'TOOLS.md', 'USER.md', 'SOUL.md', 'BOOTSTRAP.md', 'AGENTS.md', 'MEMORY.md']);
const isReserved = (filename: string) => RESERVED_FILES.has(filename);
const FILE_META_KEYS: Record<string, string> = {
  'IDENTITY.md': 'agents.workspaceMeta.identity', 'SOUL.md': 'agents.workspaceMeta.personality',
  'USER.md': 'agents.workspaceMeta.user', 'TOOLS.md': 'agents.workspaceMeta.tools',
  'AGENTS.md': 'agents.workspaceMeta.instructions', 'HEARTBEAT.md': 'agents.workspaceMeta.heartbeat',
  'MEMORY.md': 'agents.workspaceMeta.memory', 'INFRASTRUCTURE.md': 'agents.workspaceMeta.infrastructure',
  'BOOTSTRAP.md': 'agents.workspaceMeta.bootstrap',
};

interface AgentWorkspacesProps {
  agents: ManagedAgent[];
  isMobile?: boolean;
  initialAgentId?: string | null;
  initialFilePath?: string | null;
}

function formatRelativeTime(dateStr: string, t: (key: string, values?: MessageValues) => string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return t('agents.workspaces.justNow');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t('agents.workspaces.minutesAgo', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('agents.workspaces.hoursAgo', { count: hours });
  const days = Math.floor(hours / 24);
  return t('agents.workspaces.daysAgo', { count: days });
}

// La carpeta compartida (/user/workspaces/shared) se sirve por el VFS, no por el endpoint de
// workspace de agente. La listamos como un "agente especial" (selectedId === SHARED_ID).
const SHARED_ID = '__shared__';
const SHARED_VFS_ROOT = '/user/workspaces/shared';
interface VfsNode { name: string; path: string; type: 'directory' | 'file'; size: number | null; mime_type?: string | null; modified_at: string; created_at?: string }
function vfsToFileRecord(node: VfsNode, parentPath: string): FileRecord {
  const filepath = parentPath ? `${parentPath}/${node.name}` : node.name;
  return {
    id: node.path,
    filename: node.name,
    filepath,
    mime_type: node.mime_type ?? (node.type === 'directory' ? 'inode/directory' : ''),
    size_bytes: node.size ?? 0,
    is_directory: node.type === 'directory',
    created_at: node.created_at ?? node.modified_at,
    updated_at: node.modified_at,
    source: 'workspace',
  } as unknown as FileRecord;
}

export function AgentWorkspaces({ agents, isMobile, initialAgentId, initialFilePath }: AgentWorkspacesProps) {
  const { t } = useI18n();
  const tRef = useRef(t);
  useEffect(() => { tRef.current = t; }, [t]);
  const [selectedId, setSelectedId] = useState<string>(initialAgentId ?? agents[0]?.id ?? '');
  const [hoveredAgentId, setHoveredAgentId] = useState<string | null>(null);
  const [hoveredFileId, setHoveredFileId] = useState<string | null>(null);
  const [files, setFiles] = useState<FileRecord[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);

  // Directory navigation state
  const [currentPath, setCurrentPath] = useState('');

  // Editor panel state
  const [openFile, setOpenFile] = useState<{ filepath: string; filename: string } | null>(null);
  const [fileContent, setFileContent] = useState<string | null>(null);
  const [fileRevision, setFileRevision] = useState<string | undefined>();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const deepLinkOpenedRef = useRef(false);

  // Resizable split state (percentage for the file-browser panel)
  const [splitPct, setSplitPct] = useState(50);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; startPct: number } | null>(null);

  // Create + delete dialogs
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [creating, setCreating] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<FileRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const selectedAgent = agents.find(a => a.id === selectedId);
  const isShared = selectedId === SHARED_ID;

  const reloadFiles = useCallback(async () => {
    if (!selectedAgent && !isShared) return;
    setFilesLoading(true);
    try {
      if (isShared) {
        const vfsPath = currentPath ? `${SHARED_VFS_ROOT}/${currentPath}` : SHARED_VFS_ROOT;
        const res = await api.get<{ data: VfsNode[] }>(`/vfs/list?path=${encodeURIComponent(vfsPath)}`);
        setFiles(res.data.map(n => vfsToFileRecord(n, currentPath)));
      } else {
        const pathParam = currentPath ? `?path=${encodeURIComponent(currentPath)}` : '';
        const res = await api.get<{ data: FileRecord[] }>(
          `/managed-agents/${selectedAgent!.id}/workspace${pathParam}`,
        );
        setFiles(res.data);
      }
    } catch { /* keep stale list */ } finally { setFilesLoading(false); }
  }, [selectedAgent, isShared, currentPath]);

  const handleCreateFile = useCallback(async () => {
    if (!selectedAgent) return;
    const trimmed = createName.trim();
    if (!trimmed) return;
    const fullPath = currentPath ? `${currentPath}/${trimmed}` : trimmed;
    const filename = trimmed.split('/').pop() ?? trimmed;
    if (isReserved(filename)) {
      toast.error(tRef.current('agents.workspaces.managed', { name: filename }));
      return;
    }
    setCreating(true);
    try {
      await api.post(`/managed-agents/${selectedAgent.id}/workspace-file`, { path: fullPath, content: '' });
      setCreateOpen(false);
      setCreateName('');
      await reloadFiles();
      toast.success(tRef.current('agents.workspaces.created', { name: trimmed }));
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : tRef.current('agents.workspaces.createFailed');
      toast.error(msg);
    } finally { setCreating(false); }
  }, [selectedAgent, createName, currentPath, reloadFiles]);

  const handleDeleteFile = useCallback(async () => {
    if (!selectedAgent || !pendingDelete) return;
    if (isReserved(pendingDelete.filename)) {
      toast.error(tRef.current('agents.workspaces.reserved', { name: pendingDelete.filename }));
      setPendingDelete(null);
      return;
    }
    setDeleting(true);
    try {
      await api.delete(`/managed-agents/${selectedAgent.id}/workspace-file?path=${encodeURIComponent(pendingDelete.filepath)}`);
      // If the open file was deleted, close it
      if (openFile?.filepath === pendingDelete.filepath) {
        setOpenFile(null);
        setFileContent(null);
        setIsEditing(false);
        setIsDirty(false);
      }
      setPendingDelete(null);
      await reloadFiles();
      toast.success(tRef.current('agents.workspaces.deleted', { name: pendingDelete.filename }));
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : tRef.current('agents.workspaces.deleteFailed');
      toast.error(msg);
    } finally { setDeleting(false); }
  }, [selectedAgent, pendingDelete, openFile, reloadFiles]);

  // Reset path and editor when agent changes
  useEffect(() => {
    setCurrentPath('');
    setOpenFile(null);
    setFileContent(null);
    setFileRevision(undefined);
    setSaveError(null);
    setIsEditing(false);
    setIsDirty(false);
  }, [selectedId]);

  // Fetch workspace files when selected agent or path changes
  useEffect(() => {
    if (!selectedAgent && !isShared) {
      setFiles([]);
      return;
    }
    let cancelled = false;
    async function loadFiles() {
      setFilesLoading(true);
      try {
        if (isShared) {
          const vfsPath = currentPath ? `${SHARED_VFS_ROOT}/${currentPath}` : SHARED_VFS_ROOT;
          const res = await api.get<{ data: VfsNode[] }>(`/vfs/list?path=${encodeURIComponent(vfsPath)}`);
          if (!cancelled) setFiles(res.data.map(n => vfsToFileRecord(n, currentPath)));
        } else {
          const pathParam = currentPath ? `?path=${encodeURIComponent(currentPath)}` : '';
          const res = await api.get<{ data: FileRecord[] }>(
            `/managed-agents/${selectedAgent!.id}/workspace${pathParam}`
          );
          if (!cancelled) setFiles(res.data);
        }
      } catch {
        if (!cancelled) setFiles([]);
      } finally {
        if (!cancelled) setFilesLoading(false);
      }
    }
    loadFiles();
    return () => { cancelled = true; };
  }, [selectedAgent, isShared, currentPath]);

  // Navigate into a directory
  const handleDirClick = useCallback((file: FileRecord) => {
    setCurrentPath(file.filepath);
  }, []);

  // Navigate back one level
  const handleBack = useCallback(() => {
    const parts = currentPath.split('/').filter(Boolean);
    parts.pop();
    setCurrentPath(parts.length > 0 ? parts.join('/') : '');
  }, [currentPath]);

  // Open a file in the side panel
  const handleFileOpen = useCallback(async (file: FileRecord) => {
    if (!selectedAgent) return;
    setOpenFile({ filepath: file.filepath, filename: file.filename });
    setFileContent(null);
    setIsEditing(false);
    setIsDirty(false);

    try {
      const res = await api.get<{ data: { content: string; revision?: string } }>(
        `/managed-agents/${selectedAgent.id}/workspace-file?path=${encodeURIComponent(file.filepath)}`
      );
      setFileContent(res.data.content);
      setFileRevision(res.data.revision);
      setEditContent(res.data.content);
    } catch {
      setFileContent('Failed to load file.');
    }
  }, [selectedAgent]);

  // Deep links from chat resolve to an owned relative path. Navigate directly
  // to its parent directory and open the file once that listing has loaded.
  useEffect(() => {
    if (!initialFilePath || deepLinkOpenedRef.current || selectedId !== initialAgentId) return;
    const parts = initialFilePath.split('/').filter(Boolean);
    const filename = parts.pop();
    const parent = parts.join('/');
    if (!filename) return;
    if (currentPath !== parent) {
      setCurrentPath(parent);
      return;
    }
    if (filesLoading) return;
    const match = files.find((file) => !file.is_directory && file.filepath === initialFilePath);
    if (match) {
      deepLinkOpenedRef.current = true;
      void handleFileOpen(match);
    }
  }, [initialFilePath, initialAgentId, selectedId, currentPath, filesLoading, files, handleFileOpen]);

  // Handle file click: directory → navigate; file → editor (agente) o File Explorer (shared, read-only)
  const handleFileClick = useCallback((file: FileRecord) => {
    if (file.is_directory) {
      handleDirClick(file);
    } else if (isShared) {
      window.open(`/explorer?path=${encodeURIComponent(`${SHARED_VFS_ROOT}/${file.filepath}`)}`, '_blank');
    } else {
      handleFileOpen(file);
    }
  }, [handleDirClick, handleFileOpen, isShared]);

  // Toggle edit mode
  const handleToggleEdit = useCallback(() => {
    if (isEditing && isDirty) {
      // switching back to preview — don't lose changes, user must save first
    }
    setIsEditing(prev => !prev);
  }, [isEditing, isDirty]);

  // Save file
  const handleSave = useCallback(async () => {
    if (!selectedAgent || !openFile) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      const result = await api.put<{ data: { revision?: string } }>(`/managed-agents/${selectedAgent.id}/workspace-file`, {
        path: openFile.filepath,
        content: editContent,
        ...(openFile.filepath === 'USER.md' && fileRevision ? { expected_revision: fileRevision } : {}),
      });
      setFileContent(editContent);
      setFileRevision(result.data.revision);
      setIsDirty(false);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'No se pudo guardar el documento.');
    } finally {
      setIsSaving(false);
    }
  }, [selectedAgent, openFile, editContent, fileRevision]);

  // Close editor panel
  const handleClosePanel = useCallback(() => {
    setOpenFile(null);
    setFileContent(null);
    setIsEditing(false);
    setIsDirty(false);
  }, []);

  // Drag handlers for resizable split
  const handleDividerPointerDown = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startPct: splitPct };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }, [splitPct]);

  const handleDividerPointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragRef.current || !splitContainerRef.current) return;
    const totalW = splitContainerRef.current.offsetWidth;
    const delta = ((e.clientX - dragRef.current.startX) / totalW) * 100;
    const next = Math.min(80, Math.max(20, dragRef.current.startPct + delta));
    setSplitPct(next);
  }, []);

  const handleDividerPointerUp = useCallback(() => {
    dragRef.current = null;
  }, []);

  // Breadcrumb segments from currentPath
  const pathSegments = currentPath.split('/').filter(Boolean);

  // Is the open file a text file we can render as markdown?
  const isMarkdown = openFile?.filename.endsWith('.md');
  const isTextFile = openFile && /\.(md|txt|json|yaml|yml|toml|ts|js|py|sh)$/i.test(openFile.filename);

  return (
    <div style={{
      display: 'flex',
      flexDirection: isMobile ? 'column' : 'row',
      height: '100%',
      overflow: 'hidden',
    }}>
      {/* ── Agent selector ─────────────────────────────────── */}
      {isMobile ? (
        <div style={{
          padding: '10px 12px',
          borderBottom: '1px solid var(--border)',
          flexShrink: 0,
        }}>
          <select
            value={selectedId}
            onChange={e => setSelectedId(e.target.value)}
            style={{
              width: '100%',
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              color: 'var(--text)',
              borderRadius: 'var(--radius-sm)',
              padding: '8px 10px',
              fontSize: '0.8125rem',
              fontFamily: 'var(--font-sans)',
              outline: 'none',
              cursor: 'pointer',
            }}
          >
            {agents.map(agent => (
              <option key={agent.id} value={agent.id}>
                {agent.avatar ?? '\u{1F916}'} {agent.display_name}
              </option>
            ))}
            <option value={SHARED_ID}>{'\u{1F4C1}'} {t('agents.workspaces.sharedMobile')}</option>
          </select>
        </div>
      ) : (
        <div style={{
          width: 200,
          borderRight: '1px solid var(--border)',
          overflowY: 'auto',
          flexShrink: 0,
        }}>
          {agents.map(agent => {
            const isSelected = agent.id === selectedId;
            const isHovered = agent.id === hoveredAgentId;
            return (
              <div
                key={agent.id}
                onClick={() => setSelectedId(agent.id)}
                onMouseEnter={() => setHoveredAgentId(agent.id)}
                onMouseLeave={() => setHoveredAgentId(null)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '10px 12px',
                  cursor: 'pointer',
                  background: isSelected
                    ? 'var(--surface-hover)'
                    : isHovered
                      ? 'var(--surface)'
                      : 'transparent',
                  borderLeft: isSelected
                    ? `3px solid ${agent.color || 'var(--amber)'}`
                    : '3px solid transparent',
                  transition: 'var(--transition-fast)',
                }}
              >
                <span style={{ fontSize: '1.125rem', flexShrink: 0 }}>
                  {agent.avatar ?? '\u{1F916}'}
                </span>
                <span style={{
                  fontSize: '0.8125rem',
                  color: isSelected ? 'var(--text)' : 'var(--text-dim)',
                  fontWeight: isSelected ? 600 : 400,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}>
                  {agent.display_name}
                </span>
              </div>
            );
          })}
          {/* Carpeta compartida entre agentes (VFS /user/workspaces/shared), read-only aquí. */}
          <div
            onClick={() => setSelectedId(SHARED_ID)}
            onMouseEnter={() => setHoveredAgentId(SHARED_ID)}
            onMouseLeave={() => setHoveredAgentId(null)}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', cursor: 'pointer',
              borderTop: '1px solid var(--border)', marginTop: 4,
              background: isShared ? 'var(--surface-hover)' : hoveredAgentId === SHARED_ID ? 'var(--surface)' : 'transparent',
              borderLeft: isShared ? '3px solid var(--amber)' : '3px solid transparent',
              transition: 'var(--transition-fast)',
            }}
          >
            <span style={{ fontSize: '1.125rem', flexShrink: 0 }}>{'\u{1F4C1}'}</span>
            <span style={{ fontSize: '0.8125rem', color: isShared ? 'var(--text)' : 'var(--text-dim)', fontWeight: isShared ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {t('agents.workspaces.shared')}
            </span>
          </div>
        </div>
      )}

      {/* ── File browser + editor wrapper (resizable) ────── */}
      <div ref={splitContainerRef} style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>

      {/* ── File browser panel ─────────────────────────────── */}
      {/* Longhand flex props (no `flex` shorthand) para no mezclar shorthand
          + flexShrink en el mismo objeto (React avisa en rerender). */}
      <div style={{
        flexGrow: openFile ? 0 : 1,
        flexShrink: openFile ? 0 : 1,
        flexBasis: openFile ? 'auto' : '0%',
        width: openFile && !isMobile ? `${splitPct}%` : undefined,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}>
        {/* Path header with breadcrumbs + back arrow */}
        {(selectedAgent || isShared) && (
          <div style={{
            padding: '8px 12px',
            borderBottom: '1px solid var(--border)',
            fontSize: '0.75rem',
            color: 'var(--text-muted)',
            fontFamily: 'var(--font-mono)',
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}>
            {currentPath && (
              <button
                onClick={handleBack}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-dim)',
                  cursor: 'pointer',
                  padding: '2px',
                  display: 'flex',
                  alignItems: 'center',
                  borderRadius: 'var(--radius-sm)',
                  flexShrink: 0,
                }}
                onMouseEnter={e => { e.currentTarget.style.color = 'var(--amber)'; }}
                onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-dim)'; }}
                title={t('agents.workspaces.back')}
              >
                <ArrowLeft size={14} />
              </button>
            )}
            <span style={{ display: 'flex', alignItems: 'center', gap: 2, overflow: 'hidden' }}>
              <span
                onClick={() => setCurrentPath('')}
                style={{
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
                onMouseEnter={e => { e.currentTarget.style.color = 'var(--amber)'; }}
                onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-muted)'; }}
              >
                {isShared ? '\u{1F4C1} shared' : '~/workspace'}
              </span>
              {pathSegments.map((seg, i) => (
                <span key={i} style={{ display: 'flex', alignItems: 'center' }}>
                  <span style={{ margin: '0 2px', opacity: 0.5 }}>/</span>
                  <span
                    onClick={() => setCurrentPath(pathSegments.slice(0, i + 1).join('/'))}
                    style={{
                      cursor: 'pointer',
                      maxWidth: 120,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    onMouseEnter={e => { e.currentTarget.style.color = 'var(--amber)'; }}
                    onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-muted)'; }}
                  >
                    {seg}
                  </span>
                </span>
              ))}
            </span>
          </div>
        )}

        {/* New file toolbar */}
        {selectedAgent && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: 6,
            padding: '6px 12px', borderBottom: '1px solid var(--border)',
            flexShrink: 0,
          }}>
            <button
              onClick={() => { setCreateOpen(true); setCreateName(''); }}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 4,
                background: 'transparent', border: '1px solid var(--border)',
                borderRadius: 'var(--radius-sm)', color: 'var(--text-dim)',
                fontSize: '0.75rem', fontWeight: 500, padding: '3px 10px',
                cursor: 'pointer', fontFamily: 'var(--font-sans)',
                transition: 'var(--transition-fast)',
              }}
              onMouseEnter={e => { e.currentTarget.style.color = 'var(--amber)'; e.currentTarget.style.borderColor = 'var(--amber)'; }}
              onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-dim)'; e.currentTarget.style.borderColor = 'var(--border)'; }}
            >
              <Plus size={12} /> {t('agents.workspaces.newFile')}
            </button>
          </div>
        )}

        {/* File list */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '4px 0' }}>
          {filesLoading && (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-dim)', fontSize: '0.875rem' }}>
              {t('agents.workspaces.loadingFiles')}
            </div>
          )}

          {!filesLoading && files.length === 0 && (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-dim)', fontSize: '0.875rem' }}>
              {t(isShared ? 'agents.workspaces.sharedEmpty' : 'agents.workspaces.empty')}
            </div>
          )}

          {!filesLoading && files.map(file => {
            const isHovered = file.id === hoveredFileId;
            const isActive = openFile?.filepath === file.filepath;
            const isClickable = file.is_directory || isTextFile || /\.(md|txt|json|yaml|yml|toml|ts|js|py|sh)$/i.test(file.filename);
            return (
              <div
                key={file.id}
                onClick={() => handleFileClick(file)}
                onMouseEnter={() => setHoveredFileId(file.id)}
                onMouseLeave={() => setHoveredFileId(null)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 16px',
                  cursor: isClickable ? 'pointer' : 'default',
                  background: isActive
                    ? 'var(--surface-hover)'
                    : isHovered
                      ? 'var(--surface)'
                      : 'transparent',
                  borderLeft: isActive ? '3px solid var(--amber)' : '3px solid transparent',
                  transition: 'var(--transition-fast)',
                }}
              >
                {(() => {
                  const meta = file.is_directory ? null : getAgentFileMeta(file.filename);
                  if (!meta) {
                    return <FileIcon mime={file.mime_type} isDirectory={file.is_directory} size="sm" />;
                  }
                  const Icon = meta.icon;
                  return (
                    <span style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      width: 22, height: 22, flexShrink: 0, borderRadius: 'var(--radius-sm)',
                      background: `color-mix(in srgb, ${meta.color} 15%, transparent)`, color: meta.color,
                    }}>
                      <Icon size={13} />
                    </span>
                  );
                })()}
                <span style={{
                  flexGrow: 1, flexShrink: 1, flexBasis: '0%', minWidth: 0,
                  display: 'flex', alignItems: 'baseline', gap: 8,
                  overflow: 'hidden',
                }}>
                  <span style={{
                    fontSize: '0.8125rem', color: 'var(--text)',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>
                    {file.filename}
                  </span>
                  {(() => {
                    const meta = file.is_directory ? null : getAgentFileMeta(file.filename);
                    const metaKey = Object.prototype.hasOwnProperty.call(FILE_META_KEYS, file.filename) ? FILE_META_KEYS[file.filename] : undefined;
                    return meta ? (
                      <span style={{ fontSize: '0.625rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', flexShrink: 0 }}>
                        {metaKey ? t(metaKey) : meta.label}
                      </span>
                    ) : null;
                  })()}
                </span>
                <span style={{
                  fontSize: '0.75rem',
                  color: 'var(--text-muted)',
                  whiteSpace: 'nowrap',
                  minWidth: 60,
                  textAlign: 'right',
                }}>
                  {file.is_directory ? '\u2014' : formatFileSize(file.size_bytes)}
                </span>
                {!openFile && (
                  <span style={{
                    fontSize: '0.75rem',
                    color: 'var(--text-muted)',
                    whiteSpace: 'nowrap',
                    minWidth: 60,
                    textAlign: 'right',
                  }}>
                    {formatRelativeTime(file.updated_at, t)}
                  </span>
                )}
                {/* Delete icon \u2014 visible on hover, hidden for reserved files, directories & shared (read-only) */}
                {!file.is_directory && !isReserved(file.filename) && !isShared && (
                  <button
                    onClick={e => { e.stopPropagation(); setPendingDelete(file); }}
                    title={t('agents.workspaces.deleteTitle', { name: file.filename })}
                    style={{
                      background: 'none', border: 'none', cursor: 'pointer',
                      color: 'var(--text-muted)', padding: 4, display: 'flex',
                      borderRadius: 'var(--radius-sm)',
                      opacity: isHovered ? 1 : 0,
                      transition: 'var(--transition-fast)',
                    }}
                    onMouseEnter={e => { e.currentTarget.style.color = 'var(--error)'; }}
                    onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-muted)'; }}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Create file dialog */}
        {createOpen && (
          <div
            onClick={() => !creating && setCreateOpen(false)}
            style={{
              position: 'fixed', inset: 0, zIndex: 100,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(8px)',
            }}
          >
            <div
              onClick={e => e.stopPropagation()}
              style={{
                background: 'var(--card)', border: '1px solid var(--border)',
                borderRadius: 'var(--radius-lg)', padding: 24,
                maxWidth: 420, width: '90vw', fontFamily: 'var(--font-sans)',
              }}
            >
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, color: 'var(--text)' }}>
                {t('agents.workspaces.createTitle')}
              </h3>
              <p style={{ margin: '8px 0 12px', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                {t('agents.workspaces.relativePath')}{' '}<code style={{ fontFamily: 'var(--font-mono)' }}>~/workspace{currentPath ? `/${currentPath}` : ''}</code>
              </p>
              <input
                autoFocus
                value={createName}
                onChange={e => setCreateName(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && createName.trim() && !creating) handleCreateFile(); if (e.key === 'Escape') setCreateOpen(false); }}
                disabled={creating}
                placeholder="memory/notes.md"
                style={{
                  width: '100%', boxSizing: 'border-box',
                  background: 'var(--surface)', border: '1px solid var(--border)',
                  borderRadius: 'var(--radius-sm)', color: 'var(--text)',
                  fontSize: '0.8125rem', fontFamily: 'var(--font-mono)',
                  padding: '8px 10px', outline: 'none',
                }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                <button
                  onClick={() => setCreateOpen(false)}
                  disabled={creating}
                  style={{
                    padding: '8px 16px', borderRadius: 'var(--radius-md)',
                    fontSize: '0.8125rem', fontFamily: 'var(--font-sans)',
                    cursor: creating ? 'not-allowed' : 'pointer',
                    border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-dim)',
                  }}
                >{t('agents.workspaces.cancel')}</button>
                <button
                  onClick={handleCreateFile}
                  disabled={creating || !createName.trim()}
                  style={{
                    padding: '8px 16px', borderRadius: 'var(--radius-md)',
                    fontSize: '0.8125rem', fontFamily: 'var(--font-sans)',
                    cursor: creating || !createName.trim() ? 'not-allowed' : 'pointer',
                    border: 'none', background: 'var(--amber)', color: '#000', fontWeight: 600,
                    display: 'flex', alignItems: 'center', gap: 6,
                  }}
                >
                  {creating && <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />}
                  {t('agents.workspaces.create')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Delete confirm */}
        {pendingDelete && (
          <div
            onClick={() => !deleting && setPendingDelete(null)}
            style={{
              position: 'fixed', inset: 0, zIndex: 100,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(8px)',
            }}
          >
            <div
              onClick={e => e.stopPropagation()}
              style={{
                background: 'var(--card)', border: '1px solid var(--border)',
                borderRadius: 'var(--radius-lg)', padding: 24,
                maxWidth: 420, width: '90vw', fontFamily: 'var(--font-sans)',
              }}
            >
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, color: 'var(--text)' }}>
                {t('agents.workspaces.confirmDelete', { name: pendingDelete.filename })}
              </h3>
              <p style={{ margin: '8px 0 0', fontSize: '0.8125rem', color: 'var(--text-dim)', lineHeight: 1.5 }}>
                {t('agents.workspaces.deleteWarning')}
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                <button
                  onClick={() => setPendingDelete(null)}
                  disabled={deleting}
                  style={{
                    padding: '8px 16px', borderRadius: 'var(--radius-md)',
                    fontSize: '0.8125rem', fontFamily: 'var(--font-sans)',
                    cursor: deleting ? 'not-allowed' : 'pointer',
                    border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-dim)',
                  }}
                >{t('agents.workspaces.cancel')}</button>
                <button
                  onClick={handleDeleteFile}
                  disabled={deleting}
                  style={{
                    padding: '8px 16px', borderRadius: 'var(--radius-md)',
                    fontSize: '0.8125rem', fontFamily: 'var(--font-sans)',
                    cursor: deleting ? 'not-allowed' : 'pointer',
                    border: 'none', background: 'var(--error)', color: '#fff', fontWeight: 600,
                    display: 'flex', alignItems: 'center', gap: 6,
                  }}
                >
                  {deleting && <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />}
                  {t('agents.workspaces.delete')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── Resizable divider ────────────────────────────── */}
      {openFile && (
        <div
          onPointerDown={handleDividerPointerDown}
          onPointerMove={handleDividerPointerMove}
          onPointerUp={handleDividerPointerUp}
          style={{
            width: 4,
            flexShrink: 0,
            background: 'var(--border)',
            cursor: 'col-resize',
            touchAction: 'none',
            transition: dragRef.current ? 'none' : 'background var(--transition-fast)',
          }}
          onMouseEnter={e => { e.currentTarget.style.background = 'var(--amber)'; }}
          onMouseLeave={e => { if (!dragRef.current) e.currentTarget.style.background = 'var(--border)'; }}
        />
      )}

      {/* ── Editor / Preview panel (resizable split) ─────── */}
      {openFile && (
        <div style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          minWidth: 0,
        }}>
          {/* Panel header */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 12px',
            borderBottom: '1px solid var(--border)',
            flexShrink: 0,
          }}>
            <span style={{
              flex: 1,
              fontSize: '0.8125rem',
              fontWeight: 600,
              color: 'var(--text)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}>
              {openFile.filename}
              {isDirty && <span style={{ color: 'var(--amber)', marginLeft: 4 }}>*</span>}
            </span>

            {isTextFile && (
              <>
                {/* Toggle edit/preview */}
                <button
                  onClick={handleToggleEdit}
                  title={t(isEditing ? 'agents.workspaces.preview' : 'agents.workspaces.edit')}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: isEditing ? 'var(--amber)' : 'var(--text-dim)',
                    cursor: 'pointer',
                    padding: 4,
                    display: 'flex',
                    alignItems: 'center',
                    borderRadius: 'var(--radius-sm)',
                  }}
                  onMouseEnter={e => { e.currentTarget.style.color = 'var(--amber)'; }}
                  onMouseLeave={e => { if (!isEditing) e.currentTarget.style.color = 'var(--text-dim)'; }}
                >
                  {isEditing ? <Eye size={15} /> : <Pencil size={15} />}
                </button>

                {/* Save button */}
                {isDirty && (
                  <button
                    onClick={handleSave}
                    disabled={isSaving}
                    title={t('agents.workspaces.save')}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--amber)',
                      cursor: isSaving ? 'wait' : 'pointer',
                      padding: 4,
                      display: 'flex',
                      alignItems: 'center',
                      borderRadius: 'var(--radius-sm)',
                    }}
                  >
                    {isSaving ? <Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} /> : <Save size={15} />}
                  </button>
                )}
              </>
            )}

            {/* Close */}
            <button
              onClick={handleClosePanel}
              title={t('agents.workspaces.close')}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-dim)',
                cursor: 'pointer',
                padding: 4,
                display: 'flex',
                alignItems: 'center',
                borderRadius: 'var(--radius-sm)',
              }}
              onMouseEnter={e => { e.currentTarget.style.color = 'var(--text)'; }}
              onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-dim)'; }}
            >
              <X size={15} />
            </button>
          </div>

          {/* Panel body */}
          <div style={{ flex: 1, overflow: 'auto' }}>
            {saveError && <p role="alert" className="px-5 pt-2 text-sm text-red-400">{saveError}</p>}
            {fileContent === null ? (
              <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-dim)', fontSize: '0.875rem' }}>
                {t('agents.workspaces.loading')}
              </div>
            ) : isEditing ? (
              <textarea
                ref={textareaRef}
                value={editContent}
                onChange={e => { setEditContent(e.target.value); setIsDirty(true); }}
                onKeyDown={e => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
                    e.preventDefault();
                    handleSave();
                  }
                }}
                spellCheck={false}
                style={{
                  width: '100%',
                  height: '100%',
                  background: 'transparent',
                  color: 'var(--text)',
                  border: 'none',
                  outline: 'none',
                  resize: 'none',
                  padding: '16px 20px',
                  fontFamily: 'var(--font-mono)',
                  fontSize: '0.8125rem',
                  lineHeight: 1.7,
                  tabSize: 2,
                }}
              />
            ) : isMarkdown ? (
              <div
                className="prose prose-invert"
                style={{
                  padding: '16px 20px',
                  fontSize: '0.8125rem',
                  lineHeight: 1.7,
                  color: 'var(--text)',
                  maxWidth: 'none',
                }}
              >
                <MarkdownRenderer
                  content={fileContent}
                  components={{
                    h1: ({ children }) => <h1 style={{ fontSize: '1.5rem', fontWeight: 700, margin: '1.2em 0 0.6em', color: 'var(--text)', borderBottom: '1px solid var(--border)', paddingBottom: '0.3em' }}>{children}</h1>,
                    h2: ({ children }) => <h2 style={{ fontSize: '1.25rem', fontWeight: 600, margin: '1em 0 0.5em', color: 'var(--text)' }}>{children}</h2>,
                    h3: ({ children }) => <h3 style={{ fontSize: '1.0625rem', fontWeight: 600, margin: '0.8em 0 0.4em', color: 'var(--text)' }}>{children}</h3>,
                    p: ({ children }) => <p style={{ margin: '0.5em 0', color: 'var(--text)' }}>{children}</p>,
                    ul: ({ children }) => <ul style={{ paddingLeft: '1.5em', margin: '0.5em 0' }}>{children}</ul>,
                    ol: ({ children }) => <ol style={{ paddingLeft: '1.5em', margin: '0.5em 0' }}>{children}</ol>,
                    li: ({ children }) => <li style={{ margin: '0.2em 0', color: 'var(--text)' }}>{children}</li>,
                    a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--amber)', textDecoration: 'none' }}>{children}</a>,
                    code: ({ className, children, ...props }) => {
                      const isBlock = className?.includes('language-');
                      if (isBlock) {
                        return (
                          <pre style={{ background: 'var(--surface)', borderRadius: 'var(--radius-sm)', padding: '12px 14px', overflow: 'auto', margin: '0.5em 0', fontSize: '0.8rem' }}>
                            <code className={className} {...props}>{children}</code>
                          </pre>
                        );
                      }
                      return <code style={{ background: 'var(--surface)', padding: '1px 5px', borderRadius: 3, fontSize: '0.85em', color: 'var(--amber)' }} {...props}>{children}</code>;
                    },
                    blockquote: ({ children }) => <blockquote style={{ borderLeft: '3px solid var(--amber)', paddingLeft: '12px', margin: '0.5em 0', color: 'var(--text-dim)', fontStyle: 'italic' }}>{children}</blockquote>,
                    hr: () => <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '1em 0' }} />,
                    strong: ({ children }) => <strong style={{ color: 'var(--text)', fontWeight: 600 }}>{children}</strong>,
                    em: ({ children }) => <em style={{ color: 'var(--text-dim)' }}>{children}</em>,
                    table: ({ children }) => <table style={{ width: '100%', borderCollapse: 'collapse', margin: '0.5em 0', fontSize: '0.8rem' }}>{children}</table>,
                    th: ({ children }) => <th style={{ border: '1px solid var(--border)', padding: '6px 10px', textAlign: 'left', fontWeight: 600, background: 'var(--surface)' }}>{children}</th>,
                    td: ({ children }) => <td style={{ border: '1px solid var(--border)', padding: '6px 10px' }}>{children}</td>,
                  }}
                />
              </div>
            ) : (
              <pre style={{
                padding: '16px 20px',
                fontFamily: 'var(--font-mono)',
                fontSize: '0.8125rem',
                color: 'var(--text)',
                margin: 0,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                lineHeight: 1.7,
              }}>
                {fileContent}
              </pre>
            )}
          </div>
        </div>
      )}

      </div>{/* end splitContainerRef wrapper */}
    </div>
  );
}
