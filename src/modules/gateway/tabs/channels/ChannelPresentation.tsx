import { Gamepad2, Link2, MessageCircle, MessageSquare, Phone, Send, Hash, Shield, Zap, type LucideIcon } from 'lucide-react';
import { useRef } from 'react';
import type { ChannelAccount, ChannelEntry, ChannelIssue, ChannelRuntime } from './channel-api';

const icons: Record<string, [LucideIcon, string]> = {
  telegram: [Send, '#26A5E4'], discord: [Gamepad2, '#8990FC'], whatsapp: [Phone, '#25D366'],
  signal: [Shield, '#3A76F0'], slack: [Hash, '#E01E5A'], mattermost: [MessageCircle, '#0058CC'],
  googlechat: [MessageSquare, '#43BFC0'], imessage: [MessageSquare, '#76CF8E'], nostr: [Zap, '#B497EF'],
};

export function ChannelIcon({ id, cover = false }: { id: string; cover?: boolean }) {
  const [Icon, color] = icons[id] ?? [MessageCircle, 'var(--text-dim)'];
  return <span className={`channel-icon ${cover ? 'cover' : ''}`} style={{ color }} aria-hidden="true"><Icon size={cover ? 22 : 17} /></span>;
}

export function channelIsActive(channel: ChannelEntry) {
  return [channel.status, ...channel.accounts].some(account => account.configured || account.running || account.connected);
}

export function resolveChannelAccount(channel: ChannelEntry, selection?: string) {
  if (selection) return channel.accounts.find(item => item.account_id === selection);
  return channel.accounts.find(item => item.account_id === channel.default_account_id) ?? channel.accounts[0];
}

export function ChannelState({ account, hasIssues, stale }: { account: ChannelRuntime; hasIssues?: boolean; stale?: boolean }) {
  const attention = hasIssues || account.health_state && !['healthy', 'stopped', 'disabled', 'unconfigured'].includes(account.health_state);
  const [color, label] = stale ? ['', 'Estado sin confirmar'] : account.enabled === false ? ['', 'Desactivado']
    : attention ? ['warn', 'Requiere atención']
    : account.connected ? ['good', 'Conectado']
    : account.running ? ['good', 'En ejecución']
    : account.connected === false && account.configured ? ['warn', 'Desconectado']
    : account.configured ? ['', 'Configurado']
    : account.configured === false ? ['', 'No configurado'] : ['', 'Estado sin confirmar'];
  return <span className={`channel-status ${color}`}><i aria-hidden="true" />{label}</span>;
}

const time = (value: number | string) => new Date(value).toLocaleString('es-ES');

export function ChannelMeta({ account }: { account: ChannelRuntime }) {
  const rows = [
    ['Configurado', account.configured ?? 'Sin confirmar'], ['En ejecución', account.running ?? 'Sin confirmar'],
    ['Conectado', account.connected], ['Vinculado', account.linked],
    ['Política de mensajes directos', account.dm_policy],
    ['Última conexión', account.last_connected_at != null && time(account.last_connected_at) || undefined],
    ['Último inicio', account.last_start_at != null && time(account.last_start_at) || undefined],
    ['Último mensaje recibido', account.last_inbound_at != null && time(account.last_inbound_at) || undefined],
    ['Último mensaje enviado', account.last_outbound_at != null && time(account.last_outbound_at) || undefined],
    ['Última comprobación', account.last_probe_at != null ? time(account.last_probe_at) : 'Sin datos'],
  ] as const;
  return <dl className="channel-meta">{rows.filter(([, value]) => value !== undefined).map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{typeof value === 'boolean' ? value ? 'Sí' : 'No' : value}</dd></div>)}</dl>;
}

export function channelStatusIssues(entry: ChannelEntry, accountId?: string) {
  const issues = entry.diagnostics?.issues ?? [];
  const current = new Set(issues.filter(issue => issue.scope === 'channel' || issue.account_id === accountId).map(issue => issue.reason));
  const others = new Set(issues.filter(issue => issue.scope === 'account' && issue.account_id !== accountId).map(issue => issue.account_id));
  return { current, others };
}

