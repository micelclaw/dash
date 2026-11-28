import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useAuthStore } from '@/stores/auth.store';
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

// ÚNICA suscripción global a `chat.stream.*`. Montada en Shell (persistente toda
// la app) — así un `chat.stream.done` NO se descarta cuando el usuario navega
// fuera del chat (antes el handler vivía en ChatPage/BottomBar, que se desmontan
// → done perdido → mensaje colgado → había que hacer F5). ChatPage/BottomBar
// ahora solo RENDERIZAN del store. DB-authoritative: este handler actualiza el
// store en vivo; `loadMessages` reconcilia desde DB como red (ver use-chat-reconcile).
//
// IMPORTANTE: nos suscribimos DIRECTO al cliente WS (no vía `useWebSocket`, que
// devuelve solo el ÚLTIMO evento por estado de React). En una RÁFAGA de varios
// `chat.stream.tool` en el mismo tick, `useWebSocket`+`useEffect` perdía los
// intermedios (React batchea los setEvent → el efecto solo ve el último). El
// `dispatch` del cliente (services/websocket.ts) invoca este callback por CADA
// frame → cero pérdida. Ver docs/reference/chat-streaming-sync.md.

import { useEffect } from 'react';
import { toast } from 'sonner';
import { useWebSocketStore } from '@/stores/websocket.store';
import { useChatStore } from '@/stores/chat.store';
import { useNativeCanvasBoardStore } from '@/stores/native-canvas-board.store';
import { confirmChatDraft, isChatAdmission, restoreRejectedChatDraft } from '@/lib/chat-composer-draft';
import { isRetiredChatRun, isChatRunSettledFromHistory, resetRetiredChatRuns, retireChatRun,
  retireCancelledChatRun, takeCancelledRunTerminal } from '@/lib/chat-stream-retirement';
import { isTalkTurnSubmission } from '@/lib/openclaw-chat/talk-turn';
import { observeNativeChatSubmission } from '@/modules/chat/openclaw/chat-outbox-owner';
import type { ToolCallRecord } from '@/types/chat';
import type { WsEvent } from '@/types/websocket';

interface SmoothStream {
  runId?: string;
  chunks: string[];
  timer: ReturnType<typeof setInterval>;
  onDrain?: () => void;
}

const smoothStreams = new Map<string, SmoothStream>();

function splitCatchupText(text: string): string[] {
  const target = Math.max(12, Math.ceil(text.length / 60));
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    let end = Math.min(text.length, cursor + target);
    if (end < text.length) {
      const nextSpace = text.indexOf(' ', end);
      if (nextSpace >= 0 && nextSpace - end <= 12) end = nextSpace + 1;
    }
    chunks.push(text.slice(cursor, end));
    cursor = end;
  }
  return chunks;
}

/** Some providers (notably a Codex app-server run resumed after approval)
 * emit no deltas and then send the whole final block in one frame. Pace only
 * those large catch-up frames so the user still sees progressive output. */
function appendTokenWithFinalFallback(conversationId: string, token: string, runId?: string): void {
  if (token.length < 120 && !smoothStreams.has(conversationId)) {
    useChatStore.getState().appendStreamToken(conversationId, token, 'text', runId);
    return;
  }

  let existing = smoothStreams.get(conversationId);
  if (existing && existing.runId && runId && existing.runId !== runId) {
    cancelSmoothStream(conversationId);
    existing = undefined;
  }
  if (existing) {
    existing.chunks.push(...splitCatchupText(token));
    return;
  }

  const generation = useAuthStore.getState().sessionGeneration;
  const epoch = useChatWorkspaceStore.getState().byConversation[conversationId]?.epoch ?? 0;
  const stream: SmoothStream = {
    runId,
    chunks: splitCatchupText(token),
    timer: setInterval(() => {
      if (runId && isChatRunSettledFromHistory(conversationId, runId)) {
        if (smoothStreams.get(conversationId) === stream) cancelSmoothStream(conversationId);
        else clearInterval(stream.timer);
        return;
      }
      if (smoothStreams.get(conversationId) !== stream || useAuthStore.getState().sessionGeneration !== generation || (useChatWorkspaceStore.getState().byConversation[conversationId]?.epoch ?? 0) !== epoch || useChatWorkspaceStore.getState().byConversation[conversationId]?.revoked) { clearInterval(stream.timer); if (smoothStreams.get(conversationId) === stream) smoothStreams.delete(conversationId); return; }
      const chunk = stream.chunks.shift();
      if (chunk) useChatStore.getState().appendStreamToken(conversationId, chunk, 'text', runId);
      if (stream.chunks.length === 0) {
        clearInterval(stream.timer);
        smoothStreams.delete(conversationId);
        stream.onDrain?.();
      }
    }, 14),
  };
  smoothStreams.set(conversationId, stream);
}

