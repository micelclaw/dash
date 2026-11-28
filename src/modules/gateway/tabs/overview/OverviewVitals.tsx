import { useEffect, useId, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { collectSamples } from './overview-metrics';
import { fixed, mb, NOT_AVAILABLE, percent, SectionHead, Sparkline, Status, time, Value } from './OverviewParts';
import type { GatewayOverviewData } from './use-gateway-overview';

type Props = Pick<GatewayOverviewData, 'connection' | 'systems' | 'systemState'>;

export function OverviewActivity({ connection, systems, systemState }: Props) {
  const last = systems.at(-1);
  const unavailable = systemState === 'denied' || connection.phase !== 'connected';
  const loop = unavailable ? undefined : last?.value.eventLoop;
  const process = unavailable ? undefined : last?.value.processMemory;
  const history = unavailable ? [] : systems.map(sample => sample.value);
  const cpu = loop?.cpuBreakdown;
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const showBreakdown = expanded && !!loop;

  useEffect(() => {
    if (!showBreakdown) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !content.current?.contains(event.target)) setExpanded(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setExpanded(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [showBreakdown]);

  const activityStatus = systemState === 'denied' ? 'Permisos insuficientes para métricas'
    : connection.phase === 'connecting' || systemState === 'loading' && connection.phase === 'connected' ? 'Consultando métricas…'
    : unavailable ? 'Gateway desconectado'
    : systemState === 'unavailable' ? last ? 'Última lectura conservada · error de consulta' : 'Métricas no disponibles'
    : loop?.intervalMs ? `Histórico reciente · ventana de ${fixed(loop.intervalMs / 1000)} s` : 'Histórico reciente';

  return <section className="activity" aria-labelledby="overview-activity-title">
    <SectionHead id="overview-activity-title" title="Actividad del Gateway"
      description="Uso de CPU y memoria del proceso y retraso del bucle de eventos · cada 10 s mientras esté visible." />
    <div className="card activity-card">
      <div className="vitals">
        <div className="vital">
          <button ref={trigger} className="cpu-button" type="button" disabled={!loop}
            aria-label="Desglose de CPU del Gateway" aria-expanded={showBreakdown} aria-controls={id}
            onClick={() => setExpanded(value => !value)}>
            <span className="vital-label">CPU del Gateway <Info size={13} /></span>
            <span className="vital-sub">Solo el proceso</span>
            <span className="vital-value"><Value value={loop && fixed(loop.cpuCoreRatio, 2)} unit="núcleos" /></span>
            <span className="vital-sub">Anfitrión {percent(cpu?.hostUtilization)}</span>
          </button>
          <Sparkline label="Tendencia de CPU del proceso" values={collectSamples(history, sample => sample.eventLoop?.cpuCoreRatio)}
            floor={1} format={value => `${fixed(value, 2)} núcleos`} />
          <div ref={content} id={id} className="cpu-detail" hidden={!showBreakdown}>
            <h3>Desglose actual de CPU</h3>
            <p>Uso del proceso Gateway expresado en equivalentes de un núcleo. La carga del host es una medida distinta.</p>
            <dl>
              {[
                ['Proceso Gateway', loop?.cpuCoreRatio, false],
                ['Hilo principal', cpu?.mainThreadCoreRatio, false],
                ['Workers', cpu?.workerCoreRatio, false],
                ['Otros hilos', cpu?.otherThreadsCoreRatio, true],
                [cpu?.hostCpuCount ? `CPU del host (${cpu.hostCpuCount} núcleos)` : 'CPU del host', cpu?.hostUtilization, false],
                ['Utilización del bucle de eventos', loop?.utilization, false],
              ].map(([label, value, estimate]) => <div key={String(label)}>
                <dt>{label}</dt><dd>{estimate && typeof value === 'number' && '≈'}{percent(typeof value === 'number' ? value : undefined)}</dd>
              </div>)}
            </dl>
          </div>
        </div>
        <div className="vital">
          <span className="vital-label">Memoria residente</span>
          <span className="vital-sub">Heap {process ? `${mb(process.heapUsedBytes)} MB` : NOT_AVAILABLE}</span>
          <div className="vital-value"><Value value={process && mb(process.rssBytes)} unit="MB" /></div>
          <span className="vital-sub">Proceso Gateway</span>
          <Sparkline label="Tendencia de memoria residente" values={collectSamples(history, sample => sample.processMemory?.rssBytes)}
            auto format={value => `${mb(value)} MB`} />
        </div>
        <div className="vital">
          <span className="vital-label">Retraso p99</span>
          <span className="vital-sub">Máx. {loop ? `${fixed(loop.delayMaxMs)} ms` : NOT_AVAILABLE}</span>
          <div className="vital-value"><Value value={loop && fixed(loop.delayP99Ms)} unit="ms" /></div>
          <span className="vital-sub">Bucle de eventos</span>
          <Sparkline label="Tendencia de retraso p99 del bucle de eventos" values={collectSamples(history, sample => sample.eventLoop?.delayP99Ms)}
            floor={20} format={value => `${fixed(value)} ms`} />
        </div>
      </div>
      <div className={`activity-foot ${systemState === 'ok' && !unavailable ? '' : 'warn'}`}>
        <span role="status">{activityStatus}</span>
        <span>{last && !unavailable ? `Medición: ${time(last.at)}` : 'No disponible'}</span>
      </div>
    </div>
  </section>;
}

const formatBytes = (bytes: number) => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index++;
  }
  return `${new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 }).format(value)} ${units[index]}`;
};

function uptime(milliseconds: number) {
  const minutes = Math.floor(milliseconds / 60_000);
  if (!minutes) return `${Math.floor(milliseconds / 1000)} s`;
  const hours = Math.floor(minutes / 60);
  if (hours < 1) return `${minutes} min`;
  const days = Math.floor(hours / 24);
  return days ? `${days} d ${hours % 24} h` : `${hours} h ${minutes % 60} min`;
}

function HostStat({ label, path, value, unit, detail, fraction, title }: {
  label: string; path?: string; value?: string; unit?: string; detail?: string; fraction?: number; title?: string;
}) {
  const used = fraction === undefined ? undefined : Math.max(0, Math.min(1, fraction)) * 100;
  return <div className="stat" title={title}>
    <div className="stat-label">{label} {path && <span className="muted">{path}</span>}</div>
    <div className="stat-value"><Value value={value} unit={unit} /></div>
    {used !== undefined && <div className={`meter ${used >= 92 ? 'bad' : used >= 75 ? 'warn' : ''}`} role="meter"
      aria-label={path ? `${label} ${path}` : label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used)}>
      <i style={{ width: `${used}%` }} />
    </div>}
    {detail && <p className="stat-detail">{detail}</p>}
  </div>;
}

