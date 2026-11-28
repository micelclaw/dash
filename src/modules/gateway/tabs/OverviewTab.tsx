/**
 * Copyright (c) 2026 Micelclaw (Víctor García Valdunciel)
 * All rights reserved. See LICENSE in the root of this repository.
 */

import { useState } from 'react';
import { ExternalLink, RotateCw } from 'lucide-react';
import { useAuthStore } from '@/stores/auth.store';
import { useGatewayStore } from '@/stores/gateway.store';
import { OverviewConnection } from './overview/OverviewConnection';
import { OverviewSession } from './overview/OverviewSession';
import { OverviewActivity, OverviewHost } from './overview/OverviewVitals';
import { useGatewayOverview } from './overview/use-gateway-overview';
import './overview/overview.css';

type Props = { onOpenControlUi: () => void; openingControlUi: boolean };

export function OverviewTab(props: Props) {
  const user = useAuthStore(state => state.user);
  const generation = useAuthStore(state => state.sessionGeneration);
  const logoutState = useAuthStore(state => state.logoutState);
  if (logoutState !== 'idle' || (user?.role !== 'owner' && user?.role !== 'admin')) return null;
  const owner = `${user.id}:${generation}:${user.role}`;
  return <GatewayOverview key={owner} owner={owner} ownerId={user.id} {...props} />;
}

// React port of OpenClaw 2026.11.7 ConnectionView, ConnectionDraft and GatewayVitals (MIT).
function GatewayOverview({ owner, ownerId, onOpenControlUi, openingControlUi }: Props & { owner: string; ownerId: string }) {
  const overview = useGatewayOverview(owner);
  const restartGateway = useGatewayStore(state => state.gatewayRestart);
  const checkOperation = useGatewayStore(state => state.checkGatewayOperation);
  const operation = useGatewayStore(state => state.gatewayOperation);
  const pendingRequest = useGatewayStore(state => state.pendingGatewayRequestId);
  const uncertain = useGatewayStore(state => state.operationUncertain);
  const permissionDenied = useGatewayStore(state => state.operationPermissionDenied);
  const error = useGatewayStore(state => state.operationError);
  const [checking, setChecking] = useState(false);
  const pending = Boolean(pendingRequest) || operation?.state === 'running';
  const feedback = error ?? (pending || operation?.action === 'restart' ? operation?.message : undefined)
    ?? (pending ? 'Solicitando el reinicio de Gateway…' : null);

  function handleRestart() {
    if (window.confirm('¿Reiniciar Gateway? La conexión se interrumpirá brevemente.')) {
      void restartGateway();
    }
  }

  async function handleCheckOperation() {
    setChecking(true);
    try { await checkOperation(); }
    finally { setChecking(false); }
  }

  return <div className="gateway-overview">
    <div className="overview-page">
      <header className="page-head">
        <p className="page-description">Punto de conexión del Gateway, credenciales y estado de la negociación.{' '}
          <a href="https://docs.openclaw.ai/web/control-ui/connect-and-pair" target="_blank" rel="noopener noreferrer">Más información</a>
        </p>
        <div className="actions">
          <button className="btn" type="button" onClick={handleRestart}
            disabled={pending || uncertain || checking || permissionDenied} aria-busy={pending && !uncertain}>
            <RotateCw size={14} aria-hidden="true" /> Restart Gateway
          </button>
          <button className="btn primary" type="button" onClick={onOpenControlUi} disabled={openingControlUi} aria-busy={openingControlUi}>
            <ExternalLink size={14} aria-hidden="true" /> Abrir Control UI
          </button>
        </div>
      </header>
      {(feedback || uncertain) && (
        <div className="page-feedback">
          <p role="status" className={error || uncertain ? 'warn' : undefined}>
            {feedback ?? 'El resultado de la operación de Gateway sigue sin confirmarse.'}
          </p>
          {(uncertain || operation?.state === 'running') && (
            <button className="btn" type="button" onClick={() => void handleCheckOperation()} disabled={checking} aria-busy={checking}>
              Comprobar estado
            </button>
          )}
        </div>
      )}
      <div className="dashboard">
        <div className="column">
          <OverviewConnection {...overview} />
          <OverviewSession ownerId={ownerId} connection={overview.connection} validateSession={overview.validateSession} />
        </div>
        <div className="column">
          <OverviewActivity {...overview} />
          <OverviewHost {...overview} />
        </div>
      </div>
    </div>
  </div>;
}
