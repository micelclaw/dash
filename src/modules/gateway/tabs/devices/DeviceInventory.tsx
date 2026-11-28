import { useEffect, useRef, useState } from 'react';
import { Link2, RefreshCw, Server, Shield } from 'lucide-react';
import { formatFileSize } from '@/lib/file-utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { DeviceCard, deviceDate as date } from './DeviceCard';
import { ApiError } from '@/services/api';
import {
  getDeviceLinkStatus, operateGatewayDevice, type DeviceIdentity, type DeviceOperation,
  type DeviceOperationReceipt, type GatewayDeviceEntry, type GatewayDevicesWorkspace,
} from '@/services/gateway.service';

const actionLabels = {
  approve: 'Aprobar', reject: 'Rechazar', remove: 'Eliminar dispositivo', rename: 'Editar alias',
  rotate: 'Rotar credencial', revoke: 'Revocar credencial', link: 'Generar código de vinculación',
};
function inventorySignature(entry: GatewayDeviceEntry) {
  return entry.client_id && entry.platform && entry.mode
    ? JSON.stringify([entry.client_id, entry.platform.toLowerCase(), entry.mode, [...entry.roles].sort()]) : null;
}

const hostNumber = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });
function HostMeter({ name, used, total, detail, title }: {
  name: string; used: number; total: number; detail: string; title?: string;
}) {
  const percent = Math.max(0, Math.min(100, Math.round(used / total * 100)));
  return <div className="c05-host-meter" title={title}>
    <div className="c05-row c05-between"><strong>{name}</strong><span>{percent}%</span></div>
    <p>{detail}</p>
    <meter aria-label={name} aria-valuetext={`${percent} %. ${detail}`} min={0} max={100} value={percent}
      data-level={percent >= 92 ? 'high' : percent >= 75 ? 'medium' : 'low'} />
  </div>;
}

function Identity({ value }: { value: DeviceIdentity }) {
  return <span className="c05-heading"><strong>{value.name ?? value.client_id ?? 'Dispositivo sin nombre'}</strong>
    <span className="c05-muted">{[value.platform, value.mode, ...value.roles, value.version].filter(Boolean).join(' · ')}</span>
  </span>;
}

