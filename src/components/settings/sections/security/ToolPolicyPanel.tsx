import type { ToolPresentationPayload } from '@/types/chat';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, CircleAlert, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/services/api';
import { shouldRenderTool } from '@/config/tool-rendering';
import { useToolVisibility } from '@/hooks/use-tool-visibility';
import { useAuthStore } from '@/stores/auth.store';
import { GlobalCodeModeControl } from './GlobalCodeModeControl';

type NativeProfile = 'minimal' | 'coding' | 'messaging' | 'full';
type Tool = { presentation?: Pick<ToolPresentationPayload, 'origin' | 'visibility'>; name: string; label: string; description: string; origin: string; group: string; parameters: Record<string, unknown>; profiles: NativeProfile[]; require_approval: boolean; approval_locked: boolean };
type AccessProfile = { revision: string; id: string; name: string; base_profile: NativeProfile; also_allow: string[]; deny: string[] };
type Snapshot = { revision: string | null; active_profile_id: string | null; active_native_profile: NativeProfile; native_catalog_source: 'gateway' | 'fallback'; profiles: AccessProfile[]; catalog: Tool[] };

const nativeProfiles: Array<{ id: `native:${NativeProfile}`; label: string }> = [
  { id: 'native:minimal', label: 'OpenClaw · Minimal' }, { id: 'native:coding', label: 'OpenClaw · Coding' },
  { id: 'native:messaging', label: 'OpenClaw · Messaging' }, { id: 'native:full', label: 'OpenClaw · Full' },
];
function sourceIcon(origin: string): string { return origin === 'openclaw_native' ? '◫' : origin === 'external_mcp' ? '↗' : origin === 'openclaw_plugin' ? '🧩' : origin === 'unknown' ? '?' : origin === 'micelclaw_system' ? '◆' : '✦'; }
function title(value: string): string { return value.charAt(0).toUpperCase() + value.slice(1); }

const positiveStatus = 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15';
const negativeStatus = 'border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/15';
const disabledStatus = 'cursor-not-allowed opacity-60';
// Core may use two 15-second Gateway reads and a 4-second schema read.
const TOOL_POLICY_TIMEOUT = 36_000;

