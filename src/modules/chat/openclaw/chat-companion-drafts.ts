/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-session-companion.ts thread lifetime and history reconciliation.
 */
import { create } from 'zustand';
import { ApiError, api } from '@/services/api';
import { useAuthStore } from '@/stores/auth.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import type { ChatSendScope } from './chat-send-contract';
import type { CompanionImage } from './chat-companion-images';

export type CompanionExchange = { question: string; answer: string; ts: number };
export type CompanionAttempt = { question: string; known: number[]; startedAt: number; imageIds?: string[] };
export type CompanionSelection = { model?: string | null; thinking_level?: string; fast_mode?: boolean | 'auto' | 'ultrafast' };
export type CompanionLaunch = { id: string; question: string; selection?: CompanionSelection; images: CompanionImage[] };
type CompanionDraft = {
  text: string;
  textRevision?: number;
  attempt?: CompanionAttempt;
  delivery?: 'sending' | 'unknown' | 'rejected';
  receipt?: CompanionExchange;
  selection?: CompanionSelection;
  images?: CompanionImage[];
  resetState?: 'requesting' | 'unconfirmed' | 'rejected';
  resetRevision?: number;
  launch?: CompanionLaunch;
};

const prefix = 'micelclaw.chat.companion:';
export const emptyCompanionDraft: CompanionDraft = { text: '' };
export const useCompanionDrafts = create<{ drafts: Record<string, CompanionDraft> }>(() => ({ drafts: {} }));
const pendingImages = new Map<string, Map<AbortController, string[]>>();

export function companionResetPending(state: CompanionDraft['resetState']): boolean {
  return state === 'requesting' || state === 'unconfirmed';
}

export function trackCompanionImages(key: string, controller: AbortController, ids: string[]) {
  const pending = pendingImages.get(key) ?? new Map<AbortController, string[]>();
  pendingImages.set(key, pending);
  pending.set(controller, ids);
  return () => {
    pending.delete(controller);
    if (pending.size === 0 && pendingImages.get(key) === pending) pendingImages.delete(key);
  };
}

export function companionDraftKey(scope: ChatSendScope) {
  return prefix + JSON.stringify([scope.principal, scope.conversationId, scope.sessionId]);
}

export function useCompanionReset(scope: ChatSendScope) {
  const key = companionDraftKey(scope);
  const draft = useCompanionDrafts(state => state.drafts[key]) ?? readCompanionDraft(key);
  const connected = useWebSocketStore(state => state.status === 'connected');
  return { state: draft.resetState, disabled: !connected || Boolean(draft.attempt) || companionResetPending(draft.resetState) };
}

export function readCompanionDraft(key: string): CompanionDraft {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return emptyCompanionDraft;
    const value = JSON.parse(raw) as Partial<CompanionDraft> | null;
    const text = value && typeof value.text === 'string' ? value.text.slice(0, 400) : '';
    const attempt = value?.attempt;
    const stored = value?.selection;
    const model = stored?.model;
    const effort = stored?.thinking_level;
    const speed = stored?.fast_mode;
    const selection = stored && {
      model: model === null || typeof model === 'string' && model.length <= 512 && /^[^@/\s]+\/[^@\s]+$/u.test(model) ? model : undefined,
      thinking_level: typeof effort === 'string' && effort.length <= 32 ? effort : undefined,
      fast_mode: typeof speed === 'boolean' || speed === 'auto' || speed === 'ultrafast' ? speed : undefined,
    };
    const resetState = value?.resetState === 'unconfirmed' || value?.resetState === 'requesting' ? 'unconfirmed' : undefined;
    if (typeof attempt?.question === 'string' && attempt.question.length > 0 && attempt.question.length <= 400 &&
      Number.isSafeInteger(attempt.startedAt) && attempt.startedAt > 0 &&
      Array.isArray(attempt.known) && attempt.known.length <= 24 && attempt.known.every(ts => Number.isSafeInteger(ts) && ts >= 0)) {
      return { text, attempt: { question: attempt.question, known: attempt.known, startedAt: attempt.startedAt }, delivery: 'unknown', selection, resetState };
    }
    return { text, selection, resetState };
  } catch { return emptyCompanionDraft; }
}

