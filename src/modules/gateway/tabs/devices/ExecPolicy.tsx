import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ExecPolicyLabel } from './ExecPolicyHelp';
import { ApiError } from '@/services/api';
import { getDeviceExecPolicy, saveDeviceExecPolicy, type ExecPolicyDraft, type ExecPolicyFields, type ExecPolicySnapshot, type GatewayDeviceNode } from '@/services/gateway.service';

const GATEWAY = '';
const defaultsScope = '';
const decisions = [['deny', 'Denegar'], ['allowlist', 'Lista de permitidos'], ['full', 'Completo']] as const;
const asks = [['off', 'Desactivado'], ['on-miss', 'Si no está permitido'], ['always', 'Siempre']] as const;
type Fields = ExecPolicyDraft['fields'];
type Rule = { index: number; pattern?: string } | { pattern: string };
type PolicyState = {
  snapshot?: ExecPolicySnapshot;
  changes?: { scope: string; fields: Fields; rules?: Rule[] };
  error?: string;
  status?: string;
  blocked?: boolean;
  observed?: ExecPolicySnapshot;
};
type Labels = Array<{ id: string; name: string }>;
const sourceFields = {
  scope: { control: 'rule', label: 'Ámbito' },
  security: { control: 'security', label: 'Seguridad' },
  ask: { control: 'ask', label: 'Preguntar' },
  askFallback: { control: 'askFallback', label: 'Alternativa de confirmación' },
  autoAllowSkills: { control: 'skills', label: 'Permitir automáticamente las CLI de habilidades' },
} satisfies Record<keyof Fields | 'scope', { control: string; label: string }>;

