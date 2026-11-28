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

// Reconciliación DB-authoritative. Re-fetcha el hilo activo desde la DB cuando
// el dash recupera la capacidad de mostrar mensajes que se completaron mientras
// estaba "ciego": (a) al RECONECTAR el WS tras una caída, (b) al volver a la
// pestaña (visibilitychange), (c) cuando Core EMPUJA un `chat.synced` tras
// persistir un mensaje (poke server-push → instantáneo sin cambiar de pestaña).
// El stream `chat.stream.*` es run-scoped (solo el socket que originó el run lo
// recibe); el poke (c) cubre los dashes que miran la conv pero no la originaron.
// Así cualquier mensaje que Core persistió aparece solo, sin F5. `loadMessages`
// ya mergea idempotente (dedup por client_temp_id). Montado en Shell (persistente).

import { useEffect, useRef } from 'react';
import { useWebSocketStore } from '@/stores/websocket.store';
import { useAuthStore } from '@/stores/auth.store';
import { useWebSocket } from './use-websocket';
import { useChatStore } from '@/stores/chat.store';
import { hasPresentedChatHistory, notifySharedChatHistory } from '@/modules/chat/openclaw/chat-history-registry';

function reconcile(reason: 'connection' | 'visible', openingChat = false): void {
  const cs = useChatStore.getState();
  void cs.loadConversations();
  const conversationId = cs.activeConversationId;
  if (!conversationId || openingChat) return;
  const { user, sessionGeneration } = useAuthStore.getState();
  const route = { principal: `${user?.id ?? ''}:${sessionGeneration}`, conversationId };
  if (hasPresentedChatHistory(route)) {
    // The native history owner already refreshes on a new connection and
    // enriches the authorized window with the Core ledger.
    if (reason === 'visible') notifySharedChatHistory(route, 'committed');
    return;
  }
  void cs.loadMessages(conversationId, { reconcile: 'background' });
}

export function useChatReconcile(chatRoute = false): void {
  const status = useWebSocketStore((s) => s.status);
  const prevStatus = useRef(status);
  const connectedBefore = useRef(false);
  const conversationId = useChatStore((s) => s.activeConversationId);
  const statusSubmissionId = useChatStore((s) => s.streamingMessage?.statusSubmissionId);
  const generation = useAuthStore((s) => s.sessionGeneration);

  // The terminal frame and the history notification use different delivery
  // paths. If neither reaches this tab, check the durable receipt twice at
  // most. History can finish only this exact command, never replay it.
  useEffect(() => {
    if (!conversationId || !statusSubmissionId) return;
    const controller = new AbortController();
    let reading = false;
    const read = async () => {
      const chat = useChatStore.getState();
      if (reading || useAuthStore.getState().sessionGeneration !== generation
        || chat.activeConversationId !== conversationId
        || chat.streamingMessage?.statusSubmissionId !== statusSubmissionId) return;
      reading = true;
      try { await chat.loadMessages(conversationId, { reconcile: 'background', signal: controller.signal }); }
      finally { reading = false; }
    };
    const soft = window.setTimeout(() => { void read(); }, 12_000);
    const hard = window.setTimeout(() => { void read(); }, 36_000);
    return () => {
      window.clearTimeout(soft);
      window.clearTimeout(hard);
      controller.abort();
    };
  }, [conversationId, generation, statusSubmissionId]);

  // (a) Reconexión del WS: transición no-connected → connected.
  useEffect(() => {
    const prev = prevStatus.current;
    prevStatus.current = status;
    if (status === 'connected' && prev !== 'connected') {
      // On a direct Chat entry the conversation summary and native history
      // are still loading. Their owner reads the ledger after authorization.
      reconcile('connection', chatRoute && !connectedBefore.current);
      connectedBefore.current = true;
    }
  }, [chatRoute, status]);

  // (b) Pestaña vuelve a ser visible.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') reconcile('visible');
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // (c) Poke server-push `chat.synced {conversation_id}`: Core acaba de persistir
  // un mensaje. Reconciliamos AL INSTANTE sin esperar a visibilitychange/reconnect
  // (caso del usuario mirando la conv en primer plano cuando llega un mensaje que
  // el stream run-scoped no entregó a este socket). Debounced ~150ms para coalescer
  // el poke del user + el del assistant del mismo turno.
  const syncedEvent = useWebSocket('chat.synced');
  const pokeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!syncedEvent) return;
    const convId = syncedEvent.data?.conversation_id as string | undefined;
    if (!convId) return;
    // Restore is an authoritative rewind, not an append. Process it even for
    // a cached inactive chat and don't lose it in the ordinary sync debounce.
    // The Shell workspace listener consumes every authoritative reset without React batching.
    if (syncedEvent.data?.history_reset === true || syncedEvent.data?.history_replaced === true) return;

    if (pokeTimer.current) clearTimeout(pokeTimer.current);
    pokeTimer.current = setTimeout(() => {
      const cs = useChatStore.getState();
      void cs.loadConversations(); // refresca el sidebar (último mensaje / orden)
      // El hilo solo se recarga si es el que el usuario mira; los demás se
      // reconcilian al abrirlos (loadMessages en cambio de activeConversationId).
      if (convId === cs.activeConversationId) void cs.loadMessages(convId, { reconcile: 'background' });
    }, 150);
  }, [syncedEvent]);
  useEffect(() => () => { if (pokeTimer.current) clearTimeout(pokeTimer.current); }, []);
}
