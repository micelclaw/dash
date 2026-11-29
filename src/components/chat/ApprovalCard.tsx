/**
 * Copyright (c) 2026 Micelclaw (Víctor García Valdunciel)
 * All rights reserved.
 *
 * This file is part of Micelclaw OS and is proprietary software.
 * Unauthorized copying, modification, distribution, or use of this
 * file, via any medium, is strictly prohibited.
 *
 * See LICENSE in the root of this repository for full terms.
 * https://micelclaw.com
 */

import { useRef, useState } from 'react';
import type { MessageApproval } from '@/types/chat';
import { useSecurityStore } from '@/stores/security.store';
import { useChatStore } from '@/stores/chat.store';
import { ApiError } from '@/services/api';

type ApprovalDecision = 'allow_once' | 'allow_session' | 'allow_persistent_rule';

const staleDecisionCodes = new Set([
  'SECURITY_POLICY_CHANGED', 'GUARD_APPROVAL_STALE', 'PROTECTED_FLOOR_CHANGED', 'CANONICAL_REQUEST_CHANGED',
]);

export function ApprovalCard({ approval, onDecisionSettled, readOnly = false, revalidating = false }: {
  approval: MessageApproval;
  onDecisionSettled?: (resolved: boolean) => void;
  readOnly?: boolean;
  revalidating?: boolean;
}) {
  const [loading, setLoading] = useState(false);
  const [credentialInput, setCredentialInput] = useState('');
  const [pendingDecision, setPendingDecision] = useState<ApprovalDecision | null>(null);
  const [error, setError] = useState('');
  const [decisionBlocked, setDecisionBlocked] = useState(false);
  const inFlight = useRef(false);
  const approveApproval = useSecurityStore((s) => s.approveApproval);
  const rejectApproval = useSecurityStore((s) => s.rejectApproval);
  const updateApprovalStatus = useChatStore((s) => s.updateApprovalStatus);

  const isPending = approval.status === 'pending';
  const actionsBlocked = readOnly || revalidating || decisionBlocked;
  const isL3 = (approval.core_level ?? approval.level) === 3;
  const authority = approval.authority
    ?? (approval.source === 'openclaw_exec' ? 'openclaw_exec'
      : approval.source === 'openclaw_plugin' ? 'openclaw_plugin'
        : 'core_action');
  const offeredDecisions = new Set(approval.allowed_decisions ?? []);
  const decisionsDeclared = approval.allowed_decisions !== undefined;
  // Core actions keep their established allow-once/deny compatibility path.
  // Old provider frames without the field also retain that path, while an
  // explicitly empty array means there is no action the UI may offer.
  const compatibilityDecisions = authority === 'core_action' || !decisionsDeclared;
  const canAllowOnce = compatibilityDecisions || offeredDecisions.has('allow-once');
  const canAllowAlways = offeredDecisions.has('allow-always');
  const canDeny = compatibilityDecisions || offeredDecisions.has('deny');
  const alwaysDecision = authority === 'openclaw_exec' ? 'allow_persistent_rule' : 'allow_session';
  const isDecisionOffered = (decision: ApprovalDecision) =>
    decision === 'allow_once' ? canAllowOnce : canAllowAlways && decision === alwaysDecision;
  const risk = approval.risk ?? (isL3 ? 'critical' : approval.level === 2 ? 'medium' : 'low');
  const protectedCategoryLabels: Record<string, string> = {
    secrets_credentials: 'Secretos y credenciales',
    destructive_filesystem: 'Cambios destructivos en archivos',
    external_workspace_write: 'Escritura fuera del workspace',
    security_control_plane: 'Control de seguridad',
    audit_tampering: 'Modificación de auditoría',
    system_services_packages: 'Servicios y paquetes del sistema',
    network_control_plane: 'Control de red',
    container_host_orchestration: 'Contenedores y host',
    database_administration: 'Administración de bases de datos',
    sensitive_external_effect: 'Efecto externo sensible',
    financial_legal: 'Operación financiera o legal',
    dynamic_code_execution: 'Ejecución de código',
    unknown_operation: 'Operación no clasificada',
  };
  const protectedCategory = approval.presentation?.protected_category;
  const expiresAt = new Date(approval.expires_at);
  const now = new Date();
  const secondsLeft = Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / 1000));
  const minutesLeft = Math.ceil(secondsLeft / 60);
  const isExpired = secondsLeft <= 0 && isPending;
  const showCredentialInput = pendingDecision !== null && isPending && !isExpired && isL3
    && isDecisionOffered(pendingDecision);
  if (pendingDecision !== null && !showCredentialInput) {
    setPendingDecision(null);
    setCredentialInput('');
  }

  const statusColor = {
    pending: 'var(--amber)',
    approved: '#22c55e',
    rejected: '#ef4444',
    expired: 'var(--text-dim)',
    resolved_elsewhere: '#60a5fa',
    interrupted: 'var(--text-dim)',
    provider_removed: 'var(--text-dim)',
    blocked_by_policy: '#ef4444',
    executed: '#22c55e',
  }[approval.status];

  const statusLabel = {
    pending: isExpired ? 'Caducada' : 'Pendiente',
    approved: approval.resolution === 'allow_session' ? 'Permitida durante la sesión'
      : approval.resolution === 'allow_persistent_rule' ? 'Regla persistente creada'
      : approval.resolution === 'external' ? 'Resuelta desde otra interfaz' : 'Permitida una vez',
    rejected: 'Denegada',
    expired: 'Caducada',
    resolved_elsewhere: 'Resuelta desde otra interfaz',
    interrupted: 'Interrumpida',
    provider_removed: 'Retirada por el proveedor',
    blocked_by_policy: 'Bloqueada por la política',
    executed: 'Ejecutada',
  }[approval.status];

  const handleApprove = async (decision: ApprovalDecision) => {
    if (actionsBlocked || inFlight.current || !isPending || Date.now() >= expiresAt.getTime() || !isDecisionOffered(decision)) return;
    if (isL3) {
      if (pendingDecision !== decision) {
        setCredentialInput('');
        setPendingDecision(decision);
        return;
      }
      if (!credentialInput) return;
    }
    inFlight.current = true;
    setError('');
    setLoading(true);
    let terminal = false;
    try {
      const resolved = await approveApproval(approval.id, isL3 ? credentialInput : undefined, decision);
      if (resolved.status !== 'pending') {
        terminal = true;
        updateApprovalStatus(approval.id, resolved.status, resolved.resolution);
      }
      setPendingDecision(null);
      setCredentialInput('');
    } catch (e: unknown) {
      const code = e instanceof ApiError ? e.code : e instanceof Error ? e.message : 'Error';
      if (staleDecisionCodes.has(code)) {
        setDecisionBlocked(true);
        setCredentialInput('');
        setPendingDecision(null);
      }
      const messages: Record<string, string> = {
        INVALID_CREDENTIAL: 'Core no pudo validar el PIN o la contraseña de esta cuenta.',
        INVALID_PIN: 'Core no pudo validar el PIN o la contraseña de esta cuenta.',
        CREDENTIAL_REQUIRED: 'Introduce el PIN o la contraseña de esta cuenta.',
        PIN_REQUIRED: 'Introduce el PIN o la contraseña de esta cuenta.',
        GATEWAY_APPROVAL_FAILED: 'Gateway no confirmó la decisión. Esto no demuestra que el PIN sea incorrecto; actualiza el estado antes de reintentar.',
        PROVIDER_UNAVAILABLE: 'El servicio de aprobaciones no está disponible. Esto no demuestra que el PIN sea incorrecto.',
        SECURITY_POLICY_CHANGED: 'La política cambió desde que apareció esta aprobación. No se autorizó; pide una solicitud nueva.',
        SECURITY_POLICY_UNVERIFIED: 'No se pudo verificar la política actual del agente; la aprobación se bloqueó por seguridad.',
        GUARD_APPROVAL_STALE: 'La aprobación corresponde a una versión anterior de la política. Pide una solicitud nueva.',
        PROTECTED_FLOOR_CHANGED: 'El nivel de protección cambió; no se autorizó esta solicitud antigua.',
        CANONICAL_REQUEST_CHANGED: 'La operación cambió desde que apareció esta tarjeta; no se autorizó.',
        UNATTENDED_APPROVAL_BLOCKED: 'Esta solicitud pertenece a una tarea automática y no puede aprobarse desde el chat.',
        SECURE_CREDENTIAL_RATE_LIMITED: 'Se alcanzó el límite temporal de intentos. Espera un minuto antes de volver a probar.',
        PROVIDER_RESOLUTION_NOT_RECONCILED: 'Gateway recibió una decisión, pero Core no pudo confirmar el estado. Actualiza la tarjeta antes de reintentar.',
      };
      setError(messages[code] ?? (e instanceof ApiError ? `No se pudo resolver la aprobación (${code}).` : 'No se pudo aprobar.'));
    } finally {
      inFlight.current = false;
      setLoading(false);
      onDecisionSettled?.(terminal);
    }
  };

  const handleReject = async () => {
    if (actionsBlocked || inFlight.current || !isPending || Date.now() >= expiresAt.getTime() || !canDeny) return;
    inFlight.current = true;
    setError('');
    setLoading(true);
    let terminal = false;
    try {
      const resolved = await rejectApproval(approval.id);
      if (resolved.status !== 'pending') {
        terminal = true;
        updateApprovalStatus(approval.id, resolved.status, resolved.resolution);
      }
    } catch (error: unknown) {
      if (error instanceof ApiError && staleDecisionCodes.has(error.code)) {
        setDecisionBlocked(true);
        setCredentialInput('');
        setPendingDecision(null);
        setError('La política cambió. Consulta el estado de esta solicitud.');
      } else setError('No se pudo denegar la aprobación.');
    } finally {
      inFlight.current = false;
      setLoading(false);
      onDecisionSettled?.(terminal);
    }
  };

  return (
    <div style={{ display: 'flex', justifyContent: 'flex-start', padding: '4px 0' }}>
      <div
        style={{
          maxWidth: '85%',
          padding: '12px 16px',
          background: 'var(--card)',
          borderRadius: '12px 12px 12px 4px',
          border: `1px solid ${statusColor}`,
          fontSize: '0.875rem',
          lineHeight: 1.5,
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <span style={{ fontSize: '1.1rem' }}>{'\u{1F6E1}'}</span>
          <span style={{ fontWeight: 600, color: statusColor }}>
            {authority === 'openclaw_exec' ? 'El agente quiere ejecutar un comando'
              : authority === 'openclaw_plugin' ? 'El runtime necesita permiso'
                : authority === 'external_mcp' ? 'Un servicio externo necesita permiso'
                  : `Permiso requerido (L${approval.level})`}
          </span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
          <span style={{ padding: '2px 7px', borderRadius: 999, background: 'var(--surface)', color: 'var(--text-muted)', fontSize: '0.6875rem' }}>
            {authority.replaceAll('_', ' ')}
          </span>
          <span style={{ padding: '2px 7px', borderRadius: 999, background: risk === 'critical' || risk === 'high' ? '#ef444418' : '#f59e0b18', color: risk === 'critical' || risk === 'high' ? '#ef4444' : '#f59e0b', fontSize: '0.6875rem' }}>
            {risk} risk
          </span>
        </div>

        {/* Operation + summary */}
        <div style={{ marginBottom: 8, color: 'var(--text)' }}>
          <div style={{ fontWeight: 500 }}>{approval.operation}</div>
          <div style={{ color: 'var(--text-dim)', fontSize: '0.8125rem' }}>{approval.summary}</div>
        </div>

        {approval.presentation?.secure_confirmation && (
          <div role="note" style={{ marginBottom: 8, padding: '7px 9px', borderRadius: 'var(--radius-sm)', background: '#f59e0b12', color: 'var(--text-dim)', fontSize: '0.75rem' }}>
            <strong style={{ color: 'var(--amber)' }}>El PIN lo exige la política de seguridad</strong>
            {protectedCategory && <span>: {protectedCategoryLabels[protectedCategory] ?? 'acción protegida'}</span>}
            {approval.presentation.tool_name && <span> · Herramienta: {approval.presentation.tool_name}</span>}
            <div>Esto no significa que todas las lecturas necesiten PIN. La ruta exacta se oculta si puede contener información sensible.</div>
          </div>
        )}

        {/* Expiry */}
        {isPending && !isExpired && (
          <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginBottom: 8 }}>
            Expira en {secondsLeft < 60 ? `${secondsLeft} s` : `${minutesLeft} min`}
          </div>
        )}

        {/* Status badge for resolved */}
        {!isPending && (
          <div style={{
            display: 'inline-block',
            padding: '2px 8px',
            borderRadius: 'var(--radius-sm)',
            background: statusColor,
            color: '#fff',
            fontSize: '0.75rem',
            fontWeight: 600,
            marginBottom: 4,
          }}>
            {statusLabel}
          </div>
        )}

        {/* Actions for pending */}
        {isPending && !isExpired && actionsBlocked && (
          <p role={decisionBlocked ? 'alert' : 'status'} className="text-xs text-muted-foreground">
            {decisionBlocked ? error : readOnly ? 'Esta conversación es de sólo lectura.' : 'La decisión requiere una comprobación nueva.'}
          </p>
        )}
        {isPending && !isExpired && !actionsBlocked && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {!canAllowOnce && !canAllowAlways && !canDeny && (
              <div style={{ color: 'var(--text-dim)', fontSize: '0.75rem' }}>
                Esta solicitud no ofrece decisiones resolubles desde el Dash.
              </div>
            )}
            {showCredentialInput && (
              <input
                type="password"
                placeholder="PIN o contrasena"
                value={credentialInput}
                onChange={(e) => setCredentialInput(e.target.value)}
                autoFocus
                style={{
                  padding: '6px 10px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border)',
                  background: 'var(--surface)',
                  color: 'var(--text)',
                  fontSize: '0.875rem',
                  width: 200,
                }}
                onKeyDown={(e) => { if (e.key === 'Enter' && pendingDecision) void handleApprove(pendingDecision); }}
              />
            )}
            {error && (
              <div style={{ color: '#ef4444', fontSize: '0.75rem' }}>{error}</div>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {showCredentialInput ? (
                <button
                  onClick={() => { if (pendingDecision) void handleApprove(pendingDecision); }}
                  disabled={loading || !credentialInput}
                  style={{
                    padding: '6px 16px', borderRadius: 'var(--radius-md)', border: 'none',
                    background: '#22c55e', color: '#fff',
                    fontWeight: 600, fontSize: '0.8125rem', cursor: loading ? 'wait' : 'pointer',
                    opacity: loading ? 0.6 : 1,
                  }}
                >
                  {loading ? '...' : pendingDecision === 'allow_persistent_rule'
                    ? 'Confirmar regla persistente'
                    : pendingDecision === 'allow_session' ? 'Confirmar durante la sesión' : 'Confirmar una vez'}
                </button>
              ) : (
                <>
                  {canAllowOnce && (
                    <button
                      onClick={() => void handleApprove('allow_once')}
                      disabled={loading}
                      style={{ padding: '6px 16px', borderRadius: 'var(--radius-md)', border: 'none', background: '#22c55e', color: '#fff', fontWeight: 600, fontSize: '0.8125rem', cursor: loading ? 'wait' : 'pointer', opacity: loading ? 0.6 : 1 }}
                    >
                      {loading ? '...' : 'Permitir una vez'}
                    </button>
                  )}
                  {canAllowAlways && (
                    <button
                      onClick={() => void handleApprove(alwaysDecision)}
                      disabled={loading}
                      style={{ padding: '6px 16px', borderRadius: 'var(--radius-md)', border: '1px solid #22c55e', background: 'transparent', color: '#22c55e', fontWeight: 600, fontSize: '0.8125rem', cursor: loading ? 'wait' : 'pointer', opacity: loading ? 0.6 : 1 }}
                    >
                      {authority === 'openclaw_exec' ? 'Crear regla persistente' : 'Durante esta sesión'}
                    </button>
                  )}
                </>
              )}
              {canDeny && (
                <button
                  onClick={handleReject}
                  disabled={loading}
                  style={{ padding: '6px 16px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'transparent', color: '#ef4444', fontWeight: 600, fontSize: '0.8125rem', cursor: loading ? 'wait' : 'pointer', opacity: loading ? 0.6 : 1 }}
                >
                  Denegar
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
