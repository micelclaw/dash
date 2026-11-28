import { Cable, Copy, RotateCw } from 'lucide-react';
import { toast } from 'sonner';
import { CONNECTION_PING_SAMPLE_LIMIT, safeGatewayWebSocketUrl, summarizeConnectionPing } from './overview-metrics';
import { fixed, SectionHead, Sparkline, Status, time, Value } from './OverviewParts';
import type { GatewayOverviewData } from './use-gateway-overview';

const issues = {
  offline: 'El cliente no está conectado al Gateway.',
  denied: 'La sesión no tiene acceso. Vuelve a iniciar sesión o comprueba tus permisos.',
  pairing: 'El Gateway necesita verificar el emparejamiento. Revísalo en Dispositivos.',
  unavailable: 'El Gateway no respondió a la conexión del cliente.',
};
const coreReasons: Record<string, string> = {
  pairing_required: 'El Gateway requiere verificar el emparejamiento de Core en Dispositivos.',
  auth_required: 'El Gateway no acepta la autenticación de Core.',
  configuration_required: 'El Gateway requiere revisar la configuración de la conexión de Core.',
};

export function OverviewConnection({ connection, core, pings, pingState, reconnect }: GatewayOverviewData) {
  const { phase, url, tickMs } = connection;
  const connected = phase === 'connected';
  const connecting = phase === 'connecting';
  const host = url ? new URL(url).host : undefined;
  const last = pings.at(-1);
  const summary = summarizeConnectionPing(pings.map(sample => sample.value));
  const error = phase === 'connected' || phase === 'connecting' ? undefined : issues[phase];

  async function copyUrl() {
    const safe = safeGatewayWebSocketUrl(url);
    if (!safe) return;
    try {
      await navigator.clipboard.writeText(safe);
      toast.success('URL de Gateway copiada sin credenciales.');
    } catch {
      toast.error('Selecciona el campo URL de Gateway para copiarlo.');
    }
  }

  return <section className="connection" aria-labelledby="overview-connection-title">
    <SectionHead id="overview-connection-title" title="Conexión" description={connected && host
      ? `Conectado a ${host}` : connecting ? 'Estableciendo conexión con el Gateway…' : issues.offline}>
      <Status tone={connected ? 'good' : connecting ? 'warn' : 'bad'}>
        {connected ? 'Conectado' : connecting ? 'Conectando…' : 'Desconectado'}
      </Status>
    </SectionHead>
    <div className="card">
      {connected && <div className="ping">
        <dl className="metrics">
          {[
            ['Ping promedio', summary?.averageMs, 'Ida y vuelta de last-heartbeat sobre la conexión del cliente con Gateway, vía Core.'],
            ['p50', summary?.p50Ms, 'Percentil 50 de las muestras'],
            ['p95', summary?.p95Ms, 'Percentil 95 de las muestras'],
            ['p99', summary?.p99Ms, 'Percentil 99 de las muestras'],
          ].map(([label, value, title]) => <div key={label} title={String(title)}>
            <dt>{label}</dt><dd><Value value={typeof value === 'number' ? fixed(value) : undefined} unit="ms" /></dd>
          </div>)}
        </dl>
        <span className="vital-label">Último ping</span>
        <div className="vital-value"><Value value={last && fixed(last.value)} unit="ms" /></div>
        <Sparkline label="Tendencia del ping del cliente al Gateway" values={pings.map(sample => sample.value)} floor={100}
          format={value => `${fixed(value)} ms`} />
        <div className="samples">
          <span>Muestras: {pings.length}/{CONNECTION_PING_SAMPLE_LIMIT} · cada 10 s mientras esté visible</span>
          <span className={pingState === 'unavailable' ? 'warn' : ''} role="status">
            {pingState === 'unavailable' ? last ? `Lectura anterior · ${time(last.at)}` : 'Ping no disponible'
              : last ? `Última lectura: ${time(last.at)}` : 'Midiendo…'}
          </span>
        </div>
      </div>}
      <div className="card-row stack">
        <div className="row-label">
          <label htmlFor="overview-gateway-url">URL de Gateway</label>
          <span className="help">Usa wss:// cuando el Gateway esté detrás de HTTPS o Tailscale Serve.</span>
        </div>
        <div className="row-control">
          <input id="overview-gateway-url" type="url" value={url ?? ''} placeholder="No disponible" readOnly spellCheck={false} />
          <button className="btn" type="button" onClick={() => void copyUrl()} disabled={!url}
            title="Copiar URL sin credenciales" aria-label="Copiar URL de Gateway"><Copy size={14} /></button>
        </div>
      </div>
      <div className="card-row stack auth-row">
        <div className="row-label"><strong>Secreto de Gateway</strong>
          <span className="help">{connected ? 'Autenticado mediante un proxy de confianza.' : 'La conexión usa la identidad de Micelclaw.'}</span>
        </div>
        <div className="row-control"><Status tone={connected ? 'good' : ''}>Proxy de confianza</Status></div>
      </div>
      <div className="card-row core-row">
        <div className="row-label"><strong><Cable aria-hidden="true" size={15} />Conexión Core–Gateway</strong>
          <span className="help">{core.state === 'disconnected'
            ? (typeof core.reason === 'string' ? coreReasons[core.reason] : undefined) ?? 'La consulta autenticada de Claw Core al Gateway ha fallado.'
            : 'Consulta autenticada de Claw Core al Gateway.'}</span>
        </div>
        <div className="core-control">
          <Status tone={core.state === 'connected' ? 'good' : core.state === 'disconnected' ? 'bad' : 'warn'}>
            {core.state === 'connected' ? 'Conectado' : core.state === 'disconnected' ? 'Sin conexión' : 'Sin comprobar'}
          </Status>
          <small>{core.at ? `${core.state === 'unknown' ? 'Última comprobación' : 'Comprobado'} ${time(core.at)}` : '—'}</small>
        </div>
      </div>
      {error && <div className="card-row error-row" role="status">
        <div className="row-label"><strong>Último error</strong><span className="help">{error}</span></div>
      </div>}
      {!connected && <div className="feedback-row">
        <span>{connecting ? 'Estableciendo conexión…' : 'El cliente necesita volver a conectarse.'}</span>
        <button className="btn primary" type="button" disabled={connecting} onClick={reconnect}>
          {connecting ? 'Conectando…' : 'Conectar'}
        </button>
      </div>}
      <details className="details">
        <summary>Detalles de la conexión</summary>
        <div className="details-body">
          {connected && <div className="detail-meta">
            <span>Proxy de confianza</span>
            {typeof tickMs === 'number' && <span>· Heartbeat: {fixed(tickMs / 1000, tickMs % 1000 ? 1 : 0)} s</span>}
            {connection.version && <span>· OpenClaw {connection.version}</span>}
          </div>}
          <p className="help">Vuelve a establecer la conexión del cliente. El proceso Gateway sigue en ejecución.</p>
          <button className="btn" type="button" disabled={!connected} onClick={reconnect}><RotateCw size={14} /> Volver a conectar</button>
        </div>
      </details>
    </div>
  </section>;
}