export function ToolPolicyPanel() {
  const role = useAuthStore((state) => state.user?.role);
  const canEdit = role === 'owner' || role === 'admin';
  const {
    visibility,
    visibilityProfiles,
    activeVisibilityProfileId,
    setPreset,
    selectVisibilityProfile,
    createVisibilityProfile,
    toggleTool,
  } = useToolVisibility();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());
  const [selectedProfile, setSelectedProfile] = useState('');
  const [accessProfileName, setAccessProfileName] = useState('');
  const [visibilityProfileName, setVisibilityProfileName] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    void api.get<{ data: Snapshot }>('/security/tool-policy', undefined, {
      signal: request.signal, timeout: TOOL_POLICY_TIMEOUT,
    }).then((response) => {
      if (request.signal.aborted) return;
      setSnapshot(response.data);
      setSelectedProfile(response.data.active_profile_id ?? `native:${response.data.active_native_profile}`);
    }).catch((error: unknown) => {
      if (!request.signal.aborted) toast.error(error instanceof Error ? error.message : 'No se pudo cargar la política de herramientas');
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [attempt]);

  const tools = useMemo(() => (snapshot?.catalog ?? []).filter((tool) => `${tool.name} ${tool.description} ${tool.group}`.toLowerCase().includes(query.toLowerCase())), [snapshot, query]);
  const toolGroups = useMemo(() => {
    const groups = new Map<string, Tool[]>();
    for (const tool of tools) {
      const label = tool.group.trim() || 'Otras herramientas';
      groups.set(label, [...(groups.get(label) ?? []), tool]);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [tools]);
  const activeProfile = snapshot?.profiles.find((profile) => profile.id === selectedProfile);

  const refreshPolicy = async () => {
    const response = await api.get<{ data: Snapshot }>('/security/tool-policy', undefined, { timeout: TOOL_POLICY_TIMEOUT });
    setSnapshot(response.data);
  };

  const updateApproval = async (tool: Tool) => {
    if (!canEdit || tool.approval_locked) return;
    try {
      const response = await api.patch<{ data: { require_approval: boolean } }>(`/security/tool-policy/approvals/${encodeURIComponent(tool.name)}`, { require_approval: !tool.require_approval });
      setSnapshot((previous) => previous ? { ...previous, catalog: previous.catalog.map((item) => item.name === tool.name ? { ...item, require_approval: response.data.require_approval } : item) } : previous);
      await refreshPolicy();
      toast.success(response.data.require_approval ? 'La herramienta pedirá aprobación' : 'La herramienta queda autorizada por la política');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'No se pudo guardar la aprobación'); }
  };
  const activate = async () => {
    if (!selectedProfile || !canEdit || !snapshot?.revision) return;
    try {
      if (selectedProfile.startsWith('native:')) {
        const baseProfile = selectedProfile.slice('native:'.length) as NativeProfile;
        await api.post('/security/tool-policy/native-profile', { base_profile: baseProfile, expected_revision: snapshot.revision });
        setSnapshot((previous) => previous ? { ...previous, active_profile_id: null, active_native_profile: baseProfile } : previous);
      } else {
        if (!activeProfile) return;
        await api.post(`/security/tool-policy/profiles/${selectedProfile}/activate`, {
          expected_revision: snapshot.revision, expected_profile_revision: activeProfile.revision,
        });
        setSnapshot((previous) => previous ? { ...previous, active_profile_id: selectedProfile } : previous);
      }
      await refreshPolicy();
      toast.success('Perfil de acceso aplicado a OpenClaw');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'No se pudo activar el perfil'); }
  };
  const createProfile = async () => {
    const name = accessProfileName.trim(); if (!name || !canEdit) return;
    try {
      const response = await api.post<{ data: AccessProfile }>('/security/tool-policy/profiles', { name, base_profile: 'coding', also_allow: [], deny: [] });
      setSnapshot((previous) => previous ? { ...previous, profiles: [...previous.profiles, response.data] } : previous);
      setSelectedProfile(response.data.id); setAccessProfileName('');
      await refreshPolicy();
      toast.success('Perfil creado. Ajusta sus herramientas y actívalo cuando esté listo.');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'No se pudo crear el perfil'); }
  };
  const selectVisibility = (value: string) => {
    if (value.startsWith('preset:')) {
      setPreset(value.slice('preset:'.length) as typeof visibility.preset);
      return;
    }
    selectVisibilityProfile(value);
  };
  const createDisplayProfile = () => {
    const profile = createVisibilityProfile(visibilityProfileName);
    if (!profile) {
      toast.error('Escribe un nombre para el perfil de visualización');
      return;
    }
    setVisibilityProfileName('');
    toast.success(`Perfil de visualización “${profile.name}” creado en este navegador`);
  };
  const toggleAccess = async (tool: Tool) => {
    if (!canEdit || !activeProfile || !snapshot?.revision || !['openclaw_native', 'micelclaw_system'].includes(tool.origin)) return;
    const baseHas = tool.profiles.includes(activeProfile.base_profile);
    const allow = new Set(activeProfile.also_allow ?? []); const deny = new Set(activeProfile.deny ?? []);
    const enabled = !deny.has(tool.name) && (allow.has(tool.name) || baseHas);
    if (enabled) { allow.delete(tool.name); if (baseHas) deny.add(tool.name); } else { deny.delete(tool.name); if (!baseHas) allow.add(tool.name); }
    try {
      const response = await api.patch<{ data: AccessProfile }>(`/security/tool-policy/profiles/${activeProfile.id}`, {
        also_allow: [...allow].sort(), deny: [...deny].sort(),
        expected_revision: snapshot.revision, expected_profile_revision: activeProfile.revision,
      });
      setSnapshot((previous) => previous ? { ...previous, profiles: previous.profiles.map((profile) => profile.id === response.data.id ? response.data : profile) } : previous);
      await refreshPolicy();
      toast.success(snapshot?.active_profile_id === activeProfile.id ? 'Cambio aplicado al perfil activo' : 'Cambio guardado en el perfil seleccionado');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'No se pudo actualizar el acceso'); }
  };
  const setToolVisibility = (tool: Tool) => toggleTool(tool.name, !shouldRenderTool(tool.name, visibility, tool.presentation));
  const toggleGroup = (group: string) => setOpenGroups((previous) => {
    const next = new Set(previous);
    if (next.has(group)) next.delete(group); else next.add(group);
    return next;
  });

  const visibilityControls = (
      <div className="flex flex-wrap items-end gap-3">
        <span className="rounded border border-[var(--border)] px-2 py-1 text-[10px] font-medium uppercase text-[var(--text-muted)]">Este navegador</span>
        <label className="text-xs text-[var(--text-dim)]">Perfil de visibilidad del chat<select aria-label="Perfil de visibilidad del chat" value={activeVisibilityProfileId ?? `preset:${visibility.preset}`} onChange={(event) => selectVisibility(event.target.value)} className="ml-2 rounded border border-[var(--border)] bg-[var(--card)] p-1.5 text-[var(--text)]"><option value="preset:minimal">Mínima</option><option value="preset:default">Predeterminada</option><option value="preset:verbose">Detallada</option><option value="preset:custom">Personalizada</option>{visibilityProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></label>
        <input value={visibilityProfileName} onChange={(event) => setVisibilityProfileName(event.target.value)} placeholder="Nombre del perfil de visualización" className="rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-xs text-[var(--text)]" />
        <button type="button" onClick={createDisplayProfile} className="rounded border border-[var(--border)] px-2.5 py-1.5 text-xs text-[var(--text)]">+ Crear perfil de visualización</button>
        <span className="text-[11px] text-[var(--text-muted)]">Solo afecta a cómo ves las tools en este navegador.</span>
      </div>
  );
  if (loading && !snapshot) return <div className="space-y-4">{visibilityControls}<GlobalCodeModeControl /><p className="text-sm text-[var(--text-dim)]">Cargando catálogo de herramientas…</p></div>;
  if (!snapshot) return <div className="space-y-4">
    {visibilityControls}
    <GlobalCodeModeControl />
    <p className="flex items-center gap-2 text-sm text-[var(--danger)]"><CircleAlert size={16} />No se pudo cargar el catálogo.</p>
    <button type="button" onClick={() => setAttempt((value) => value + 1)} className="rounded border border-[var(--border)] px-2.5 py-1.5 text-xs text-[var(--text)]">Volver a intentar</button>
  </div>;
  return <div className="space-y-4">
    <header><h2 className="m-0 flex items-center gap-2 text-lg font-semibold text-[var(--text)]"><ShieldCheck size={19} className="text-[var(--amber)]" />Tools & permissions</h2><p className="mt-1 max-w-3xl text-sm text-[var(--text-dim)]">Choose available tools and which ones ask for permission. Chat visibility only changes what you see.</p><p className="mt-1 text-[11px] text-[var(--text-muted)]">Native catalog: {snapshot.native_catalog_source === 'gateway' ? 'live Gateway' : 'local compatibility inventory (Gateway unavailable)'}. Apps and MCP come from Core.</p></header>
    <GlobalCodeModeControl />
    <div className="space-y-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
      <div className="flex flex-wrap items-end gap-3 border-b border-[var(--border)] pb-3">
        <span className="rounded border border-[var(--border)] px-2 py-1 text-[10px] font-medium uppercase text-[var(--text-muted)]">Global access</span>
        <label className="text-xs text-[var(--text-dim)]">Tool access profile<select value={selectedProfile} onChange={(event) => setSelectedProfile(event.target.value)} className="ml-2 rounded border border-[var(--border)] bg-[var(--card)] p-1.5 text-[var(--text)]">{nativeProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.label}</option>)}{snapshot.profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name} · base {title(profile.base_profile)}</option>)}</select></label>
        <button type="button" disabled={!canEdit} onClick={() => void activate()} className="rounded border border-[var(--border)] px-2.5 py-1.5 text-xs text-[var(--text)] disabled:opacity-50">Aplicar acceso</button>
        {canEdit && <><input value={accessProfileName} onChange={(event) => setAccessProfileName(event.target.value)} placeholder="Nombre del perfil de acceso" className="rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-xs text-[var(--text)]" /><button type="button" onClick={() => void createProfile()} className="rounded border border-[var(--border)] px-2.5 py-1.5 text-xs text-[var(--text)]">+ Crear perfil de acceso</button></>}
      </div>
      {visibilityControls}
    </div>
    {!activeProfile && <p className="rounded border border-[var(--border)] bg-[var(--surface)] p-2 text-xs text-[var(--text-dim)]">Los perfiles nativos de OpenClaw son inmutables. Crea un perfil nombrado para añadir o retirar herramientas.</p>}
    <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar herramienta…" className="h-9 w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--card)] px-3 text-sm text-[var(--text)]" />
    <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--border)]"><table className="w-full min-w-[870px] text-left text-sm"><thead className="bg-[var(--surface)] text-xs text-[var(--text-dim)]"><tr><th className="p-3">Tool</th><th>Access · global</th><th>Show in chat · this browser</th><th>Ask permission · global</th></tr></thead><tbody>{toolGroups.map(([group, groupTools]) => {
      const groupOpen = query.trim().length > 0 || openGroups.has(group);
      const enabledCount = groupTools.filter((tool) => {
        const baseHas = activeProfile ? tool.profiles.includes(activeProfile.base_profile) : tool.profiles.includes(selectedProfile.replace('native:', '') as NativeProfile);
        return activeProfile ? !activeProfile.deny?.includes(tool.name) && (baseHas || activeProfile.also_allow?.includes(tool.name)) : baseHas;
      }).length;
      return <Fragment key={group}><tr className="border-t border-[var(--border)] bg-[var(--surface)]"><td colSpan={4} className="p-0"><button type="button" onClick={() => toggleGroup(group)} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-semibold text-[var(--text)] hover:bg-[var(--card)]"><ChevronDown size={15} className={groupOpen ? '' : '-rotate-90'} /><span>{title(group)}</span><span className="rounded-full bg-[var(--card)] px-1.5 py-0.5 text-[10px] font-normal text-[var(--text-muted)]">{groupTools.length}</span><span className="text-[10px] font-normal text-[var(--text-muted)]">{enabledCount} activas en el perfil</span></button></td></tr>{groupOpen && groupTools.map((tool) => {
      const baseHas = activeProfile ? tool.profiles.includes(activeProfile.base_profile) : tool.profiles.includes(selectedProfile.replace('native:', '') as NativeProfile);
      const enabled = activeProfile ? !activeProfile.deny?.includes(tool.name) && (baseHas || activeProfile.also_allow?.includes(tool.name)) : baseHas;
      const shown = shouldRenderTool(tool.name, visibility, tool.presentation);
      const profileLabel = enabled ? (baseHas ? 'Heredada' : 'Añadida') : 'Retirada';
      return <Fragment key={tool.name}><tr className="border-t border-[var(--border)]"><td className="p-3"><button type="button" onClick={() => setOpen(open === tool.name ? null : tool.name)} className="flex items-center gap-2 text-left text-[var(--text)]"><ChevronRight size={14} className={open === tool.name ? 'rotate-90' : ''} /><span aria-hidden>{sourceIcon(tool.presentation?.origin ?? tool.origin)}</span><span className="font-mono">{tool.name}</span></button><span className="ml-10 text-xs text-[var(--text-muted)]">{tool.description}</span></td><td><button type="button" disabled={!canEdit || !activeProfile} onClick={() => void toggleAccess(tool)} className={`rounded border px-2 py-1 text-xs disabled:opacity-50 ${enabled ? positiveStatus : negativeStatus}`}>{profileLabel}</button></td><td><button type="button" onClick={() => setToolVisibility(tool)} className={`rounded border px-2 py-1 text-xs ${shown ? positiveStatus : negativeStatus}`}>{shown ? 'Visible' : 'Oculta'}</button></td><td><button type="button" disabled={!canEdit || tool.approval_locked} onClick={() => void updateApproval(tool)} className={`rounded border px-2 py-1 text-xs ${tool.approval_locked ? `${positiveStatus} ${disabledStatus}` : tool.require_approval ? positiveStatus : negativeStatus}`}>{tool.approval_locked ? 'Exec · política separada' : tool.require_approval ? 'Sí' : 'No'}</button></td></tr>{open === tool.name && <tr className="border-t border-[var(--border)] bg-[var(--surface)]"><td colSpan={4} className="p-3 text-xs text-[var(--text-dim)]"><strong>Parámetros y capacidades</strong><p className="mt-1">Fuente: {tool.presentation?.origin ?? tool.origin} · grupo {tool.group}</p><pre className="mt-2 max-h-56 overflow-auto rounded bg-[var(--card)] p-2 text-[11px]">{JSON.stringify(tool.parameters, null, 2)}</pre></td></tr>}</Fragment>;
    })}</Fragment>})}</tbody></table></div>
  </div>;
}