export function ExecPolicy({ nodes, inventoryFresh, agents }: {
  nodes: GatewayDeviceNode[]; inventoryFresh: boolean; agents: Labels;
}) {
  const fieldPrefix = useId();
  const location = useLocation();
  const openedSource = useRef<string>(undefined);
  const [destination, setDestination] = useState(GATEWAY);
  const [scope, setScope] = useState(defaultsScope);
  const [byTarget, setByTarget] = useState<Record<string, PolicyState>>({});
  const [busy, setBusy] = useState<string[]>([]);
  const [confirm, setConfirm] = useState(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const destinationField = useRef<HTMLSelectElement>(null);
  const [pattern, setPattern] = useState('');
  const fieldToFocus = useRef<{ id: string; scope: string } | null>(null);
  const live = useRef(false);
  const work = useRef(new Set<string>());

  const update = useCallback((key: string, fn: (state: PolicyState) => PolicyState) => {
    if (live.current) setByTarget(previous => ({ ...previous, [key]: fn(previous[key] ?? {}) }));
  }, []);

  const read = useCallback(async (key: string, compare = false) => {
    if (work.current.has(key)) return;
    work.current.add(key); setBusy(current => [...current, key]);
    try {
      const snapshot = await getDeviceExecPolicy(key || undefined);
      update(key, state => compare ? { ...state, observed: snapshot, error: undefined } : { snapshot });
    } catch (failure) {
      const revoked = failure instanceof ApiError && [401, 403].includes(failure.status ?? 0);
      update(key, state => ({ ...(revoked ? {} : state), blocked: true, error: revoked
        ? 'Tu cuenta ya no puede consultar esta política.' : 'No se pudo consultar la política del destino.' }));
    } finally {
      work.current.delete(key);
      if (live.current) setBusy(current => current.filter(target => target !== key));
    }
  }, [update]);

  useEffect(() => {
    live.current = true;
    void read(GATEWAY);
    return () => { live.current = false; };
  }, [read]);

  const state = byTarget[destination];
  const snapshot = state?.snapshot;
  const editable = snapshot && !snapshot.read_only ? snapshot : undefined;
  const chosenAgent = editable?.agents.find(agent => agent.agent_id === scope);
  const wildcard = editable?.agents.find(agent => agent.agent_id === '*');
  const draft = state?.changes;
  const viewingOtherScope = Boolean(draft && draft.scope !== scope);
  const fields = (!viewingOtherScope && draft?.fields) || {};
  const values = scope === defaultsScope ? editable?.defaults : chosenAgent;
  const targetLabel = destination ? 'del nodo' : 'del Gateway';
  const baseLabel = `Base ${targetLabel}`;
  const scopeLabel = scope === defaultsScope ? baseLabel
    : scope === '*' ? `Regla general ${targetLabel}`
    : `Regla de ${agents.find(agent => agent.id === scope)?.name ?? 'este agente'}`;
  const available = nodes.filter(node => node.paired && node.connected &&
    ['system.execApprovals.get', 'system.execApprovals.set'].every(command => node.commands.includes(command)));
  const validDestination = !destination || (inventoryFresh && available.some(node => node.node_id === destination));
  const canEdit = Boolean(editable && validDestination && !busy.includes(destination) && !state?.blocked && !viewingOtherScope);

  useEffect(() => {
    if (openedSource.current === location.key) return;
    const params = new URLSearchParams(location.search);
    const field = params.get('exec_field');
    if (!field || !Object.hasOwn(sourceFields, field)) return;
    const target = params.get('exec_node') ?? GATEWAY;
    const sourceScope = params.get('exec_scope') ?? defaultsScope;
    if (target && (!inventoryFresh || !nodes.some(node => node.node_id === target && node.paired && node.connected &&
      ['system.execApprovals.get', 'system.execApprovals.set'].every(command => node.commands.includes(command))))) return;
    if (sourceScope && sourceScope !== '*' && !agents.some(agent => agent.id === sourceScope)) return;
    if (target !== destination) {
      setDestination(target);
      if (!byTarget[target]?.snapshot) void read(target);
      return;
    }
    if (!editable) return;
    openedSource.current = location.key;
    fieldToFocus.current = {
      id: `${fieldPrefix}-${sourceFields[field as keyof typeof sourceFields].control}-field`,
      scope: sourceScope,
    };
    setScope(sourceScope);
    if (sourceScope !== scope) setPattern('');
  }, [location.key, location.search, destination, scope, inventoryFresh, nodes, agents, byTarget, editable, read, fieldPrefix]);

  useEffect(() => {
    const target = fieldToFocus.current;
    if (!target || !editable || target.scope !== scope) return;
    const element = document.getElementById(target.id);
    if (!element) return;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    fieldToFocus.current = null;
  });

  function viewScope(value: string) {
    if (scope === value) return;
    fieldToFocus.current = { id: `${fieldPrefix}-rule-field`, scope: value };
    setScope(value);
    setPattern('');
  }

  function inherited(name: keyof ExecPolicyFields) {
    if (scope && scope !== '*' && wildcard?.[name] !== undefined)
      return { value: wildcard[name], label: `Regla general ${targetLabel}`, scope: '*', native: false };
    if (scope && editable?.defaults[name] !== undefined)
      return { value: editable.defaults[name], label: baseLabel, scope: defaultsScope, native: false };
    const value = editable?.resolved_defaults[name];
    return { value, label: value === undefined ? 'Origen sin confirmar' : `Valor nativo ${targetLabel}`,
      scope: defaultsScope, native: true };
  }

  function policyLocation(name: keyof typeof sourceFields, sourceScope: string) {
    const params = new URLSearchParams({ tab: 'devices', exec_field: name });
    if (destination) params.set('exec_node', destination);
    if (sourceScope) params.set('exec_scope', sourceScope);
    return { pathname: location.pathname, search: `?${params}` };
  }

  function fieldSource(name: keyof Fields, from: keyof ExecPolicyFields, value: unknown) {
    const source = inherited(from);
    const changed = Object.hasOwn(fields, name);
    const label = value == null ? source.label : scopeLabel;
    const canFollow = value == null && source.value !== undefined && source.scope !== scope;
    const linkLabel = source.native ? `Configurar en la base ${targetLabel}` : label;
    return <span className="c05-policy-source">
      {changed && 'Borrador · '}
      {(!canFollow || source.native) && label}
      {canFollow && <Link to={policyLocation(name, source.scope)}
        aria-label={`${linkLabel} · ${sourceFields[name].label}`}>{linkLabel}</Link>}
    </span>;
  }

  function changeTarget(value: string) {
    setDestination(value);
    setScope(byTarget[value]?.changes?.scope ?? defaultsScope);
    setPattern('');
    if (!byTarget[value]?.snapshot) void read(value);
  }
  function changeFields(next: Fields) {
    update(destination, current => ({ ...current, status: undefined, changes: { ...current.changes, scope, fields: { ...fields, ...next } } }));
  }
  const rules: Rule[] = (!viewingOtherScope && draft?.rules) || chosenAgent?.allowlist || [];
  function changeRules(next: Rule[]) {
    update(destination, current => ({ ...current, status: undefined, changes: { scope, fields, rules: next } }));
  }
  function policySelect(name: 'security' | 'ask' | 'askFallback', from: 'security' | 'ask' | 'ask_fallback', options: readonly (readonly [string, string])[]) {
    const value = Object.hasOwn(fields, name) ? fields[name] : values?.[from];
    const inheritLabel = options.find(option => option[0] === inherited(from).value)?.[1];
    const id = `${fieldPrefix}-${name}`;
    return <div className="c05-field c05-policy-target" id={`${id}-field`} tabIndex={-1} aria-labelledby={`${id}-label`}>
      <ExecPolicyLabel field={name} htmlFor={id} /><select id={id} aria-describedby={`${id}-source`} value={value ?? ''} disabled={!canEdit} onChange={event => changeFields({ [name]: event.target.value || null })}>
      <option value="">{inheritLabel ? `Heredar · ${inheritLabel}` : 'Heredar'}</option>
      {value && !options.some(option => option[0] === value) && <option value={value}>{value}</option>}
      {options.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
    </select><div id={`${id}-source`}>{fieldSource(name, from, value)}</div></div>;
  }
  async function save() {
    const key = destination;
    if (!canEdit || !editable || !draft || work.current.has(key)) return;
    work.current.add(key); setBusy(current => [...current, key]);
    try {
      const observed = await saveDeviceExecPolicy({
        baseHash: editable.hash, nodeId: key || undefined, scope: draft.scope || undefined,
        fields: draft.fields, allowlist: draft.rules?.map(rule => 'index' in rule ? { index: rule.index } : { pattern: rule.pattern }),
      });
      update(key, () => ({ snapshot: observed, status: 'Política guardada y verificada en el destino.' }));
    } catch (failure) {
      const revoked = failure instanceof ApiError && [401, 403].includes(failure.status ?? 0);
      update(key, state => ({ ...(revoked ? {} : state), blocked: true,
        error: revoked ? 'Tu cuenta ya no puede editar la política.'
          : failure instanceof ApiError && failure.status === 409 ? 'La política cambió. Se conserva el borrador para compararlo.'
          : 'Gateway no confirmó el guardado. Comprueba el destino antes de continuar.' }));
    } finally {
      work.current.delete(key);
      if (live.current) setBusy(current => current.filter(target => target !== key));
    }
  }

  const auto = Object.hasOwn(fields, 'autoAllowSkills') ? fields.autoAllowSkills : values?.auto_allow_skills;
  const inheritedAuto = inherited('auto_allow_skills').value;
  const skillsId = `${fieldPrefix}-skills`;
  return <section className="gateway-devices-card" aria-label="Aprobaciones de ejecución">
    <div className="c05-heading"><h2 className="c05-row"><ShieldCheck size={16} aria-hidden /> Aprobaciones de ejecución</h2>
      <p className="c05-muted">Cada Gateway o nodo tiene su propia política. También se aplican las restricciones de Micelclaw en Agentes → Seguridad y las del equipo.</p></div>
    <div className="c05-grid">
      <div className="c05-field"><ExecPolicyLabel field="destination" htmlFor={`${fieldPrefix}-destination`} /><select ref={destinationField} id={`${fieldPrefix}-destination`} value={destination} onChange={event => changeTarget(event.target.value)}>
        <option value="">Gateway</option>
        {destination && !available.some(node => node.node_id === destination) && <option value={destination}>Nodo no disponible</option>}
        {available.map(node => <option key={node.node_id} value={node.node_id}>{node.name ?? node.node_id} · {node.node_id}</option>)}
      </select></div>
      <div className="c05-field">
        <ExecPolicyLabel field="scope" htmlFor={`${fieldPrefix}-scope`} />
        <select id={`${fieldPrefix}-scope`} value={scope} disabled={!editable || Boolean(draft)}
          onChange={event => { setScope(event.target.value); setPattern(''); }}>
          <option value="">Predeterminado del destino</option><option value="*">Todos los agentes (regla general)</option>
          {agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
        </select>
        {editable && (scope
          ? <div className="c05-policy-source"><Link to={policyLocation('scope', defaultsScope)}>
            { `Configurar la base ${targetLabel}` }
          </Link></div>
          : <p className="c05-muted">Aquí se configuran los valores predeterminados del destino.</p>)}
      </div>
    </div>
    {!validDestination && <p role="status" className="c05-callout">El destino no está disponible. Se conservan los cambios locales.</p>}
    {busy.includes(destination) && <p role="status">{editable ? 'Comprobando el destino…' : 'Cargando la política…'}</p>}
    {state?.error && <p role="alert" className="c05-callout">{state.error}</p>}
    {state?.status && <p role="status" className="c05-callout">{state.status}</p>}
    {draft && viewingOtherScope && <div className="c05-callout c05-row c05-between">
      <p>Estás consultando el origen. Tu borrador sigue disponible.</p>
      <Button size="sm" variant="outline" onClick={() => viewScope(draft.scope)}>Volver al borrador</Button>
    </div>}
    {snapshot?.read_only && <div className="c05-callout">
      <p>Política nativa del host · Solo lectura · {snapshot.enabled ? 'Activada' : 'Desactivada'}</p>
      {snapshot.default_action && <p>Acción predeterminada {snapshot.default_action}</p>}
      <ul className="c05-rules">{snapshot.rules.map((rule, index) => <li key={index}>
        {[rule.action, rule.pattern, rule.description, rule.shells?.join(', '), rule.enabled === false ? 'Desactivada' : undefined].filter(Boolean).join(' · ')}
      </li>)}</ul>
    </div>}
    {editable && <>
      <h3 className="c05-policy-rule-heading c05-policy-target" id={`${fieldPrefix}-rule-field`} tabIndex={-1}>{scopeLabel}</h3>
      <div className="c05-grid">
        {policySelect('security', 'security', decisions)}
        {policySelect('ask', 'ask', asks)}
        {policySelect('askFallback', 'ask_fallback', decisions)}
        <div className="c05-field c05-policy-target" id={`${skillsId}-field`} tabIndex={-1} aria-labelledby={`${skillsId}-label`}>
          <ExecPolicyLabel field="skills" htmlFor={skillsId} />
          <select id={skillsId} aria-describedby={`${skillsId}-source`} value={auto == null ? '' : String(auto)} disabled={!canEdit} onChange={event => changeFields({
            autoAllowSkills: event.target.value === '' ? null : event.target.value === 'true',
          })}>
            <option value="">{typeof inheritedAuto === 'boolean' ? `Heredar · ${inheritedAuto ? 'Sí' : 'No'}` : 'Heredar'}</option>
            <option value="true">Sí</option><option value="false">No</option>
          </select>
          <div id={`${skillsId}-source`}>{fieldSource('autoAllowSkills', 'auto_allow_skills', auto)}</div>
        </div>
      </div>
      {scope && <div>
        <h3>Lista de permitidos</h3>
        <ul className="c05-rules">{rules.map((rule, index) => <li className="c05-row c05-between" key={index}>
          <span>{rule.pattern ?? 'Regla existente'}</span><Button size="sm" variant="ghost" disabled={!canEdit} aria-label={`Retirar regla ${index + 1}`}
            onClick={() => changeRules(rules.filter((_, position) => position !== index))}>Retirar</Button>
        </li>)}</ul>
        <label className="c05-field">Patrón de la regla<input value={pattern} maxLength={1024} disabled={!canEdit} onChange={event => setPattern(event.target.value)} /></label>
        <Button size="sm" variant="outline" disabled={!canEdit || !pattern.trim()} onClick={() => {
          changeRules([...rules, { pattern: pattern.trim() }]); setPattern('');
        }}>Añadir patrón</Button>
      </div>}
    </>}
    {state?.observed && <div className="c05-callout">
      <p>Política observada en la nueva consulta {state.observed.read_only ? '· Solo lectura' : '· Se conserva la revisión original del borrador'}</p>
      {!state.observed.read_only && !viewingOtherScope && (() => {
        const observed = scope ? state.observed.agents.find(agent => agent.agent_id === scope) : state.observed.defaults;
        return <p>Seguridad {observed?.security ?? 'heredada'} · Preguntar {observed?.ask ?? 'heredado'} · Alternativa {observed?.ask_fallback ?? 'heredada'}</p>;
      })()}
    </div>}
    <div className="c05-actions">
      {editable && <Button size="sm" disabled={!canEdit || !draft} ref={saveButton} onClick={() => { setConfirm(true); }}>Guardar política</Button>}
      <Button size="sm" variant="outline" disabled={busy.includes(destination) || Boolean(draft && !state?.blocked)} onClick={() => {
        void read(destination, Boolean(draft));
      }}>{state?.blocked ? 'Comprobar política' : 'Actualizar política'}</Button>
      {draft && !viewingOtherScope && <Button size="sm" variant="ghost" disabled={busy.includes(destination)} onClick={() => {
        if (state?.blocked) void read(destination);
        else update(destination, current => ({ snapshot: current.snapshot }));
      }}>Descartar cambios de política</Button>}
    </div>
    <Dialog open={confirm} onOpenChange={setConfirm}>
      <DialogContent className="c05-dialog" style={{ width: 'min(94vw, 480px)' }}
        onCloseAutoFocus={event => { event.preventDefault(); (saveButton.current?.disabled ? destinationField.current : saveButton.current)?.focus(); }}>
        <DialogTitle>Confirmar política de ejecución</DialogTitle>
        <DialogDescription>
          Se guardará la política de {destination ? available.find(node => node.node_id === destination)?.name ?? 'este nodo' : 'Gateway'}
          {' · '}{scope === '*' ? 'todos los agentes' : agents.find(agent => agent.id === scope)?.name ?? 'ámbito predeterminado'}.
          Las decisiones pueden cambiar qué comandos requieren aprobación en ese destino.
        </DialogDescription>
        <div className="c05-actions">
          <Button size="sm" variant="outline" onClick={() => setConfirm(false)}>Cancelar</Button>
          <Button size="sm" disabled={!canEdit} onClick={() => { setConfirm(false); void save(); }}>Confirmar guardado</Button>
        </div>
      </DialogContent>
    </Dialog>
  </section>;
}
