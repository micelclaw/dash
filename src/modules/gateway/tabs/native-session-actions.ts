import { api } from '@/services/api';
import { gatewaySessionDestinationHref, nativeGatewaySessionHref, type NativeSessionDestination } from './native-gateway-navigation';

export type SessionAction = 'open' | 'new-tab' | 'new-window' | 'copy' | 'copy-preview' | 'copy-id';

export async function readSession(key: string, id: string, signal: AbortSignal) {
  const { data } = await api.post<{ data: NativeSessionDestination }>(
    '/conversations/native-session-target', { session_key: key, session_id: id }, { signal },
  );
  signal.throwIfAborted();
  if (data.session_key !== key || data.session_id !== id) throw new Error('SESSION_TARGET_CHANGED');
  return data;
}

export class SessionPopupBlockedError extends Error {}

export async function runNativeSessionAction(key: string, id: string, action: SessionAction, {
  signal, isCurrent, onNavigate,
}: {
  signal: AbortSignal;
  isCurrent: () => boolean;
  onNavigate: (href: string) => void | Promise<void>;
}) {
  // Allocate synchronously within the user's gesture. No destination loads
  // until the same principal and exact session have been verified.
  const popup = action === 'new-tab' || action === 'new-window'
    ? window.open('', '_blank', action === 'new-window' ? 'popup' : undefined)
    : undefined;
  if (popup === null) throw new SessionPopupBlockedError();
  if (popup) popup.opener = null;
  let opened = false;
  try {
    const target = await readSession(key, id, signal);
    if (!isCurrent()) return;
    if (action === 'copy-id') {
      await navigator.clipboard.writeText(target.session_id);
      return isCurrent() ? 'copied' : undefined;
    }
    const href = action === 'copy-preview' ? nativeGatewaySessionHref(target, true) : gatewaySessionDestinationHref(target);
    if (popup) {
      if (!popup.closed) {
        popup.location.replace(href);
        opened = true;
      }
    } else if (action === 'copy' || action === 'copy-preview') {
      await navigator.clipboard.writeText(new URL(href, window.location.origin).href);
      return isCurrent() ? 'copied' : undefined;
    } else {
      await onNavigate(href);
    }
  } finally {
    if (popup && !opened) popup.close();
  }
}