function resourceStat(total: number, free: number) {
  if (total <= 0) return {};
  const fraction = Math.max(0, Math.min(1, (total - free) / total));
  return { value: percent(fraction), detail: `${formatBytes(free)} libres de ${formatBytes(total)}`, fraction };
}

export function OverviewHost({ connection, systems, systemState }: Props) {
  const last = systems.at(-1);
  const host = connection.phase === 'connected' && systemState !== 'denied' ? last?.value : undefined;
  const stale = systemState === 'unavailable' && !!host;
  const loading = connection.phase === 'connecting' || systemState === 'loading' && connection.phase === 'connected';
  const load = host?.loadAverage?.[0];
  const unavailable = systemState === 'denied' ? 'Información del host no disponible: faltan permisos de lectura.'
    : loading ? 'Consultando información del host…' : 'Información del host no disponible.';
  const address = host?.lanAddress;
  const hostAndPort = address && (host.port === undefined ? address : `${address.includes(':') ? '[' + address + ']' : address}:${host.port}`);

  return <section className="host" aria-labelledby="overview-host-title" aria-busy={loading}>
    <SectionHead id="overview-host-title" title="Host del Gateway">
      <Status tone={host && !stale ? 'good' : 'warn'}>
        {stale ? 'Última lectura' : host ? `En funcionamiento ${uptime(host.uptimeMs)}` : loading ? 'Consultando…' : 'No disponible'}
      </Status>
    </SectionHead>
    {host ? <div className="card host-card">
      <div className="host-identity">
        <div className="host-name" title={host.hostname}>{host.machineName}</div>
        <div className="host-meta">{host.osLabel} · {host.arch}</div>
        <div className="host-meta">Node {host.nodeVersion} · PID {host.pid}</div>
        {hostAndPort && <code className="host-address">{hostAndPort}</code>}
      </div>
      <div className="host-stats">
        <HostStat label="CPU" value={load === undefined ? `${host.cpuCount} núcleos` : fixed(load)}
          unit={load === undefined ? undefined : 'carga'} detail={load === undefined ? host.cpuModel : `${host.cpuCount} núcleos`}
          title={[host.cpuModel, host.loadAverage?.map(value => fixed(value)).join(' · ')].filter(Boolean).join(' · ')}
          fraction={load === undefined || host.cpuCount <= 0 ? undefined : load / host.cpuCount} />
        <HostStat label="Memoria" unit="usada" {...resourceStat(host.memoryTotalBytes, host.memoryFreeBytes)} />
        {host.disks?.map(disk => <HostStat key={disk.path} label="Disco" path={disk.path} unit="usado"
          {...resourceStat(disk.totalBytes, disk.availableBytes)} />)}
      </div>
      <div className={`host-foot ${stale ? 'warn' : ''}`}>
        <span>{stale ? 'Última lectura conservada' : 'Actualización del host'}</span><span>{time(last?.at)}</span>
      </div>
    </div> : <div className="card empty" role="status">{unavailable}</div>}
  </section>;
}