function cancelSmoothStream(conversationId: string): void {
  const stream = smoothStreams.get(conversationId);
  if (!stream) return;
  clearInterval(stream.timer);
  smoothStreams.delete(conversationId);
}

/** Retire only the local presentation of a removed history/run, without cancelling the agent task. */
export function retireChatStreamPresentation(conversationId: string): void {
  const active = useChatStore.getState().streams.get(conversationId);
  if (active?.runId) retireChatRun(conversationId, active.runId);
  const pending = smoothStreams.get(conversationId);
  if (pending?.runId) retireChatRun(conversationId, pending.runId);
  cancelSmoothStream(conversationId);
}

export function useChatStreamSubscription(): void {
  const generation = useAuthStore(s => s.sessionGeneration);
  const client = useWebSocketStore((s) => s.client);
  const activeConversationId = useChatStore((s) => s.activeConversationId);

  useEffect(() => {
    if (!client || !activeConversationId) return;
    void useChatStore.getState().recoverActiveToolRun(activeConversationId);
  }, [client, activeConversationId]);

  useEffect(() => {
    if (!client) return;
    const unsubscribe = client.on('chat.stream.*', (streamEvent: WsEvent) => {
      if (useAuthStore.getState().sessionGeneration !== generation) return;
      const data = streamEvent.data;
      const convId = data.conversation_id as string;
      const runId = typeof data.run_id === 'string' ? data.run_id : undefined;
      if (typeof convId !== 'string' || useChatWorkspaceStore.getState().byConversation[convId]?.revoked) return;
      observeNativeChatSubmission(streamEvent.event, data);
      if (runId && isRetiredChatRun(convId, runId)) {
        if (streamEvent.event === 'chat.stream.done' && takeCancelledRunTerminal(convId, runId)) {
          void useChatStore.getState().loadMessages(convId, { reconcile: 'background' });
        }
        return;
      }
      // Acciones estables de Zustand → getState evita re-suscripción por deps.
      const s = useChatStore.getState();
      const stream = s.streams.get(convId);
      const isBackground = s.backgroundRuns.has(convId)
        || s.conversations.find((conversation) => conversation.id === convId)?.is_background === true;

      switch (streamEvent.event) {
        case 'chat.stream.start':
          if (runId && stream?.runId === runId) break;
          if (runId && stream?.runId) retireChatRun(convId, stream.runId);
          cancelSmoothStream(convId);
          if (isBackground) {
            s.setBackgroundRunStatus(convId, 'running');
            break;
          }
          s.setStreamingMessage({
            conversationId: convId,
            runId,
            statusSubmissionId: typeof data.status_submission_id === 'string' ? data.status_submission_id : undefined,
            tokens: '', thinking: '', isThinking: false, tools: [],
          });
          break;
        case 'chat.stream.token':
          if (isBackground) break;
          appendTokenWithFinalFallback(convId, data.token as string, runId);
          break;
        case 'chat.stream.admitted':
          {
            const actorId = useAuthStore.getState().user?.id;
            if (actorId && typeof data.client_temp_id === 'string'
              && isChatAdmission({ run_id: data.gateway_run_id, method: data.method, status: data.status })) {
              confirmChatDraft(actorId, convId, data.client_temp_id,
                typeof data.native_session_id === 'string' ? data.native_session_id : undefined);
            }
          }
          if (runId && stream?.runId === runId
            && typeof data.gateway_run_id === 'string' && data.gateway_run_id) {
            s.setStreamingMessage({ ...stream, gatewayRunId: data.gateway_run_id,
              nativeSessionId: typeof data.native_session_id === 'string' ? data.native_session_id : undefined });
          }
          break;
        case 'chat.stream.submission_seen':
          if (typeof convId === 'string') void s.loadMessages(convId, { reconcile: 'background' });
          break;
        case 'chat.stream.cancellation':
          if (!runId || stream?.runId !== runId ||
              data.native_session_id !== undefined && stream.nativeSessionId !== data.native_session_id) break;
          if (data.status === 'confirmed') {
            toast.info('Gateway confirmó la cancelación de la ejecución.');
            cancelSmoothStream(convId);
            retireCancelledChatRun(convId, runId);
            s.clearStream(convId);
            void s.loadMessages(convId, { reconcile: 'background' });
          } else {
            s.setStreamingMessage({ ...stream, cancellationPending: false });
            if (data.status === 'denied') toast.error('Tu cuenta no puede detener esta ejecución.');
            else {
              void s.loadMessages(convId, { reconcile: 'background' });
              toast.warning('Gateway no confirmó la cancelación. Se ha vuelto a consultar la conversación.');
            }
          }
          break;
        case 'chat.stream.thinking':
          if (isBackground) break;
          s.appendStreamToken(convId, data.token as string, 'thinking', runId);
          break;
        case 'chat.stream.tool':
          if (isBackground) break;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          s.addToolEvent(convId, data as any);
          // Native show_widget writes the OpenClaw board directly. Unlike a
          // Core-initiated board PATCH, that path emits no canvas.board_changed
          // event through Core, so discard any pre-tool empty snapshot.
          if (data.tool === 'show_widget' && (data.status === 'completed' || data.status === 'success')) {
            useNativeCanvasBoardStore.getState().invalidate(convId);
          }
          break;
        case 'chat.stream.gateway_down':
          cancelSmoothStream(convId);
          if (isBackground) {
            s.setBackgroundRunStatus(convId, 'failed');
            void s.loadMessages(convId);
            break;
          }
          s.finalizeStream(convId, '', '__gateway_down__', 0);
          break;
        case 'chat.stream.error':
          {
            const actorId = useAuthStore.getState().user?.id;
            if (actorId && data.submission_rejected === true && typeof data.client_temp_id === 'string') {
              s.rejectOptimisticMessage(convId, data.client_temp_id);
              if (restoreRejectedChatDraft(actorId, convId, data.client_temp_id)) {
                toast.warning(typeof data.error === 'string' ? data.error : 'El borrador se conserva.');
              }
            }
          }
          if (isBackground) {
            s.setBackgroundRunStatus(convId, 'failed');
            void s.loadMessages(convId);
          }
          if (data.error_type === 'submission_not_recorded') toast.error('No se confirmó el registro del mensaje. Comprueba el historial antes de reenviarlo.');
          break;
        case 'chat.stream.system_message':
          s.addSystemMessage(
            convId,
            data.text as string,
            typeof data.command === 'string' ? data.command : null,
            typeof data.command_args === 'string' ? data.command_args : null,
          );
          break;
        case 'chat.stream.cleared':
          retireChatStreamPresentation(convId);
          s.clearConversationMessages(convId);
          break;
        case 'chat.stream.new_session':
          s.startNewConversation();
          break;
        case 'chat.stream.done':
          {
            if (runId) retireChatRun(convId, runId);
            if (isBackground) {
              s.setBackgroundRunStatus(convId, data.error_type ? 'failed' : 'completed');
              void s.loadMessages(convId, { replace: true });
              void s.loadConversations();
              break;
            }
            const finalize = () => {
              if (runId && isChatRunSettledFromHistory(convId, runId)) return;
              useChatStore.getState().finalizeStream(
                convId,
                data.full_text as string,
                data.model as string | undefined,
                data.tokens_used as number | undefined,
                data.error_type as string | undefined,
                Array.isArray(data.tool_calls) ? (data.tool_calls as ToolCallRecord[]) : undefined,
                typeof data.thinking === 'string' ? (data.thinking as string) : null,
                {
                  clientTempId: typeof data.client_temp_id === 'string' ? data.client_temp_id : null,
                  userMessageId: typeof data.user_message_id === 'string' ? data.user_message_id : null,
                  assistantMessageId: typeof data.assistant_message_id === 'string' ? data.assistant_message_id : null,
                  errorDetail: typeof data.error_detail === 'string' ? data.error_detail : null,
                  runId: runId ?? null,
                  command: data.command === 'status' ? 'status' : undefined,
                },
                Array.isArray(data.messages)
                  ? (data.messages as Array<{ id: string; text: string; tool_calls: ToolCallRecord[] | null; thinking: string | null; created_at: string }>)
                  : undefined,
              );
              if (Array.isArray(data.tool_calls) && data.tool_calls.some((call) => {
                const tool = call as Record<string, unknown>;
                return tool.tool === 'show_widget' && (tool.status === 'completed' || tool.status === 'success');
              })) {
                useNativeCanvasBoardStore.getState().invalidate(convId);
              }
              if (data.model !== 'error' && !isTalkTurnSubmission(data.client_temp_id)) {
                window.dispatchEvent(new CustomEvent('claw:tts-autoplay', {
                  detail: { text: data.full_text as string },
                }));
              }
            };
            const pending = smoothStreams.get(convId);
            if (pending && (!pending.runId || !runId || pending.runId === runId)) pending.onDrain = finalize;
            else if (pending) return;
            else finalize();
          }
          break;
      }
    });
    return () => {
      unsubscribe();
      for (const stream of smoothStreams.values()) clearInterval(stream.timer);
      smoothStreams.clear();
    };
  }, [client, generation]);
}

useAuthStore.subscribe((s, previous) => {
  if (s.sessionGeneration === previous.sessionGeneration && s.user?.id === previous.user?.id) return;
  for (const stream of smoothStreams.values()) clearInterval(stream.timer);
  smoothStreams.clear(); resetRetiredChatRuns();
});