export function updateCompanionDraft(key: string, update: (current: CompanionDraft) => CompanionDraft) {
  const current = useCompanionDrafts.getState().drafts[key] ?? readCompanionDraft(key);
  const value = update(current);
  if (value === current) return;
  // Editing the rail after issuing a command retires its automatic intent.
  // A pending load must not send the old text or an attachment just removed.
  const edited = value.text !== current.text || value.images !== current.images || value.selection !== current.selection;
  const launch = edited && value.launch === current.launch ? undefined : value.launch;
  const next = { ...value, launch, textRevision: (current.textRevision ?? 0) + Number(value.text !== current.text),
    resetRevision: value.resetRevision ?? current.resetRevision };
  useCompanionDrafts.setState(state => ({ drafts: { ...state.drafts, [key]: next } }));
  // Keep image payloads in memory, including when the pane closes. Persist
  // only the text, controls, and anchors for inspecting an uncertain send.
  try {
    if (next.text || next.attempt || next.selection || next.resetState) sessionStorage.setItem(key, JSON.stringify({
      text: next.text, selection: next.selection, resetState: next.resetState, attempt: next.attempt && {
        question: next.attempt.question, known: next.attempt.known, startedAt: next.attempt.startedAt,
      },
    }));
    else sessionStorage.removeItem(key);
  } catch { /* the current runtime retains the draft and attempt */ }
}

/** The question survives reload as a draft. Only the live launch can submit it. */
export function stageCompanionLaunch(scope: ChatSendScope, question: string) {
  if (question.length > 400) return { warning: 'La pregunta lateral admite hasta 400 caracteres.' };
  const key = companionDraftKey(scope);
  const current = useCompanionDrafts.getState().drafts[key] ?? readCompanionDraft(key);
  if (question && (current.attempt || companionResetPending(current.resetState))) {
    return { warning: 'Espera a que se confirme la operación del Chat lateral. La pregunta sigue en tu borrador.' };
  }
  if (question && current.text.trim() && current.text.trim() !== question) {
    return { warning: 'El Chat lateral ya tiene un borrador. Tu pregunta se conserva aquí.' };
  }
  const id = crypto.randomUUID();
  updateCompanionDraft(key, state => ({ ...state, text: question || state.text,
    launch: { id, question, selection: state.selection && { ...state.selection }, images: [...(state.images ?? [])] } }));
  return { id };
}

export function retireCompanionLaunch(key: string, id: string) {
  updateCompanionDraft(key, state => state.launch?.id === id ? { ...state, launch: undefined } : state);
}

export async function resetCompanion(scope: ChatSendScope): Promise<boolean> {
  const key = companionDraftKey(scope);
  const authorized = () => {
    const { user, sessionGeneration } = useAuthStore.getState();
    return Boolean(user && `${user.id}:${sessionGeneration}` === scope.principal &&
      !useChatWorkspaceStore.getState().byConversation[scope.conversationId]?.revoked);
  };
  const before = useCompanionDrafts.getState().drafts[key] ?? readCompanionDraft(key);
  if (!authorized() || useWebSocketStore.getState().status !== 'connected' || before.attempt || companionResetPending(before.resetState)) return false;
  const reads = Array.from(pendingImages.get(key) ?? []);
  const images = new Set([...(before.images ?? []).map(image => image.id), ...reads.flatMap(([, ids]) => ids)]);
  updateCompanionDraft(key, state => ({ ...state, resetState: 'requesting' }));
  const ongoing = () => authorized() && useCompanionDrafts.getState().drafts[key]?.resetState === 'requesting';
  try {
    const { data } = await api.post<{ data: { session_id: string; reset: boolean } }>(
      `/conversations/threads/${encodeURIComponent(scope.conversationId)}/companion/reset`, { session_id: scope.sessionId });
    if (!ongoing()) return false;
    if (data.session_id !== scope.sessionId || data.reset !== true) throw new Error('The side chat reset was not confirmed.');
    for (const [read] of reads) read.abort();
    updateCompanionDraft(key, current => ({ selection: current.selection,
      text: (current.textRevision ?? 0) === (before.textRevision ?? 0) ? '' : current.text,
      images: current.images?.filter(image => !images.has(image.id)), resetRevision: (current.resetRevision ?? 0) + 1 }));
    return true;
  } catch (error) {
    if (ongoing()) updateCompanionDraft(key, current => ({ ...current,
      resetState: error instanceof ApiError && error.status && error.status < 500 ? 'rejected' : 'unconfirmed' }));
    return false;
  }
}

export function clearChatCompanionDrafts() {
  for (const reads of pendingImages.values()) for (const read of reads.keys()) read.abort();
  pendingImages.clear();
  useCompanionDrafts.setState({ drafts: {} });
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
    }
  } catch { /* exact principal remains part of the scope key */ }
}
