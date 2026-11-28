import { useRef } from 'react';
import { Ellipsis, Globe, Laptop, Smartphone, Terminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { DeviceIdentity, DeviceOperation, GatewayDeviceEntry, GatewayDeviceNode } from '@/services/gateway.service';

export const deviceDate = (value?: number) => value ? new Date(value).toLocaleString('es-ES') : 'Sin registro';

type Props = {
  entry: GatewayDeviceEntry;
  node?: GatewayDeviceNode;
  expanded: boolean;
  canAct: boolean;
  onToggle: (open: boolean) => void;
  onCopy: (id: string) => void;
  onAlias: (entry: GatewayDeviceEntry, control: HTMLElement) => void;
  onAction: (operation: DeviceOperation, label: string, control: HTMLElement, role?: string) => void;
};

export function DeviceGlyph({ value }: { value: DeviceIdentity }) {
  const Icon = /ios|android/i.test(value.platform ?? '') ? Smartphone
    : value.mode === 'ui' || /web|control-ui/.test(value.client_id ?? '') ? Globe
      : value.mode === 'cli' || value.mode === 'backend' ? Terminal : Laptop;
  return <Icon size={15} aria-hidden="true" />;
}

function age(createdAt: number) {
  const days = Math.floor(Math.max(0, Date.now() - createdAt) / 86_400_000);
  return days ? `hace ${days} d` : 'hoy';
}

export function DeviceCard({ entry, node, expanded, canAct, onToggle, onCopy, onAlias, onAction }: Props) {
  const menu = useRef<HTMLButtonElement>(null);
  const label = entry.name ?? entry.client_id ?? entry.device_id;
  const status = entry.connected === null ? 'Sin confirmar' : entry.connected ? 'Conectado' : 'Sin conexión';
  const editable = !entry.protected && entry.approved_at_ms !== undefined;
  const commands = entry.commands?.length ? entry.commands : node?.commands ?? [];
  const version = entry.version && entry.client_id === 'gateway-client' && entry.mode === 'backend'
    ? `Micelclaw Core ${entry.version}` : entry.version;

  return <article className="c05-device">
    <span className="c05-device-glyph"><DeviceGlyph value={entry} /></span>
    <div className="c05-device-main">
      <div className="c05-device-header">
        <div className="c05-device-title">
          <strong>{label}</strong><span className="c05-badge c05-device-status" data-online={entry.connected === true}>{status}</span>
        </div>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button type="button" ref={menu} className="c05-device-menu" aria-label={`Acciones de ${label}`}>
              <Ellipsis size={16} aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" style={{ background: 'var(--card)' }}>
            <DropdownMenuItem onSelect={() => onCopy(entry.device_id)}>Copiar ID del dispositivo</DropdownMenuItem>
            {editable && <>
              <DropdownMenuItem disabled={!canAct} onSelect={() => { if (menu.current) onAlias(entry, menu.current); }}>Editar alias</DropdownMenuItem>
              <DropdownMenuItem className="c05-destructive" disabled={!canAct} onSelect={() => {
                if (menu.current && entry.approved_at_ms !== undefined) {
                  onAction({ action: 'remove', kind: 'device', deviceId: entry.device_id, approvedAtMs: entry.approved_at_ms }, label, menu.current);
                }
              }}>Eliminar…</DropdownMenuItem>
            </>}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <p className="c05-muted">{[entry.platform, version, ...entry.roles, entry.mode].filter(Boolean).join(' · ')}</p>
      <details open={expanded} onToggle={event => onToggle(event.currentTarget.open)}>
        <summary>Detalles</summary>
        <div className="c05-device-details">
          <dl className="c05-device-facts">
            <dt>ID del dispositivo</dt><dd><code>{entry.device_id}</code></dd>
            {(entry.remote_ip ?? node?.remote_ip) && <><dt>IP remota</dt><dd><code>{entry.remote_ip ?? node?.remote_ip}</code></dd></>}
            {entry.scopes.length > 0 && <><dt>Ámbitos</dt><dd className="c05-device-scopes">
              {entry.scopes.map(scope => <span key={scope}>{scope}</span>)}
            </dd></>}
            {entry.approved_at_ms && <><dt>Emparejado</dt><dd>{deviceDate(entry.approved_at_ms)}</dd></>}
            {entry.last_seen_at_ms && <><dt>Última presencia</dt><dd>{deviceDate(entry.last_seen_at_ms)}</dd></>}
          </dl>
          {entry.protected && <p className="c05-callout">Identidad de conexión de Core. Se administra desde su propio entorno.</p>}
          <div className="c05-device-tokens">
            <div className="c05-device-fact-label" id={`c05-tokens-${entry.device_id}`}>Credenciales</div>
            {entry.tokens.length === 0 ? <p className="c05-muted">Sin credenciales informadas.</p> :
              <div className="c05-device-table-scroll" tabIndex={0} role="region" aria-labelledby={`c05-tokens-${entry.device_id}`}>
                <table className="c05-device-table">
                  <thead><tr><th scope="col">Rol</th><th scope="col">Estado</th><th scope="col">Ámbitos</th><th scope="col">Antigüedad</th><th scope="col">Acciones</th></tr></thead>
                  <tbody>{entry.tokens.map(token => <tr key={token.role}>
                    <th scope="row">{token.role}</th>
                    <td>{token.revoked_at_ms ? 'Revocada' : 'Activa'}</td>
                    <td>{token.scopes.join(', ') || '—'}</td>
                    <td><span title={`Emitida ${deviceDate(token.created_at_ms)} · Último uso ${deviceDate(token.last_used_at_ms)}${token.revision !== token.created_at_ms ? ` · Rotada ${deviceDate(token.revision)}` : ''}${token.revoked_at_ms ? ` · Revocada ${deviceDate(token.revoked_at_ms)}` : ''}`}>{age(token.created_at_ms)}</span></td>
                    <td>{!entry.protected && !token.revoked_at_ms && ['operator', 'node'].includes(token.role) && <div className="c05-device-token-actions">
                      {(['rotate', 'revoke'] as const).map(action => <Button key={action} size="sm" variant="outline"
                        aria-label={action === 'rotate' ? 'Rotar credencial' : 'Revocar credencial'}
                        className={action === 'revoke' ? 'c05-destructive c05-revoke' : 'c05-rotate'}
                        disabled={!canAct} onClick={event => onAction({ action, deviceId: entry.device_id,
                          role: token.role, tokenRevision: token.revision }, label, event.currentTarget, token.role)}>
                        {action === 'rotate' ? 'Rotar' : 'Revocar'}
                      </Button>)}
                    </div>}</td>
                  </tr>)}</tbody>
                </table>
              </div>}
          </div>
          {(commands.length > 0 || Boolean(node?.caps.length)) && <dl className="c05-device-facts">
            {commands.length > 0 && <><dt>Comandos</dt><dd><code>{commands.join(', ')}</code></dd></>}
            {Boolean(node?.caps.length) && <><dt>Capacidades</dt><dd>{node?.caps.join(', ')}</dd></>}
          </dl>}
          {!entry.protected && node?.approved_at_ms !== undefined && <div><Button size="sm" variant="outline" disabled={!canAct}
            onClick={event => onAction({ action: 'remove', kind: 'node', deviceId: node.node_id, approvedAtMs: node.approved_at_ms! },
              node.name ?? label, event.currentTarget, 'Nodo')}>Quitar nodo</Button></div>}
        </div>
      </details>
    </div>
  </article>;
}