const issueText: Record<ChannelIssue['reason'], [string, string]> = {
  'not-running': ['El canal está configurado y su servicio no está en ejecución.', 'Comprueba el canal para actualizar su estado.'],
  'signal-spawn': ['El proceso de Signal no pudo iniciarse.', 'Revisa la configuración del servicio de Signal y vuelve a comprobar el canal.'],
  'reload-pending': ['Gateway tiene pendiente recargar la configuración del canal.', 'Vuelve a comprobar cuando termine el trabajo en curso.'],
  disconnected: ['El servicio está en ejecución y ha perdido la conexión.', 'Comprueba el canal para actualizar su estado.'],
  'stale-transport': ['Gateway no observa actividad reciente en la conexión.', 'Comprueba el canal para confirmar el estado.'],
  runtime: ['Gateway detectó un problema en el servicio del canal.', 'Comprueba el canal y revisa la configuración si persiste.'],
  config: ['Gateway detectó un problema de configuración.', 'Revisa los ajustes de esta cuenta.'],
  auth: ['Gateway detectó un problema de autenticación.', 'Revisa el vínculo o la credencial de esta cuenta.'],
  permissions: ['El proveedor informa de permisos insuficientes.', 'Revisa los permisos concedidos a la cuenta del canal.'],
  intent: ['El proveedor requiere habilitar eventos para esta cuenta.', 'Revisa los eventos permitidos en el proveedor.'],
};

export function ChannelDiagnostics({ entry, account, stale, partial, observedAt }: {
  entry: ChannelEntry; account?: ChannelAccount; stale: boolean; partial: boolean; observedAt?: string;
}) {
  const { current, others } = channelStatusIssues(entry, account?.account_id ?? entry.default_account_id);
  const technical = useRef<HTMLDetailsElement>(null);
  const reasons = [...current].filter(reason => reason !== 'not-running' || !current.has('signal-spawn'));
  const scoped = !account || account.account_id === entry.default_account_id ? entry.diagnostics?.details : undefined;
  const details = { ...scoped, ...account?.details };
  const rows = [
    ['Dirección del servicio', details.service_origin],
    ['Modo', details.mode === 'polling' ? 'Sondeo' : details.mode === 'webhook' ? 'Webhook' : undefined],
    ['Bot', details.bot_username && `@${details.bot_username}`],
    ['Origen de la credencial', details.credential_source && {
      file: 'Archivo', env: 'Variable de entorno', inline: 'Configuración', none: 'Sin credencial',
    }[details.credential_source]],
    ['Tipo de audiencia', details.audience_type === 'app-url' ? 'URL de la aplicación' : details.audience_type === 'project-number' ? 'Proyecto' : undefined],
    ['Resultado de la comprobación', details.probe_ok === undefined ? undefined : details.probe_ok ? 'Correcta' : 'Falló'],
    ['Fase del fallo', current.has('signal-spawn') ? 'Arranque del proceso (spawn-error)' : undefined],
  ].filter(([, value]) => value);
  return <>
    {(stale || partial) && <p className="channel-notice warn" role="status">
      {stale ? 'Estado sin confirmar. Se muestra la última lectura disponible.' : 'Gateway solo pudo comprobar parte del estado.'}
    </p>}
    {reasons.map(reason => <div className="channel-notice warn channel-diagnostic" role="note" key={reason}>
      <strong>{reason === 'reload-pending' ? 'Cambio pendiente' : 'Requiere atención'}</strong>
      {reason === 'signal-spawn' && current.has('not-running') && <p>{issueText['not-running'][0]}</p>}
      <p>{issueText[reason][0]}</p>
      <p>{issueText[reason][1]}</p>
      {reason === 'signal-spawn' && <div><button type="button" className="channel-button" onClick={() => {
        if (!technical.current) return;
        technical.current.open = true;
        technical.current.querySelector('summary')?.focus();
        technical.current.scrollIntoView({ block: 'nearest' });
      }}>Ver detalle técnico</button></div>}
    </div>)}
    {!!others.size && <p className="channel-muted">
      {others.size === 1 ? 'Otra cuenta de este canal tiene avisos.' : `${others.size} cuentas de este canal tienen avisos.`}
    </p>}
    <ChannelMeta account={account ?? entry.status} />
    {observedAt && <p className="channel-muted">Última lectura de Gateway: {time(observedAt)}</p>}
    {!!rows.length && <details className="channel-config-group" ref={technical}>
      <summary>Detalles técnicos de {entry.label}</summary>
      <dl className="channel-meta">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </details>}
  </>;
}

export function ChannelDocs({ id }: { id: string }) {
  return <a className="channel-button" href={`https://docs.openclaw.ai/channels/${encodeURIComponent(id)}`} target="_blank" rel="noreferrer"><Link2 size={14} /> Documentación</a>;
}
