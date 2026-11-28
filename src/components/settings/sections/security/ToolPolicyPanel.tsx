import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import type { ToolPresentationPayload } from '@/types/chat';
import { api } from '@/services/api';
import { shouldRenderTool, toolEmoji } from '@/config/tool-rendering';
import { isBaseTool, presetHasTool, selectionHasTool, toggleToolSelection, TOOL_PRESETS } from '@/config/tool-access';
import type { BaseToolSelection, ProfileTool, ToolPreset } from '@/config/tool-access';
import { useToolVisibility } from '@/hooks/use-tool-visibility';
import { useAuthStore } from '@/stores/auth.store';
import { GlobalCodeModeControl } from './GlobalCodeModeControl';

interface Tool extends ProfileTool {
  presentation?: Pick<ToolPresentationPayload, 'origin' | 'visibility' | 'canonical_name' | 'domain'>;
  label: string;
  description: string;
  group: string;
  parameters: Record<string, unknown>;
  require_approval: boolean;
  approval_locked: boolean;
}
interface AccessProfile extends Omit<BaseToolSelection, 'profile'> {
  revision: string;
  id: string;
  name: string;
  base_profile: ToolPreset;
}
interface Snapshot {
  revision: string | null;
  active_profile_id: string | null;
  active_native_profile: ToolPreset;
  native_catalog_source: 'gateway' | 'fallback';
  profiles: AccessProfile[];
  catalog: Tool[];
}
interface Draft {
  selection: BaseToolSelection;
  id: string;
  revision: string;
  globalRevision: string;
}
const ORIGIN_LABELS: Record<string, string> = {
  openclaw_native: 'OpenClaw Native Tools',
  micelclaw_system: 'Micelclaw System Tools',
  micelclaw_app: 'Micelclaw OS · Tools por app',
  external_mcp: 'Conexiones MCP',
  openclaw_plugin: 'Plugins de OpenClaw',
  unknown: 'Otras herramientas',
};
const TIMEOUT = 55_000;
const WRITE_TIMEOUT = 120_000;
const control = 'rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-xs text-[var(--text)] disabled:opacity-50';
const affirmative = 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
const negative = 'border-rose-500/30 bg-rose-500/10 text-rose-300';

const title = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const appliedKey = (s: Snapshot) => s.active_profile_id ?? `native:${s.active_native_profile}`;
const readPolicy = async (signal?: AbortSignal) => (
  await api.get<{ data: Snapshot }>('/security/tool-policy', undefined, { signal, timeout: TIMEOUT })
).data;
const fromProfile = (p: AccessProfile): BaseToolSelection =>
  ({ profile: p.base_profile, also_allow: p.also_allow, deny: p.deny });

