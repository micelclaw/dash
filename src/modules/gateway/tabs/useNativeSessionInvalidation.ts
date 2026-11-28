import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useWebSocketStore } from '@/stores/websocket.store';

/** Invalidations carry no session data. The next read still uses the personal API. */
export function useNativeSessionInvalidation(invalidate: () => void) {
  const client = useWebSocketStore(value => value.client);
  const online = useWebSocketStore(value => value.status === 'connected') && !!client;
  const seenOnline = useRef(online);
  const waiting = useRef(false);
  const [waitingForWatch, setWaitingForWatch] = useState(false);
  // A revocation may have occurred while the observer was disconnected.
  const suspended = (!online && seenOnline.current) || waitingForWatch;
  useLayoutEffect(() => {
    if (online) seenOnline.current = true;
    else if (seenOnline.current && !waiting.current) {
      waiting.current = true;
      setWaitingForWatch(true);
      invalidate();
    }
  }, [online, invalidate]);
  useEffect(() => {
    if (!client || !online) return;
    const stops = ['chat.access.revoked', 'chat.collaboration.changed', 'gateway.sessions.invalidate', 'gateway.sessions.read-markers']
      .map(event => client.on(event, invalidate));
    stops.push(client.on('gateway.sessions.watch-ready', () => {
      if (!waiting.current) return;
      waiting.current = false;
      setWaitingForWatch(false);
    }));
    client.send('gateway.sessions.watch');
    return () => { stops.forEach(stop => stop()); client.send('gateway.sessions.unwatch'); };
  }, [client, online, invalidate]);
  return suspended;
}
