import { useCallback, useEffect, useRef, useState } from 'react';
import { GitBranch } from 'lucide-react';
import { AgentAvatar } from '@/components/shared/AgentAvatar';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/services/api';
import { getDeviceExecBindings, saveDeviceExecBindings, type ExecNodeBindingsSnapshot, type GatewayDeviceNode } from '@/services/gateway.service';

const GLOBAL = '';
type Changes = Record<string, string | null>;
type NodesProps = {
  nodes: GatewayDeviceNode[];
  inventoryFresh: boolean;
  inventoryPending: boolean;
  refreshInventory: () => Promise<void>;
};

function nodeReference(value: string, nodes: GatewayDeviceNode[]) {
  const key = (name: string) => name.normalize('NFC').toLowerCase()
    .replace(/(?=\p{M})\p{Emoji_Component}/gu, '')
    .replace(/(?<![\p{L}\p{M}\p{N}])\p{M}+/gu, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  const exact = nodes.find(node => node.node_id === value);
  if (exact) return { node: exact };
  const normalized = key(value);
  if (!normalized) return {};
  // Keep the authored reference. Resolve labels only for presentation.
  const names = nodes.filter(node => node.name && key(node.name) === normalized);
  const addresses = nodes.filter(node => node.remote_ip === value);
  const strongest = addresses.length ? addresses : names.length ? names : nodes.filter(node => value.length >= 6 && node.node_id.startsWith(value));
  const connected = strongest.filter(node => node.connected);
  const matches = connected.length ? connected : strongest;
  if (matches.length === 1) return { node: matches[0] };
  return { ambiguous: matches.length > 1 };
}

export function ExecBindings({ nodes, inventoryFresh, inventoryPending, refreshInventory, onAgents }: NodesProps & { onAgents: (agents: ExecNodeBindingsSnapshot['agents']) => void }) {
  const [snapshot, setSnapshot] = useState<ExecNodeBindingsSnapshot>();
  const [observed, setObserved] = useState<ExecNodeBindingsSnapshot>();
  const [draft, setDraft] = useState<Changes>({});
  const [loading, setLoading] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<string>();
  const alive = useRef(false);
  const request = useRef(0);
  const writing = useRef(false);

  const read = useCallback(async (compare = false) => {
    const generation = ++request.current;
    setLoading(true);
    setError(undefined);
    setStatus(undefined);
    try {
      const value = await getDeviceExecBindings();
      if (!alive.current || request.current !== generation) return;
      setReadFailed(false);
      if (compare) setObserved(value);
      else {
        setSnapshot(value);
        onAgents(value.agents);
        setDraft({});
        setBlocked(false);
        setObserved(undefined);
      }
    } catch (failure) {
      if (!alive.current || request.current !== generation) return;
      setReadFailed(true);
      if (failure instanceof ApiError && [401, 403].includes(failure.status ?? 0)) {
        setSnapshot(undefined); setDraft({}); setObserved(undefined); onAgents([]);
      }
      setError(failure instanceof ApiError && [401, 403].includes(failure.status ?? 0)
        ? 'Tu cuenta no tiene acceso a las asignaciones.'
        : 'No se pudo leer la asignación actual.');
    } finally {
      if (alive.current && request.current === generation) setLoading(false);
    }
  }, [onAgents]);
  useEffect(() => {
    alive.current = true;
    const timer = window.setTimeout(() => { void read(); }, 0);
    return () => { alive.current = false; window.clearTimeout(timer); };
  }, [read]);

  const dirty = Object.keys(draft).length > 0;
  const enabled = Boolean(snapshot?.writable && inventoryFresh && !loading && !saving && !blocked && !readFailed);
  const paired = nodes.filter(node => node.paired);
  const choices = paired.filter(node => node.commands.includes('system.run'));
  const inventoryNotice = !inventoryFresh ? (inventoryPending ? undefined : 'No se pudo confirmar qué nodos están disponibles.')
    : !paired.length ? 'No hay nodos emparejados con Gateway.'
    : !choices.length ? 'Hay nodos emparejados, pero ninguno anuncia system.run.'
    : choices.every(node => !node.connected) ? 'Los nodos con system.run están desconectados en este momento.'
    : undefined;
  const from = (data: ExecNodeBindingsSnapshot | undefined, id: string) => id === GLOBAL
    ? data?.default_node ?? null : data?.agents.find(agent => agent.id === id)?.node ?? null;
  const label = (value: string | null, id: string) => {
    if (!value) return id === GLOBAL ? 'Cualquier nodo' : 'Heredar la asignación predeterminada';
    if (!inventoryFresh) return value;
    const resolution = nodeReference(value, nodes);
    const node = resolution.node;
    if (resolution.ambiguous) return `${value} (referencia ambigua)`;
    if (!node || !choices.includes(node)) return `${value} (no disponible para exec)`;
    return `${node.name ?? node.node_id}${node.connected ? '' : ' (sin conexión)'}`;
  };
  function selection(id: string, accessibleName: string) {
    const current = Object.hasOwn(draft, id) ? draft[id] : from(snapshot, id);
    return <select aria-label={accessibleName} value={current ?? ''} disabled={!enabled} onChange={event => {
      const value = event.target.value || null;
      const next = { ...draft };
      if (from(snapshot, id) === value) delete next[id];
      else next[id] = value;
      setStatus(undefined);
      setError(undefined);
      setDraft(next);
    }}>
      <option value="">{label(null, id)}</option>
      {current && !choices.some(node => node.node_id === current) && <option value={current}>{label(current, id)}</option>}
      {choices.map(node => <option key={node.node_id} value={node.node_id}>
        {node.name && node.name !== node.node_id ? `${node.name} · ${node.node_id}` : node.node_id}{!node.connected ? ' (sin conexión)' : ''}
      </option>)}
    </select>;
  }

  async function save() {
    if (!snapshot || !enabled || !dirty || writing.current) return;
    writing.current = true;
    setSaving(true); setError(undefined); setStatus(undefined);
    try {
      const value = await saveDeviceExecBindings(snapshot.hash, Object.entries(draft).map(([id, nodeId]) => ({
        ...(id !== GLOBAL ? { agentId: id } : {}), nodeId,
      })));
      if (!alive.current) return;
      setSnapshot(value); setDraft({}); onAgents(value.agents);
      setStatus(value.applied === true ? 'Asignación guardada y revisión aplicada.'
        : 'Asignación guardada. Gateway aún no confirmó la revisión en ejecución.');
    } catch (failure) {
      if (!alive.current) return;
      setBlocked(true);
      if (failure instanceof ApiError && [401, 403].includes(failure.status ?? 0)) {
        setSnapshot(undefined); setDraft({}); onAgents([]);
      }
      setError(failure instanceof ApiError && failure.status === 409 ? 'La revisión cambió. El borrador sigue disponible para compararlo.'
        : failure instanceof ApiError && failure.status === 403 ? 'Tu cuenta ya no puede guardar esta asignación.'
        : 'Gateway no confirmó el guardado. Comprueba la revisión antes de continuar.');
    } finally {
      writing.current = false;
      if (alive.current) setSaving(false);
    }
  }

  return <section className="gateway-devices-card" aria-label="Asignación de nodo para exec">
    <div className="c05-heading"><h2 className="c05-row"><GitBranch size={16} aria-hidden /> Asignación de nodo para exec</h2>
      <p className="c05-muted">Elige un nodo que pueda ejecutar comandos (system.run). Asignarlo no concede permisos de ejecución.</p></div>
    {loading && <p role="status">Consultando asignaciones…</p>}
    {error && <p role="alert" className="c05-callout">{error}{readFailed && snapshot && ' Se muestra la última asignación consultada.'}</p>}
    {!error && status && <p role="status" className="c05-callout">{status}</p>}
    {snapshot && <>
      {!error && !status && !loading && (inventoryNotice || !snapshot.writable) && <p className="c05-callout">
        {inventoryNotice ?? 'Esta revisión de Gateway ofrece las asignaciones en modo de lectura.'}
      </p>}
      <label className="c05-field"><strong>Predeterminado del Gateway</strong>{selection(GLOBAL, 'Predeterminado del Gateway')}</label>
      <p className="c05-muted">Se aplica a los agentes que heredan este ajuste cuando exec usa un nodo.</p>
      <div>
        <h3>Por agente</h3>
        {snapshot.agents.length === 0 && <p className="c05-muted">Tu cuenta no tiene agentes propios configurados en Gateway.</p>}
        {snapshot.agents.map(agent => <div key={agent.id} className="c05-agent-row">
          <div className="c05-heading"><span className="c05-row"><AgentAvatar avatar={agent.avatar ?? null} name={agent.name} /><strong>{agent.name}</strong></span>
            <span className="c05-muted">{(Object.hasOwn(draft, agent.id) ? draft[agent.id] : agent.node) ? 'Asignación propia' : 'Hereda del Gateway'}</span>
          </div>
          <label><span className="sr-only">Asignación para {agent.name}</span>{selection(agent.id, `Asignación para ${agent.name}`)}</label>
        </div>)}
      </div>
    </>}
    {observed && <div className="c05-callout"><p>Última revisión consultada {observed.applied === true ? '· Aplicada por Gateway' : '· Aplicación sin confirmar'}</p>
      {Object.entries(draft).map(([id, node]) => <p key={id}>
        {id === GLOBAL ? 'Predeterminado' : observed.agents.find(agent => agent.id === id)?.name ?? 'Agente sin acceso'} · Actual {label(from(observed, id), id)} · Borrador {label(node, id)}
      </p>)}
    </div>}
    <div className="c05-actions">
      {snapshot && <Button size="sm" disabled={!enabled || !dirty} onClick={() => { void save(); }}>{saving ? 'Guardando…' : 'Guardar asignación'}</Button>}
      {(blocked || !snapshot || !dirty) && <Button size="sm" variant="outline" disabled={loading || saving}
        onClick={() => { void refreshInventory(); void read(blocked && dirty); }}>{blocked ? 'Comprobar asignación' : 'Actualizar'}</Button>}
      {dirty && <Button size="sm" variant="ghost" disabled={loading || saving} onClick={() => {
        setStatus(undefined);
        if (blocked) void read();
        else { setDraft({}); setError(undefined); }
      }}>Descartar borrador</Button>}
    </div>
  </section>;
}