export function ToolPolicyPanel() {
  const role = useAuthStore(state => state.user?.role);
  const canEdit = role === 'owner' || role === 'admin';
  const { visibility, visibilityProfiles, activeVisibilityProfileId, setPreset,
    selectVisibilityProfile, createVisibilityProfile, toggleTool } = useToolVisibility();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [create, setCreate] = useState<'access' | 'visibility' | null>(null);
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());
  const [operation, setOperation] = useState<string | null>('load');
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const createdReceipt = useRef<Pick<AccessProfile, 'id' | 'revision'> | null>(null);

  const perform = async (kind: string, action: (signal: AbortSignal) => Promise<void>) => {
    if (request.current) return;
    const current = new AbortController();
    request.current = current;
    setOperation(kind);
    setError(null);
    try { await action(current.signal); }
    catch (cause) {
      if (!current.signal.aborted) setError(cause instanceof Error ? cause.message : 'No se pudo confirmar el cambio.');
    } finally {
      if (request.current === current) {
        request.current = null;
        if (!current.signal.aborted) setOperation(null);
      }
    }
  };

  useEffect(() => {
    const current = new AbortController();
    request.current = current;
    void readPolicy(current.signal).then(value => {
      if (!current.signal.aborted) {
        setSnapshot(value);
        setSelected(appliedKey(value));
      }
    }).catch(cause => {
      if (!current.signal.aborted) setError(cause instanceof Error ? cause.message : 'No se pudo cargar el catálogo.');
    }).finally(() => {
      if (request.current === current) {
        request.current = null;
        if (!current.signal.aborted) setOperation(null);
      }
    });
    return () => { request.current?.abort(); request.current = null; };
  }, []);

  const profile = snapshot?.profiles.find(row => row.id === selected);
  const preset = TOOL_PRESETS.find(value => selected === `native:${value}`);
  const selection = draft?.selection ?? (profile ? fromProfile(profile) : preset ? { profile: preset, also_allow: [], deny: [] } : null);
  const busy = operation !== null;
  const groups = useMemo(() => {
    const origins = new Map<string, Map<string, Tool[]>>();
    for (const tool of snapshot?.catalog ?? []) {
      const byGroup = origins.get(tool.origin) ?? new Map<string, Tool[]>();
      origins.set(tool.origin, byGroup);
      const group = tool.group.trim() || 'Otros';
      byGroup.set(group, [...(byGroup.get(group) ?? []), tool]);
    }
    return [...origins.entries()].sort(([a], [b]) => {
      const keys = Object.keys(ORIGIN_LABELS);
      return (keys.indexOf(a) + keys.length) % keys.length - (keys.indexOf(b) + keys.length) % keys.length;
    });
  }, [snapshot]);

  const refresh = () => perform('load', async signal => {
    const current = await readPolicy(signal);
    if (signal.aborted) return;
    setSnapshot(current);
    const receipt = createdReceipt.current;
    if (receipt && current.profiles.some(row => row.id === receipt.id && row.revision === receipt.revision)) {
      createdReceipt.current = null;
      setSelected(receipt.id);
      setDraft(null);
      setCreate(null);
      setName('');
      return;
    }
    setSelected(old => !old || !old.startsWith('native:') && !current.profiles.some(row => row.id === old) && !draft ? appliedKey(current) : old);
  });
  const editTool = (tool: Tool) => {
    if (!canEdit || busy || !profile || !snapshot?.revision || !selection || !isBaseTool(tool)) return;
    const pinned = draft ?? { selection, id: profile.id, revision: profile.revision, globalRevision: snapshot.revision };
    setDraft({ ...pinned, selection: toggleToolSelection(tool, pinned.selection) });
  };
  const saveDraft = () => draft && perform('save', async signal => {
    const { also_allow, deny } = draft.selection;
    await api.patch(`/security/tool-policy/profiles/${draft.id}`, {
      also_allow, deny, expected_revision: draft.globalRevision, expected_profile_revision: draft.revision,
    }, { signal, timeout: WRITE_TIMEOUT });
    const current = await readPolicy(signal);
    const saved = current.profiles.find(item => item.id === draft.id);
    if (!saved || JSON.stringify([saved.also_allow, saved.deny]) !== JSON.stringify([also_allow, deny])) {
      throw new Error('No se pudo confirmar la definición guardada.');
    }
    if (signal.aborted) return;
    setSnapshot(current);
    setDraft(null);
    toast.success('Cambios guardados');
  });
  const activate = () => {
    if (!snapshot?.revision || !canEdit || draft || (!profile && !preset)) return;
    const pinned = snapshot.revision;
    void perform('apply', async signal => {
      if (preset) await api.post('/security/tool-policy/native-profile', { base_profile: preset, expected_revision: pinned }, { signal, timeout: WRITE_TIMEOUT });
      else if (profile) await api.post(`/security/tool-policy/profiles/${profile.id}/activate`, {
        expected_revision: pinned, expected_profile_revision: profile.revision,
      }, { signal, timeout: WRITE_TIMEOUT });
      const current = await readPolicy(signal);
      if (appliedKey(current) !== selected) throw new Error('No se pudo confirmar el perfil aplicado.');
      if (signal.aborted) return;
      setSnapshot(current);
      toast.success('Perfil de acceso aplicado');
    });
  };
  const createProfile = () => {
    const label = name.trim();
    if (!label) return;
    if (create === 'visibility') {
      if (!createVisibilityProfile(label)) return;
      setCreate(null);
      setName('');
      return;
    }
    if (!canEdit || !selection?.profile) return;
    void perform('create', async signal => {
      const r = await api.post<{ data: AccessProfile }>('/security/tool-policy/profiles', {
        name: label, base_profile: selection.profile, also_allow: selection.also_allow, deny: selection.deny,
      }, { signal, timeout: WRITE_TIMEOUT });
      createdReceipt.current = { id: r.data.id, revision: r.data.revision };
      const current = await readPolicy(signal);
      if (!current.profiles.some(item => item.id === r.data.id && item.revision === r.data.revision)) {
        throw new Error('No se pudo confirmar el perfil creado.');
      }
      if (signal.aborted) return;
      setSnapshot(current);
      createdReceipt.current = null;
      setSelected(r.data.id);
      setDraft(null);
      setCreate(null);
      setName('');
    });
  };
  const updateApproval = (tool: Tool) => perform('approval', async signal => {
    await api.patch(`/security/tool-policy/approvals/${encodeURIComponent(tool.name)}`, {
      require_approval: !tool.require_approval,
    }, { signal, timeout: WRITE_TIMEOUT });
    const current = await readPolicy(signal);
    if (!current.catalog.some(row => row.name === tool.name && row.require_approval !== tool.require_approval)) {
      throw new Error('No se pudo confirmar el cambio de aprobación.');
    }
    if (!signal.aborted) setSnapshot(current);
  });
  const toggleGroup = (key: string) => setOpenGroups(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const startCreate = (kind: 'access' | 'visibility') => { setName(''); setCreate(kind); };

  const q = query.trim().toLowerCase();
  const openByQuery = q.length > 0;
  const applied = snapshot && (snapshot.profiles.find(row => row.id === snapshot.active_profile_id)?.name
    ?? title(snapshot.active_native_profile));

  return <section aria-label="Tools & permissions" aria-busy={busy} className="space-y-3">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <h2 className="m-0 flex items-center gap-2 text-lg font-semibold text-[var(--text)]">
        <ShieldCheck size={18} className="text-[var(--amber)]" />Tools & permissions
      </h2>
      <GlobalCodeModeControl />
    </header>
    <div className="space-y-2 rounded border border-[var(--border)] bg-[var(--surface)] p-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label htmlFor="tool-policy-access">Tool access profile · global</label>
        <select id="tool-policy-access" className={control} disabled={busy || !!draft || !snapshot} value={selected}
          onChange={event => setSelected(event.target.value)}>
          {TOOL_PRESETS.map(value => <option key={value} value={`native:${value}`}>OpenClaw · {title(value)}</option>)}
          {snapshot?.profiles.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
        {canEdit && <>
          <button type="button" className={control} onClick={activate} disabled={busy || !!draft || !selection || !snapshot?.revision}>Aplicar acceso</button>
          <button type="button" className={control} onClick={() => startCreate('access')} disabled={busy || !selection}>Crear perfil</button>
        </>}
        <span className="text-[var(--text-muted)]">{applied && `Aplicado · ${applied}`}{preset && ' · Preset inmutable'}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label htmlFor="tool-policy-visibility">Visibilidad del chat · este navegador</label>
        <select id="tool-policy-visibility" className={control} value={activeVisibilityProfileId ?? `preset:${visibility.preset}`}
          onChange={event => {
            const value = event.target.value;
            if (value.startsWith('preset:')) setPreset(value.slice(7) as typeof visibility.preset);
            else selectVisibilityProfile(value);
          }}>
          <option value="preset:minimal">Mínima</option><option value="preset:default">Predeterminada</option>
          <option value="preset:verbose">Detallada</option><option value="preset:custom">Personalizada</option>
          {visibilityProfiles.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
        <button type="button" className={control} onClick={() => startCreate('visibility')}>Crear perfil de visualización</button>
      </div>
      {create && <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); createProfile(); }}>
        <input aria-label={create === 'access' ? 'Nombre del perfil de acceso' : 'Nombre del perfil de visualización'}
          autoFocus maxLength={120} value={name} onChange={event => setName(event.target.value)} className={control} />
        <button className={control} disabled={busy || !name.trim()}>Crear</button>
        <button type="button" className={control} onClick={() => setCreate(null)}>Cancelar</button>
      </form>}
      {draft && <div className="flex items-center gap-2 text-xs">
        <span>Cambios sin guardar</span><button type="button" className={control} disabled={busy || !canEdit} onClick={() => void saveDraft()}>Guardar cambios</button>
        <button type="button" className={control} disabled={busy} onClick={() => setDraft(null)}>Descartar borrador</button>
      </div>}
    </div>
    {error && <div role="alert" className="flex flex-wrap items-baseline gap-2 text-xs text-[var(--danger)]">
      {error} <button type="button" className={control} disabled={busy} onClick={() => void refresh()}>Volver a leer</button>
    </div>}
    {!snapshot && !error && <p role="status" className="text-sm">Cargando catálogo de herramientas…</p>}
    {snapshot && <>
      <div className="flex items-center gap-2">
        <input aria-label="Buscar herramienta" value={query} onChange={event => setQuery(event.target.value)}
          placeholder="Buscar herramienta…" className={`${control} min-w-0 flex-1`} />
        <button type="button" className={control} onClick={() => { setQuery(''); setOpenGroups(new Set()); setOpen(null); }}>Colapsar todo</button>
      </div>
      {snapshot.native_catalog_source === 'fallback' && <p role="status" className="text-xs text-[var(--text-muted)]">Catálogo nativo en modo de compatibilidad. Recuento efectivo desconocido.</p>}
      <div className="overflow-x-auto rounded border border-[var(--border)]">
        <table className="w-full min-w-[750px] table-fixed text-left text-xs">
          <colgroup><col /><col className="w-28" /><col className="w-36" /><col className="w-36" /></colgroup>
          <thead className="bg-[var(--surface)] text-[var(--text-dim)]">
            <tr><th className="p-2">Tool</th><th>Access · global</th><th>Show in chat · this browser</th><th>Ask permission · global</th></tr>
          </thead>
          <tbody>{groups.map(([origin, byGroup]) => {
            const visible = [...byGroup.entries()].map(([label, tools]) => [label, tools.filter(tool =>
              !q || `${tool.name} ${tool.description} ${label} ${ORIGIN_LABELS[origin] ?? origin}`.toLowerCase().includes(q),
            )] as const).filter(([, tools]) => tools.length);
            if (!visible.length) return null;
            return <Fragment key={origin}>
              <tr className="bg-[var(--surface)]"><th scope="rowgroup" colSpan={4} className="border-t border-[var(--border)] px-2 py-1.5 text-[var(--text)]">{ORIGIN_LABELS[origin] ?? origin}</th></tr>
              {visible.map(([label, tools]) => {
                const groupKey = JSON.stringify([origin, label]);
                const expanded = openByQuery || openGroups.has(groupKey);
                const baseFamily = origin === 'openclaw_native' || origin === 'micelclaw_system';
                const known = selection && !(origin === 'openclaw_native' && snapshot.native_catalog_source === 'fallback');
                const count = baseFamily ? (known ? `${tools.filter(tool => selectionHasTool(tool, selection)).length}/${tools.length}` : 'Desconocido') : tools.length;
                return <Fragment key={groupKey}>
                  <tr className="border-t border-[var(--border)]">
                    <td colSpan={4} className="p-0">
                      <button type="button" aria-expanded={expanded} onClick={() => toggleGroup(groupKey)}
                        className="flex w-full items-center gap-2 px-2 py-1.5 text-left font-medium hover:bg-[var(--card)]">
                        <ChevronDown aria-hidden size={14} className={expanded ? '' : '-rotate-90'} />{title(label)}
                        <span className="text-[var(--text-muted)]">{count}</span>
                      </button>
                    </td>
                  </tr>
                  {expanded && tools.map((tool, index) => {
                    const row = JSON.stringify([origin, label, tool.name, index]);
                    const expandedRow = open === row;
                    const enabled = known && selectionHasTool(tool, selection);
                    const inPreset = selection?.profile ? presetHasTool(tool, selection.profile) : false;
                    const shown = shouldRenderTool(tool.name, visibility, tool.presentation);
                    return <Fragment key={row}>
                      <tr className="h-[33px] border-t border-[var(--border)]">
                        <td className="p-0">
                          <button type="button" aria-expanded={expandedRow} title={tool.description}
                            onClick={() => setOpen(expandedRow ? null : row)} className="flex min-w-0 w-full items-center gap-2 px-2 text-left">
                            <ChevronRight size={13} aria-hidden className={`shrink-0 ${expandedRow ? 'rotate-90' : ''}`} />
                            <span aria-hidden className="shrink-0 text-base leading-none">{toolEmoji(tool.name, tool.presentation ?? { origin: undefined, domain: tool.group })}</span>
                            <span className="max-w-[55%] shrink-0 truncate font-mono">{tool.name}</span>
                            <span className="truncate text-[var(--text-muted)]">{tool.description}</span>
                          </button>
                        </td>
                        <td>{isBaseTool(tool) ? <button type="button" className={`${control} ${known ? enabled ? affirmative : negative : ''}`}
                          aria-label={`Acceso a ${tool.name}`} disabled={busy || !canEdit || !profile || !known || !snapshot.revision}
                          onClick={() => editTool(tool)}>{known ? enabled ? inPreset ? 'Heredada' : 'Añadida' : 'Retirada' : 'Desconocido'}</button>
                          : <span className="text-[var(--text-muted)]">{tool.origin === 'micelclaw_app' ? 'Por app' : tool.origin === 'external_mcp' ? 'Por conexión' : 'Independiente'}</span>}</td>
                        <td><button type="button" aria-label={`Visibilidad de ${tool.name}`} className={`${control} ${shown ? affirmative : negative}`}
                          onClick={() => toggleTool(tool.name, !shown)}>{shown ? 'Visible' : 'Oculta'}</button></td>
                        <td><button type="button" aria-label={`Permiso para ${tool.name}`} className={`${control} ${tool.require_approval ? affirmative : negative}`}
                          disabled={busy || !canEdit || tool.approval_locked} onClick={() => void updateApproval(tool)}>
                          {tool.approval_locked ? 'Política separada' : tool.require_approval ? 'Sí' : 'No'}</button></td>
                      </tr>
                      {expandedRow && <tr className="border-t border-[var(--border)] bg-[var(--surface)]"><td colSpan={4} className="p-3 text-[var(--text-dim)]">
                        <strong>Parámetros y capacidades</strong><p>{tool.description}</p>
                        <p>Fuente {tool.presentation?.origin ?? tool.origin} · {tool.group}</p>
                        <pre className="mt-2 max-h-56 overflow-auto rounded bg-[var(--card)] p-2">{JSON.stringify(tool.parameters, null, 2)}</pre>
                      </td></tr>}
                    </Fragment>;
                  })}
                </Fragment>;
              })}
            </Fragment>;
          })}</tbody>
        </table>
      </div>
    </>}
  </section>;
}