interface Props {
  data?: GatewayDevicesWorkspace;
  error?: string;
  pending: boolean;
  refresh: () => Promise<void>;
}
type Confirmation = { value: DeviceOperation; label: string; displayedRole?: string };
export function DeviceInventory({ data, error, pending, refresh }: Props) {
  const [alias, setAlias] = useState<{ entry: GatewayDeviceEntry; value: string }>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [secret, setSecret] = useState<DeviceOperationReceipt>();
  const [link, setLink] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [access, setAccess] = useState<'limited' | 'node' | 'voice-node'>('limited');
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [uncertain, setUncertain] = useState<DeviceOperation>();
  const active = useRef(false);
  const running = useRef(false);
  const focus = useRef<HTMLElement>(null);
  const refreshControl = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    if (!secret?.setup_id || !secret.expires_at_ms) return;
    const setupId = secret.setup_id;
    let live = true;
    let checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        const status = await getDeviceLinkStatus(setupId);
        if (!live || (!status.completed && !status.delivery_uncertain)) return;
        setSecret(undefined);
        setNotice({ text: status.completed ? 'Gateway confirmó la vinculación. Inventario actualizado.'
          : 'Gateway detectó la vinculación, pero no confirmó su entrega al dispositivo.', error: !status.completed });
        void refresh();
      } catch (failure) {
        if (!live) return;
        if (failure instanceof ApiError && [401, 403].includes(failure.status ?? 0)) {
          setSecret(undefined);
          setNotice({ text: 'El acceso al código de vinculación caducó.', error: true });
          void refresh();
        }
      } finally { checking = false; }
    };
    const poll = window.setInterval(() => { void check(); }, 2500);
    const expiry = window.setTimeout(() => {
      setSecret(undefined);
      setNotice({ text: 'El código caducó. Comprueba el inventario antes de generar otro.', error: true });
      void refresh();
    }, Math.min(2_147_483_647, Math.max(0, secret.expires_at_ms - Date.now())));
    return () => { live = false; window.clearTimeout(expiry); window.clearInterval(poll); };
  }, [secret, refresh]);

  function remember(control: HTMLElement) { focus.current = control; }
  const close = () => {
    setConfirmation(undefined);
    setAlias(undefined);
    setLink(false);
    setSecret(undefined);
  };
  async function operate(value: DeviceOperation) {
    if (running.current || error) return;
    running.current = true;
    setWorking(true);
    setNotice(undefined);
    try {
      const result = await operateGatewayDevice(value);
      if (!active.current) return;
      setConfirmation(undefined);
      setAlias(undefined);
      setLink(false);
      setUncertain(undefined);
      if ((result.token_delivery === 'in-band' && result.token) || result.setup_code) setSecret(result);
      else setNotice({ text: result.token_delivery === 'withheld-cross-device'
        ? 'Credencial rotada. Gateway entrega la nueva sólo al propio dispositivo. Si deja de conectarse, vincúlalo otra vez.'
        : value.action === 'rename' ? 'Alias guardado.'
          : 'Gateway confirmó la operación. Comprobando el inventario…' });
    } catch (failure) {
      if (!active.current) return;
      close();
      const unknown = !(failure instanceof ApiError && [400, 401, 403, 409].includes(failure.status ?? 0));
      if (unknown) setUncertain(value);
      setNotice({ text: unknown ? 'Gateway no confirmó el resultado. Comprueba el inventario. Si no recibiste la credencial nueva, no se puede recuperar desde aquí.'
        : failure instanceof Error ? failure.message : 'La operación fue rechazada.', error: true });
    } finally {
      if (active.current) {
        await refresh();
        if (active.current) setWorking(false);
      }
      running.current = false;
    }
  }

  const canAct = Boolean(data && !error && !working && !uncertain);
  const connected = data?.paired.filter(entry => entry.connected === true) ?? [];
  const remaining = data?.paired.filter(entry => entry.connected !== true) ?? [];
  const refreshButton = <Button ref={refreshControl} variant="outline" size="sm" disabled={pending} onClick={() => { void refresh(); }}><RefreshCw size={14} /> Actualizar</Button>;

  async function copyDeviceId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      if (active.current) setNotice({ text: 'ID del dispositivo copiado.' });
    } catch {
      if (active.current) setNotice({ text: 'No se pudo copiar el ID.', error: true });
    }
  }

  const connectedBySignature = new Map<string, GatewayDeviceEntry[]>();
  for (const entry of connected) {
    const signature = inventorySignature(entry);
    if (signature) connectedBySignature.set(signature, [...(connectedBySignature.get(signature) ?? []), entry]);
  }
  const previousById = new Map<string, GatewayDeviceEntry[]>();
  const standalone = remaining.filter(entry => {
    const signature = inventorySignature(entry);
    const match = signature ? connectedBySignature.get(signature) : undefined;
    if (entry.connected !== false || !match || match.length !== 1) return true;
    const current = match[0];
    if (!current?.approved_at_ms || !entry.approved_at_ms || current.approved_at_ms <= entry.approved_at_ms) return true;
    previousById.set(current.device_id, [...(previousById.get(current.device_id) ?? []), entry]);
    return false;
  });

  const device = (entry: GatewayDeviceEntry) => <DeviceCard key={entry.device_id} entry={entry}
    node={data?.nodes.find(node => node.node_id === entry.device_id)}
    expanded={expanded[entry.device_id] === true} canAct={canAct}
    onToggle={open => setExpanded(current => Boolean(current[entry.device_id]) === open ? current : { ...current, [entry.device_id]: open })}
    onCopy={id => { void copyDeviceId(id); }}
    onAlias={(selected, control) => { remember(control); setAlias({ entry: selected, value: selected.operator_label ?? '' }); }}
    onAction={(value, label, control, displayedRole) => { remember(control); setConfirmation({ value, label, displayedRole }); }} />;

  return <section className="gateway-devices-card" aria-label="Dispositivos emparejados">
    <div className="c05-row c05-between">
      <div className="c05-heading"><h2>Dispositivos emparejados</h2>
        {data && <p className="c05-muted">{data.paired.length} emparejados · {connected.length} conectados · {data.pending.length} pendientes</p>}
      </div>
      <div className="c05-actions">{refreshButton}{data?.linking_available && <Button size="sm" variant="outline" disabled={!canAct} onClick={event => {
        remember(event.currentTarget); setLink(true);
      }}><Link2 size={14} /> Vincular dispositivo</Button>}</div>
    </div>
    {error && <p role="alert" className="c05-callout">{error}{data && ' Se muestra la última lectura.'}</p>}
    {notice && <p role={notice.error ? 'alert' : 'status'} className="c05-callout">{notice.text}</p>}
    {uncertain && <div><Button size="sm" variant="outline" disabled={pending} onClick={async () => {
      await refresh();
      if (active.current) {
        setUncertain(undefined);
        setNotice({ text: 'Comprobación solicitada. Revisa el estado antes de decidir otra operación.' });
      }
    }}>Comprobar estado</Button></div>}
    {!data && pending && <p role="status">Cargando inventario…</p>}
    {data && <>
      <div className="c05-entry c05-row c05-between">
        <span className="c05-row"><Server size={16} aria-hidden /><strong>Host Gateway</strong>{data.host && <Identity value={data.host} />}</span>
        <span className="c05-badge" data-online={Boolean(data.host)}>{data.host ? 'En línea' : 'Sin confirmar'}</span>
      </div>
      {data.host && <div className="c05-host-meters c05-muted">
        {Boolean(data.host.cpu_count) && data.host.load_average?.[0] !== undefined &&
          <HostMeter name="Carga" used={data.host.load_average[0]} total={data.host.cpu_count!}
            detail={`${hostNumber.format(data.host.load_average[0])} de ${data.host.cpu_count} CPU`}
            title={`Carga media durante 1, 5 y 15 min · ${data.host.load_average.slice(0, 3).map(value => hostNumber.format(value)).join(' / ')}`} />}
        {Boolean(data.host.memory_total_bytes) && data.host.memory_free_bytes !== undefined && (() => {
          const total = data.host.memory_total_bytes!;
          const used = Math.max(0, total - data.host.memory_free_bytes!);
          return <HostMeter name="Memoria" used={used} total={total} detail={`${formatFileSize(used)} de ${formatFileSize(total)}`} />;
        })()}
        {Boolean(data.host.disk_total_bytes) && data.host.disk_available_bytes !== undefined && (() => {
          const total = data.host.disk_total_bytes!;
          const free = Math.max(0, data.host.disk_available_bytes!);
          return <HostMeter name="Disco" used={total - free} total={total} detail={`${formatFileSize(free)} libres`}
            title={`${formatFileSize(free)} libres de ${formatFileSize(total)}`} />;
        })()}
      </div>}
      <p className="c05-muted">Última lectura <time dateTime={new Date(data.observed_at_ms).toISOString()}>{date(data.observed_at_ms)}</time>
        {data.host?.uptime_ms !== undefined && ` · Activo ${Math.floor(data.host.uptime_ms / 60_000)} min`}
        {!data.presence_available && ' · Presencia sin confirmar'}{!data.nodes_available && ' · Nodos sin confirmar'}</p>
      <div className="c05-list" role="region" aria-label="Inventario de Gateway">
        {data.pending.length > 0 && <h3>Solicitudes pendientes</h3>}
        {data.pending.map(entry => <div className="c05-entry" key={`${entry.kind}:${entry.request_id}`}>
          <div className="c05-row c05-between"><span className="c05-row"><Shield size={15} aria-hidden /><Identity value={entry} /></span><span className="c05-badge">Pendiente</span></div>
          <span className="c05-muted">{entry.kind === 'node' ? 'Nodo · ' : ''}Solicitado {date(entry.requested_at_ms)}{entry.scopes.length ? ` · ${entry.scopes.join(', ')}` : ''}</span>
          <div className="c05-actions">{(['approve', 'reject'] as const).map(action => <Button key={action} variant="outline" size="sm" disabled={!canAct} onClick={event => {
            remember(event.currentTarget);
            setConfirmation({ value: { action, kind: entry.kind, deviceId: entry.device_id, requestId: entry.request_id, requestedAtMs: entry.requested_at_ms },
              label: entry.name ?? entry.device_id, displayedRole: entry.roles.join(', ') });
          }}>{actionLabels[action]}</Button>)}</div>
        </div>)}
        {connected.map(entry => {
          const previous = previousById.get(entry.device_id) ?? [];
          return <div key={entry.device_id}>
            {device(entry)}
            {previous.length > 0 && <details className="c05-previous c05-device-previous">
              <summary>{previous.length} {previous.length === 1 ? 'emparejamiento anterior' : 'emparejamientos anteriores'} de {entry.client_id}</summary>
              {previous.map(device)}
            </details>}
          </div>;
        })}
        {standalone.length > 0 && <details className="c05-previous">
          <summary>Sin conexión o anteriores ({standalone.length})</summary>
          {standalone.map(device)}
        </details>}
        {data.nodes.filter(node => !data.paired.some(row => row.device_id === node.node_id)).map(node =>
          <details key={node.node_id} className="c05-entry"><summary>{node.name ?? node.node_id} · Nodo · {node.connected ? 'Conectado' : 'Sin conexión'}</summary>
            <div className="c05-content"><p>{node.platform} {node.version}</p><p>ID {node.node_id}</p><p>{[...node.caps, ...node.commands].join(', ')}</p>
              {node.approved_at_ms !== undefined && <div><Button size="sm" variant="outline" disabled={!canAct} onClick={event => {
                remember(event.currentTarget);
                setConfirmation({ value: { action: 'remove', kind: 'node', deviceId: node.node_id, approvedAtMs: node.approved_at_ms! }, label: node.name ?? node.node_id });
              }}>Quitar nodo</Button></div>}
            </div>
          </details>)}
        {data.connections.length > 0 && <h3>Otras conexiones</h3>}
        {data.connections.map(entry => <div className="c05-entry" key={entry.connection_id}><Identity value={entry} /></div>)}
        {!data.pending.length && !data.paired.length && !data.nodes.length && !data.connections.length && <p>El Gateway no informa dispositivos.</p>}
      </div>
    </>}
    <Dialog open={Boolean(confirmation || alias || link || secret)} onOpenChange={open => { if (!open && (!working || secret)) close(); }}>
      <DialogContent className="c05-dialog" style={{ width: 'min(94vw, 480px)' }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          (focus.current?.isConnected && !focus.current.matches(':disabled') ? focus.current : refreshControl.current)?.focus();
        }}>
        <DialogTitle>{confirmation ? actionLabels[confirmation.value.action] : alias ? 'Editar alias' : link || secret?.setup_id ? 'Vincular dispositivo' : 'Nueva credencial'}</DialogTitle>
        <DialogDescription>{confirmation
          ? `Confirma la operación para ${confirmation.label}${confirmation.displayedRole ? ` · ${confirmation.displayedRole}` : ''}.`
          : alias ? 'El alias identifica este dispositivo en el inventario.' : secret?.token ? 'Cópiala ahora. Al cerrar esta pantalla dejará de estar disponible.'
          : 'Usa el código desde el dispositivo que quieres vincular.'}</DialogDescription>
        {confirmation && <div className="c05-actions">
          <Button size="sm" variant="outline" onClick={close} disabled={working}>Cancelar</Button>
          <Button size="sm" variant="destructive" disabled={working} onClick={() => { void operate(confirmation.value); }}>{working ? 'Esperando a Gateway…' : 'Confirmar'}</Button>
        </div>}
        {alias && <form className="c05-content" onSubmit={event => {
          event.preventDefault();
          if (alias.entry.approved_at_ms === undefined || !alias.value.trim()) return;
          void operate({ action: 'rename', deviceId: alias.entry.device_id, approvedAtMs: alias.entry.approved_at_ms,
            previousLabel: alias.entry.operator_label ?? null, label: alias.value.trim() });
        }}>
          <label className="c05-field">Alias<input autoFocus required maxLength={64} value={alias.value}
            placeholder={alias.entry.name ?? alias.entry.client_id} disabled={working}
            onChange={event => setAlias({ ...alias, value: event.target.value })} /></label>
          <div className="c05-actions">
            <Button type="button" size="sm" variant="outline" onClick={close} disabled={working}>Cancelar</Button>
            <Button type="submit" size="sm" disabled={working || !alias.value.trim() || alias.value.trim() === alias.entry.operator_label}>Guardar alias</Button>
          </div>
        </form>}
        {link && <div className="c05-content">
          <label className="c05-field">Acceso
            <select value={access} disabled={working} onChange={event => setAccess(event.target.value as typeof access)}>
              <option value="limited">Operador con acceso limitado</option><option value="node">Nodo</option><option value="voice-node">Nodo de voz</option>
            </select>
          </label>
          <Button disabled={working} onClick={() => { void operate({ action: 'link', access }); }}>{working ? 'Preparando…' : actionLabels.link}</Button>
        </div>}
        {secret?.token && <output className="c05-callout">{secret.token}</output>}
        {secret?.setup_code && <div className="c05-content">
          {secret.qr_data_url && <img src={secret.qr_data_url} alt="Código QR para vincular el dispositivo" />}
          <p className="c05-muted">Válido hasta {date(secret.expires_at_ms)} · Esperando al dispositivo</p>
          <details><summary>Mostrar código</summary><output className="c05-callout">{secret.setup_code}</output></details>
        </div>}
      </DialogContent>
    </Dialog>
  </section>;
}
