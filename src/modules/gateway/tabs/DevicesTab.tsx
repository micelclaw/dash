import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { useProfileStore } from '@/stores/profile.store';
import { ApiError } from '@/services/api';
import { getDevicesWorkspace, type GatewayDevicesWorkspace } from '@/services/gateway.service';
import { DeviceInventory } from './devices/DeviceInventory';
import { ExecPolicy } from './devices/ExecPolicy';
import { ExecBindings } from './devices/ExecBindings';
import './devices/devices.css';

export function DevicesTab() {
  const actor = useAuthStore(s => s.logoutState === 'idle' && s.user
    ? `${s.user.id}:${s.user.role}:${s.sessionGeneration}` : undefined);
  const profile = useProfileStore(s => s.activeProfileId);
  if (!actor) return null;
  return <DevicesWorkspace key={`${actor}:${profile ?? ''}`} />;
}

function DevicesWorkspace() {
  const [data, setData] = useState<GatewayDevicesWorkspace>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(true);
  const [denied, setDenied] = useState(false);
  const [agents, setAgents] = useState<Array<{ id: string; name: string }>>([]);
  const live = useRef(false);
  const request = useRef<Promise<void> | null>(null);
  const refresh = useCallback(() => {
    if (request.current) return request.current;
    setPending(true);
    const reading = getDevicesWorkspace().then(value => {
      if (!live.current || !navigator.onLine) return;
      setError(undefined);
      setDenied(false);
      setData(value);
    }, failure => {
      if (!live.current) return;
      const forbidden = failure instanceof ApiError && [401, 403].includes(failure.status ?? 0);
      setDenied(forbidden);
      if (forbidden) setData(undefined);
      setError(forbidden ? 'Ya no tienes acceso a Dispositivos.' : 'No se pudo actualizar el inventario de Gateway.');
    }).finally(() => {
      request.current = null;
      if (live.current) setPending(false);
    });
    request.current = reading;
    return reading;
  }, []);

  useEffect(() => {
    live.current = true;
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) void refresh();
    }, 15_000);
    const reconnected = () => { if (document.visibilityState === 'visible' && navigator.onLine) void refresh(); };
    const disconnected = () => setError('Se perdió la conexión.');
    window.addEventListener('online', reconnected);
    window.addEventListener('offline', disconnected);
    document.addEventListener('visibilitychange', reconnected);
    return () => {
      live.current = false;
      window.clearInterval(timer);
      window.removeEventListener('online', reconnected);
      window.removeEventListener('offline', disconnected);
      document.removeEventListener('visibilitychange', reconnected);
    };
  }, [refresh]);

  return <div className="gateway-devices-layout">
    <main className="gateway-devices" aria-label="Dispositivos">
      <header><h1>Dispositivos</h1><p>Dispositivos vinculados, aprobaciones de ejecución y asignación de nodo.</p></header>
      <div className="gateway-devices-columns">
        <div className="gateway-devices-column">
          {denied ? <section className="gateway-devices-card" aria-label="Dispositivos emparejados"><p role="alert">{error}</p></section>
            : <DeviceInventory data={data} error={error} pending={pending} refresh={refresh} />}
          {!denied && <ExecPolicy agents={agents} nodes={data?.nodes ?? []} inventoryFresh={Boolean(data?.nodes_available && !error)} />}
        </div>
        {!denied && <ExecBindings onAgents={setAgents} nodes={data?.nodes ?? []} inventoryFresh={Boolean(data?.nodes_available && !error)}
          inventoryPending={pending} refreshInventory={refresh} />}
      </div>
    </main>
  </div>;
}
