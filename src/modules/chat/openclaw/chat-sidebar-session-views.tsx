/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-session-companion, chat-subagents-panel, chat-processes-panel and chat details review.
 */
import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowLeft, Bot, ChevronDown, ChevronLeft, ChevronRight, Columns2, Diff, FileText, GitBranch, List, MoreHorizontal, PanelLeft, RefreshCw, Search, Square, Terminal, WrapText } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ApiError, api } from '@/services/api';
import { nativeGatewaySessionHref } from '@/modules/gateway/tabs/native-gateway-navigation';
import { readSessionHistory } from '@/modules/gateway/tabs/personal-session-api';
import { useAuthStore } from '@/stores/auth.store';
import { useChatStore } from '@/stores/chat.store';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { readChatFile, type ChatFileEntry } from '@/services/openclaw-chat-files.service';
import { readChatModelChoices, type ChatModelChoice, type NativeChatConfiguration } from '@/services/openclaw-react-chat.service';
import { ComposerMicrophone, type DictationPhase, type DirectDictationHandle } from '@/components/voice/ComposerMicrophone';
import { placeComposerDictation } from '@/lib/openclaw-chat/composer-dictation';
import type { ChatSendScope } from './chat-send-contract';
import { readSessionProcesses, retainChatWorkspaceWatch } from './chat-workspace-observation';
import { requestChatProcessStop, useProcessStopSnapshot } from './chat-process-stop';
import { subagentDuration, subagentGroup, subagentGroupEntries, subagentLabel, subagentState,
  type ChatSubagent, type ChatSubagentObservation } from './chat-subagent-observation';
import { reviewFileStatus, reviewTree, type ReviewNode, type SessionDiffFile } from './chat-review-tree';
import { SessionDiffFileView } from './review-diff/session-diff-file-view';
import type { ReviewFileAction } from './chat-files-panel';
import { readReviewPreferences, storeReviewPreferences, type ReviewMode } from './review-diff/session-diff-preferences';
import { PanelTabStrip } from './panel-tab-strip';
import { ChatComposerView } from './chat-composer-view';
import { ChatComposerPlusMenu } from './chat-composer-plus-menu';
import { CompanionImagePreview, encodeCompanionImage, prepareCompanionImage, reserveCompanionImages,
  type CompanionImage, type CompanionImageLimits } from './chat-companion-images';
import { ChatSessionPicker, type CompanionPickerPatch } from './chat-composer-session-controls';
import { resolveChatModelSpeed } from './chat-model-speed';
import { FramedMessageGroup } from './chat-message-group-view';
import { coalesceChatActivity, groupChatHistory, type ThreadGroup } from './chat-thread-grouping';
import { useToolVisibility } from '@/hooks/use-tool-visibility';
import { shouldRenderPresentedTool } from '@/config/tool-rendering';
import type { ToolCallRecord } from '@/types/chat';
import { ChatToolOutputView, type ChatToolOutput } from './chat-tool-output-view';
import { companionDraftKey, companionResetPending, readCompanionDraft, retireCompanionLaunch, trackCompanionImages, updateCompanionDraft, useCompanionDrafts,
  type CompanionAttempt, type CompanionExchange } from './chat-companion-drafts';

type PanelProps = { scope: ChatSendScope; presented: boolean; accessEpoch?: string; readOnly?: boolean };
type Process = {
  process_id: string; instance_id: string; name: string; status: 'running' | 'completed' | 'failed' | 'killed';
  tail: string; truncated: boolean; can_stop: boolean; exit_code?: number | null;
  started_at?: number; ended_at?: number; exit_reason?: string;
};
type ProcessInventory = { session_id: string; processes: Process[]; truncated: boolean };
type SessionDiff = {
  branch?: string; baseRef?: string; additions: number; deletions: number; truncated?: boolean; computing?: boolean;
  unavailableReason?: 'unknown_session' | 'not_git' | 'unknown_commit' | 'workspace_stopped';
  files: SessionDiffFile[];
  commits?: { sha: string; subject: string }[];
};
type ReviewSelection = { scope: 'all' | 'uncommitted'; commit?: undefined } | { scope: 'commit'; commit: string };
type Observed<T> = Readonly<{
  key: string; source?: string; data?: T; failure?: 'denied' | 'unavailable'; resetRevision?: number; refreshing?: true;
  revision?: number;
}>;
const panelRoute = (id: string, name: string) => `/conversations/threads/${encodeURIComponent(id)}/${name}`;

function usePersonalPanelRead<T extends { session_id: string }>(props: PanelProps,
  resource: 'companion' | 'processes' | 'subagents' | 'native-files' | 'terminal-capability', revisionSelection?: ReviewSelection,
  resetRevision?: number) {
  const { scope, presented } = props;
  const { principal, conversationId, sessionId } = scope;
  const connected = useWebSocketStore(state => state.status === 'connected');
  const client = useWebSocketStore(state => resource === 'processes' ? state.client : undefined);
  const poll = resource === 'subagents' ? 5000 : resource === 'processes' ? 60000 : undefined;
  const connectionRequired = Boolean(poll) || resource === 'native-files';
  const connectionGeneration = useWebSocketStore(state => connectionRequired ? state.connectionGeneration : undefined);
  const { revision: stopRevision } = useProcessStopSnapshot(scope, resource === 'processes');
  const [revision, setRevision] = useState(0);
  const reviewScope = revisionSelection?.scope ?? 'uncommitted';
  const reviewCommit = revisionSelection?.commit;
  const [value, setValue] = useState<Observed<T>>();
  const source = JSON.stringify([principal, conversationId, sessionId, props.accessEpoch, resource, reviewScope, reviewCommit,
    resource === 'native-files' ? connectionGeneration : undefined]);
  const key = JSON.stringify([source, connectionGeneration, resource === 'native-files' || resource === 'terminal-capability' ? revision : null]);
  useEffect(() => {
    if (!client || !connected || !presented) return;
    return retainChatWorkspaceWatch(client, { principal, conversationId, sessionId }, 'processes', () => setRevision(value => value + 1));
  }, [client, connected, conversationId, presented, principal, sessionId]);
  useEffect(() => {
    if (!presented || connectionRequired && !connected) return;
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const query = resource === 'native-files' ? { view: 'changes', scope: reviewScope, commit: reviewCommit, session_id: sessionId }
      : { session_id: sessionId };
    async function read() {
      let denied = false;
      let interval = poll;
      try {
        const data = resource === 'processes'
          ? await readSessionProcesses<T>({ principal, conversationId, sessionId }, request.signal)
          : (await api.get<{ data: T }>(panelRoute(conversationId, resource), query, { signal: request.signal })).data;
        if (request.signal.aborted) return;
        denied = data.session_id !== sessionId;
        const calculating = !denied && resource === 'native-files' && (data as { result?: SessionDiff }).result?.computing;
        if (calculating) interval = 1500;
        setValue(previous => {
          if (denied) return { key, failure: 'denied', resetRevision, revision };
          const priorDiff = (previous?.data as { result?: SessionDiff } | undefined)?.result;
          if (calculating && previous?.source === source && priorDiff && !priorDiff.computing && !priorDiff.unavailableReason) {
            return { ...previous, key, revision, refreshing: true };
          }
          return { key, source, data, resetRevision, revision };
        });
      } catch (error) {
        if (request.signal.aborted) return;
        denied = error instanceof ApiError && [401, 403, 404, 409].includes(error.status ?? 0);
        setValue({ key, failure: denied ? 'denied' : 'unavailable', resetRevision, revision });
      } finally {
        if (interval && !denied && !request.signal.aborted) timer = setTimeout(() => void read(), interval);
      }
    }
    queueMicrotask(() => { if (!request.signal.aborted) void read(); });
    return () => { request.abort(); clearTimeout(timer); };
  }, [connected, connectionRequired, conversationId, key, poll, presented, principal, resetRevision, resource, revision, reviewCommit, reviewScope, sessionId, source, stopRevision]);
  const priorDiff = (value?.data as { result?: SessionDiff } | undefined)?.result;
  const retained = resource === 'native-files' && value?.source === source && priorDiff && !priorDiff.unavailableReason
    ? { ...value, refreshing: true as const } : undefined;
  const observed: false | Observed<T> | undefined = presented &&
    (connectionRequired && !connected ? { key, failure: 'unavailable' } : value?.key === key ? value : retained);
  const reading = connected && presented && (!observed || observed.revision !== revision);
  return { observed: observed || undefined, reading, connected, connectionGeneration, revision, refresh: () => setRevision(value => value + 1) };
}

export function ChatTerminalView(props: PanelProps) {
  const connected = useWebSocketStore(state => state.status === 'connected');
  const [selected, setSelected] = useState<string>();
  if (!props.presented) return null;
  if (!connected) return <section className="chat-side-data-panel" aria-label="Terminal">
    <p role="status">Esperando conexión para consultar los terminales de esta conversación.</p>
  </section>;
  return <ChatTerminalInventory {...props} selected={selected} onSelect={setSelected} />;
}

function ChatTerminalInventory({ selected, onSelect, ...props }: PanelProps & {
  selected?: string; onSelect: (id: string | undefined) => void;
}) {
  const { observed, refresh } = usePersonalPanelRead<{
    session_id: string; terminals: { id: string; attached: boolean }[];
  }>(props, 'terminal-capability');
  const domId = useId();
  const terminals = observed?.data?.terminals ?? [];
  const active = terminals.find(row => row.id === selected) ?? terminals[0];
  const activeId = active?.id;
  const inventoryConfirmed = Boolean(observed?.data);
  useEffect(() => {
    if (inventoryConfirmed && selected !== activeId) onSelect(activeId);
  }, [activeId, inventoryConfirmed, onSelect, selected]);
  const tabs = terminals.map((row, index) => ({
    id: row.id, domId: `${domId}-tty-${index}`, contentId: `${domId}-tty-view`,
    label: `Terminal ${index + 1}`, statusLabel: row.attached ? 'Con visor' : 'Sin visor',
    icon: <Terminal size={13} aria-hidden="true" />, closable: false, closeLabel: 'Cerrar terminal',
  }));
  const selectedTab = tabs.find(row => row.id === active?.id);
  return <DataPanel title="Terminal" observed={observed} refresh={refresh}
    deniedMessage="Terminal requiere acceso de administración en Gateway y acceso a esta conversación.">
    {!selectedTab && <p role="status">Gateway no ofrece terminales para esta conversación.</p>}
    {selectedTab && <>
      <PanelTabStrip tabs={tabs} activeId={selectedTab.id} label="Terminales de la conversación"
        onSelect={onSelect} onClose={() => false} />
      <div id={selectedTab.contentId} role="tabpanel" aria-labelledby={selectedTab.domId}>
        <p role="status">Terminal activo en Gateway. Conexión interactiva pendiente.</p>
      </div>
    </>}
  </DataPanel>;
}

// e31bbf0 · ChatSessionRail renders the same groups as the main transcript,
// with footer identity and without an avatar gutter or main-session actions.
function companionGroup(role: ThreadGroup['role'], text: string, timestamp: number | undefined, id: string, senderLabel?: string): ThreadGroup {
  const key = `side-chat:${role}:${id}`;
  return { key, role, senderLabel, timestamp,
    messages: [{ key, text, timestamp, sourceMessageId: undefined, error: undefined }] };
}

export function ChatCompanionView(props: PanelProps & { narrow: boolean; assistantName?: string; launchId?: string }) {
  const { scope, presented, narrow, readOnly } = props;
  const { sessionId, sessionKey } = scope;
  const actorId = useAuthStore(state => state.user?.id);
  const generation = useAuthStore(state => state.sessionGeneration);
  const agent = scope.sessionKey.split(':')[1];
  const rosterName = useChatStore(state => state.agents.find(candidate => candidate.name === agent)?.display_name);
  const assistantName = props.assistantName || rosterName || agent;
  const connected = useWebSocketStore(state => state.status === 'connected');
  const key = companionDraftKey(scope);
  const hydrated = useMemo(() => readCompanionDraft(key), [key]);
  const draft = useCompanionDrafts(state => state.drafts[key]) ?? hydrated;
  const { observed, reading, revision, refresh } = usePersonalPanelRead<{
    session_id: string; exchanges: CompanionExchange[]; default_model?: string;
    attachment_limits?: CompanionImageLimits;
  }>(props, 'companion', undefined, draft.resetRevision);
  const denied = observed?.failure === 'denied';
  const authorityEpoch = useRef(0);
  useLayoutEffect(() => {
    if (denied || readOnly) authorityEpoch.current++;
  }, [denied, readOnly]);
  const [catalogRefresh, refreshCatalog] = useState(0);
  const catalogKey = JSON.stringify([key, props.accessEpoch, catalogRefresh]);
  const [catalog, setCatalog] = useState<{ key: string; models?: ChatModelChoice[] }>();
  const [imageNotice, setImageNotice] = useState<string>();
  const [preparingImages, setPreparingImages] = useState(false);
  const imagePreparation = useRef({ pending: new Map<AbortController, number>(), tail: Promise.resolve() });
  const catalogHere = catalog?.key === catalogKey ? catalog : undefined;
  const thread = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const resetCheckButton = useRef<HTMLButtonElement>(null);
  const [resetCheckRevision, setResetCheckRevision] = useState<number>();
  const resolvedResetCheck = useRef<number | undefined>(undefined);
  const microphone = useRef<DirectDictationHandle>(null);
  const voicePresentation = useRef<symbol | undefined>(undefined);
  const dictationTarget = useRef<{ presentation: symbol; value: string; start: number; end: number }>(undefined);
  const [dictationPhase, setDictationPhase] = useState<DictationPhase>('idle');
  const dictating = dictationPhase !== 'idle';
  useLayoutEffect(() => {
    voicePresentation.current = presented && !readOnly && connected ? Symbol('companion-dictation') : undefined;
    return () => { voicePresentation.current = undefined; dictationTarget.current = undefined; };
  }, [connected, key, presented, readOnly]);
  const refreshingReset = observed?.resetRevision !== draft.resetRevision;
  const exchanges = refreshingReset ? undefined : observed?.data?.exchanges;
  const { receipt, attempt, delivery, resetState } = draft;
  const checkingReset = resetCheckRevision === revision && reading;
  const checkedReset = resetCheckRevision !== undefined && observed?.revision === resetCheckRevision && Array.isArray(exchanges);
  useEffect(() => {
    if (!checkedReset || resolvedResetCheck.current === resetCheckRevision || !connected) return;
    const actor = useAuthStore.getState();
    if (readOnly || resetState !== 'unconfirmed' ||
        actor.logoutState !== 'idle' || `${actor.user?.id}:${actor.sessionGeneration}` !== scope.principal ||
        useChatWorkspaceStore.getState().byConversation[scope.conversationId]?.revoked) return;
    resolvedResetCheck.current = resetCheckRevision;
    if (document.activeElement === resetCheckButton.current) editor.current?.focus({ preventScroll: true });
    updateCompanionDraft(key, state => state.resetState === 'unconfirmed' ? { ...state, resetState: undefined, receipt: undefined } : state);
  }, [checkedReset, connected, key, readOnly, resetCheckRevision, resetState, scope.conversationId, scope.principal]);
  const images = draft.images ?? [];
  const imageLimits = observed?.data?.attachment_limits;
  const imageLimit = imageLimits?.max_image_bytes;
  const imageBatchLimit = imageLimits?.max_batch_bytes;
  useLayoutEffect(() => {
    const queue = imagePreparation.current;
    return () => {
      for (const request of queue.pending.keys()) request.abort();
      queue.pending.clear();
    };
  }, [connected, imageBatchLimit, imageLimit, key, presented, readOnly]);
  const canReadCatalog = Boolean(exchanges && !observed?.failure && !readOnly);
  useEffect(() => {
    if (!presented || !connected || !canReadCatalog) return;
    const request = new AbortController();
    void readChatModelChoices({ key: sessionKey, sessionId, agentId: agent }, request.signal)
      .then(choices => {
        // The native companion handles its own execution on OpenClaw.
        // Runtime alternatives and model-account pins belong to the main chat.
        const models = choices.map(({ runtimeChoices: _variants, ...choice }) => choice);
        if (!request.signal.aborted) setCatalog({ key: catalogKey, models });
      }).catch(() => {
        if (!request.signal.aborted) setCatalog({ key: catalogKey });
      });
    return () => request.abort();
  }, [agent, canReadCatalog, catalogKey, connected, presented, sessionId, sessionKey]);
  const visible = receipt && !(exchanges ?? []).some(row => row.ts === receipt.ts && row.question === receipt.question)
    ? [...(exchanges ?? []), receipt] : exchanges ?? [];
  const scrollKey = exchanges && JSON.stringify([key, draft.resetRevision,
    visible.map(row => [row.ts, row.question]), attempt && [attempt.startedAt, delivery]]);
  // e31bbf0 · chat-session-rail.tsx follows changes to the turns, not changes
  // in panel visibility. Keep the position across a fresh read of the same turns.
  const scrollPosition = useRef<{ key: string; top: number }>(undefined);
  useLayoutEffect(() => {
    if (!presented || !thread.current || !scrollKey) return;
    const previous = scrollPosition.current;
    thread.current.scrollTop = previous?.key === scrollKey ? previous.top : thread.current.scrollHeight;
    scrollPosition.current = { key: scrollKey, top: thread.current.scrollTop };
  }, [presented, scrollKey]);

  // sessions.companion.state reports text and time, with no request identity.
  // A matching exchange cannot confirm this particular submission.
  const matchingUnconfirmed = delivery === 'unknown' && attempt && exchanges?.some(row =>
    row.question === attempt.question && !attempt.known.includes(row.ts));

  function authorized() {
    const { user, sessionGeneration } = useAuthStore.getState();
    return user && `${user.id}:${sessionGeneration}` === scope.principal &&
      !useChatWorkspaceStore.getState().byConversation[scope.conversationId]?.revoked;
  }

  function attachImages(files: File[], origin: CompanionImage['origin']) {
    if (!presented || readOnly || !connected || !imageLimits || !authorized() || dictating || !files.length) return;
    const queue = imagePreparation.current;
    const existing = (useCompanionDrafts.getState().drafts[key] ?? hydrated).images ?? [];
    const usedBytes = existing.reduce((sum, image) => sum + image.file.size, 0) +
      Array.from(queue.pending.values()).reduce((sum, bytes) => sum + bytes, 0);
    const reserved = reserveCompanionImages(files, usedBytes, imageLimits);
    const incomplete = 'Alguna imagen tiene un formato incompatible o supera el límite de este chat.';
    setImageNotice(reserved.length < files.length ? incomplete : undefined);
    if (!reserved.length) return;

    const request = new AbortController();
    const ids = reserved.map(() => crypto.randomUUID());
    const release = trackCompanionImages(key, request, ids);
    queue.pending.set(request, reserved.reduce((sum, entry) => sum + entry.bytes, 0));
    setPreparingImages(true);
    queue.tail = queue.tail.then(async () => {
      if (request.signal.aborted) return;
      const prepared = await Promise.allSettled(reserved.map(entry => prepareCompanionImage(entry, request.signal)));
      if (request.signal.aborted || !authorized()) return;
      const ready = prepared.flatMap((result, index) => result.status === 'fulfilled' ? [{ id: ids[index]!, file: result.value, origin }] : []);
      const staged = (useCompanionDrafts.getState().drafts[key] ?? hydrated).images ?? [];
      const stagedBytes = staged.reduce((sum, image) => sum + image.file.size, 0);
      // Another pane for the same scope may have attached images in the meantime.
      const accepted = reserveCompanionImages(ready.map(image => image.file), stagedBytes, imageLimits);
      updateCompanionDraft(key, state => ({ ...state, images: [...staged, ...accepted.map(entry => ready[entry.index]!)] }));
      if (accepted.length < files.length) setImageNotice(incomplete);
    }).catch(() => {
      if (!request.signal.aborted && authorized()) setImageNotice(incomplete);
    }).finally(() => {
      release();
      queue.pending.delete(request);
      setPreparingImages(queue.pending.size > 0);
    });
  }

  async function ask(launchId?: string) {
    const current = useCompanionDrafts.getState().drafts[key] ?? hydrated;
    const launch = launchId && current.launch?.id === launchId ? current.launch : undefined;
    if (launchId && (!launch || launch.question !== current.text)) return;
    const sentImages = launch?.images ?? current.images ?? [];
    const selection = launch ? launch.selection : current.selection;
    const question = launch ? launch.question : current.text.trim() || (sentImages.length ? '¿Qué muestra esta imagen?' : '');
    if (!presented || readOnly || !connected || !exchanges || !question || current.attempt || companionResetPending(current.resetState) ||
        imagePreparation.current.pending.size || sentImages.length && !imageLimits) return;
    if (!authorized()) return;
    const sent: CompanionAttempt = { question, known: exchanges.filter(row => row.question === question).map(row => row.ts),
      startedAt: Date.now(), imageIds: sentImages.map(image => image.id) };
    setImageNotice(undefined);
    updateCompanionDraft(key, state => ({ ...state, launch: undefined, attempt: sent, delivery: 'sending' }));
    const requestAuthority = authorityEpoch.current;
    let submitted = false;
    const settleIfAuthorityChanged = () => {
      if (!authorized()) return true;
      if (authorityEpoch.current === requestAuthority) return false;
      updateCompanionDraft(key, state => state.attempt === sent ? { ...state, attempt: submitted ? sent : undefined,
        delivery: submitted ? 'unknown' : 'rejected' } : state);
      return true;
    };
    try {
      const attachments = await Promise.all(sentImages.map(encodeCompanionImage));
      if (settleIfAuthorityChanged()) return;
      submitted = true;
      const { data } = await api.post<{ data: { session_id: string; answer: string; ts: number } }>(
        panelRoute(scope.conversationId, 'companion'),
        { session_id: scope.sessionId, question, ...selection, model: selection?.model ?? null,
          ...(attachments.length && { attachments }) }, { timeout: 67_000 });
      if (settleIfAuthorityChanged()) return;
      if (data.session_id !== scope.sessionId) throw new Error('The side chat incarnation changed.');
      updateCompanionDraft(key, state => state.attempt === sent ? { text: state.text.trim() === question ? '' : state.text,
        selection: state.selection, images: state.images?.filter(image => !sent.imageIds?.includes(image.id)),
        receipt: { question, answer: data.answer, ts: data.ts } } : state);
      refresh();
    } catch (error) {
      if (settleIfAuthorityChanged()) return;
      const rejected = !submitted || error instanceof ApiError && error.status && error.status < 500;
      if (!submitted) setImageNotice('No se pudo leer una de las imágenes. El borrador se conserva.');
      else if (sentImages.length && error instanceof ApiError && [
        'NATIVE_COMPANION_IMAGE_UNSUPPORTED', 'NATIVE_COMPANION_UPLOADS_DISABLED', 'NATIVE_COMPANION_MEDIA_LIMIT', 'NATIVE_COMPANION_MEDIA_UNAVAILABLE',
      ].includes(error.code)) setImageNotice(error.message);
      updateCompanionDraft(key, state => state.attempt === sent ? { ...state, attempt: rejected ? undefined : sent,
        delivery: rejected ? 'rejected' : 'unknown' } : state);
      refresh();
    }
  }

  // e31bbf0 · composer-direct-dictation.ts. The same admission issues
  // a final transcript over Core. Only this retained draft can receive it.
  function captureSelection() {
    const target = editor.current;
    const presentation = voicePresentation.current;
    if (!target || !presentation) return;
    dictationTarget.current = { presentation, value: target.value, start: target.selectionStart, end: target.selectionEnd };
    target.focus({ preventScroll: true });
  }

  function insertDictation(text: string) {
    const target = editor.current;
    const captured = dictationTarget.current;
    if (!target || !captured || captured.presentation !== voicePresentation.current || !authorized()) return;
    const value = (useCompanionDrafts.getState().drafts[key] ?? hydrated).text;
    const insertion = placeComposerDictation(text, captured, { value, start: target.selectionStart, end: target.selectionEnd }, true);
    const next = insertion.value.slice(0, 400);
    updateCompanionDraft(key, state => ({ ...state, text: next }));
    requestAnimationFrame(() => {
      if (!target.isConnected || !authorized() || voicePresentation.current !== captured.presentation || target.value !== next) return;
      const caret = Math.min(next.length, insertion.caret);
      target.focus({ preventScroll: true });
      target.setSelectionRange(caret, caret);
    });
  }

  const selectedModel = draft.selection?.model;
  const utilityModel = observed?.data?.default_model;
  const modelRef = selectedModel ?? utilityModel;
  const divider = modelRef?.indexOf('/') ?? -1;
  const provider = divider > 0 ? modelRef?.slice(0, divider) : undefined;
  const model = divider > 0 ? modelRef?.slice(divider + 1) : modelRef;
  const choice = catalogHere?.models?.find(row => row.provider === provider && (row.id === model || row.id === modelRef));
  const config: NativeChatConfiguration = { modelProvider: provider, model,
    thinkingLevel: draft.selection?.thinking_level, thinkingLevels: choice?.thinkingLevels, thinkingDefault: choice?.thinkingDefault,
    fastMode: draft.selection?.fast_mode };
  const supportsEffort = Boolean(choice?.thinkingLevels?.length || catalogHere?.models && resolveChatModelSpeed(config, catalogHere.models).visible);
  const select = (patch: CompanionPickerPatch) => {
    if (!presented || !connected || readOnly) return;
    updateCompanionDraft(key, state => {
      if (state.attempt) return state;
      const selection = { ...state.selection };
      if ('model' in patch) {
        if (patch.model === selection.model) return state;
        return { ...state, selection: { model: patch.model } };
      }
      if ('thinkingLevel' in patch) selection.thinking_level = patch.thinkingLevel ?? undefined;
      if ('fastMode' in patch) selection.fast_mode = patch.fastMode ?? undefined;
      return { ...state, selection };
    });
  };
  const companionControls = { config, choices: catalogHere?.models, utilityModel, usesUtility: selectedModel == null,
    unavailable: Boolean(catalogHere && !catalogHere.models), refreshing: !catalogHere,
    refresh: () => refreshCatalog(value => value + 1), select };
  const resetting = companionResetPending(resetState);
  const controlsLocked = !presented || !connected || Boolean(attempt) || resetting || dictating;
  const transcriptVisible = Boolean(exchanges && !observed?.failure);
  const askFromCommand = useEffectEvent((id: string) => { void ask(id); });
  const focusedLaunch = useRef<string | undefined>(undefined);
  const launchPresentation = useRef<symbol | undefined>(undefined);
  const { launchId } = props;
  const launch = draft.launch?.id === launchId ? draft.launch : undefined;
  const readFailed = Boolean(observed?.failure);
  useEffect(() => {
    if (!presented || !launchId) return;
    const presentation = Symbol();
    launchPresentation.current = presentation;
    return () => queueMicrotask(() => {
      if (launchPresentation.current === presentation) retireCompanionLaunch(key, launchId);
    });
  }, [key, launchId, presented]);
  useEffect(() => {
    if (!launch || !presented) return;
    if (focusedLaunch.current !== launch.id && editor.current && !editor.current.disabled) {
      focusedLaunch.current = launch.id;
      const target = editor.current;
      const previous = document.activeElement;
      requestAnimationFrame(() => {
        if (target.isConnected && !target.closest('[inert], [hidden]') && document.activeElement === previous) {
          target.focus({ preventScroll: true });
        }
      });
    }
    if (!launch.question || launch.question !== draft.text || readOnly || !connected || readFailed || resetting || dictating) {
      retireCompanionLaunch(key, launch.id);
      return;
    }
    if (transcriptVisible && !preparingImages && (!launch.images.length || imageLimits)) {
      const frame = requestAnimationFrame(() => askFromCommand(launch.id));
      return () => cancelAnimationFrame(frame);
    }
  }, [connected, dictating, draft.text, imageLimits, key, launch, preparingImages, presented, readFailed, readOnly, resetting, transcriptVisible]);
  return <section className="chat-session-rail" aria-label="Chat lateral" onDragOver={event => {
    if (event.dataTransfer.types.includes('Files')) {
      event.preventDefault();
      event.stopPropagation();
    }
  }} onDrop={event => {
    const files = Array.from(event.dataTransfer.files);
    if (files.length) {
      event.preventDefault();
      event.stopPropagation();
      attachImages(files, 'file');
    }
  }}>
    <h3 className="sr-only">Chat lateral</h3>
    <div ref={thread} className="chat-session-rail__thread chat-thread chat-thread--direct" aria-live="polite"
      role="region" aria-label="Historial del chat lateral" tabIndex={0}
      onScroll={event => {
        if (presented && scrollKey) scrollPosition.current = { key: scrollKey, top: event.currentTarget.scrollTop };
      }}
      data-empty={(!visible.length && !attempt) || undefined}>
      {(!observed || refreshingReset) && <div className="chat-session-rail__loading" role="status">Cargando chat lateral…</div>}
      {!refreshingReset && observed?.failure && <div className="chat-session-rail__loading" role="alert">
        {observed.failure === 'denied' ? 'La sesión ya no permite consultar estas preguntas.' : 'No se pudo consultar el chat lateral.'}
        {observed.failure === 'unavailable' && resetState !== 'unconfirmed' &&
          <button type="button" className="btn" onClick={refresh}>Volver a consultar</button>}
      </div>}
      {transcriptVisible && !visible.length && !attempt && <PanelEmpty icon={<Bot aria-hidden="true" />} title="Chat lateral"
        description="Haz una pregunta sobre esta conversación. La respuesta se queda aquí." />}
      {transcriptVisible && visible.map((exchange, index) => <article className="chat-session-rail__exchange" key={`${exchange.ts}:${index}`}>
        <FramedMessageGroup group={companionGroup('user', exchange.question, exchange.ts, `${exchange.ts}:${index}`)} companion />
        <FramedMessageGroup group={companionGroup('assistant', exchange.answer, exchange.ts, `${exchange.ts}:${index}`, assistantName)}
          companion readAloudContext={key} />
      </article>)}
      {transcriptVisible && attempt && <article className="chat-session-rail__exchange">
        <FramedMessageGroup group={companionGroup('user', attempt.question, attempt.startedAt, 'pending')} companion />
        {delivery === 'sending' && <p className="chat-session-rail__loading" role="status">Esperando respuesta…</p>}
        {delivery === 'unknown' && <div className="chat-session-rail__loading" role="status">
          <p>La respuesta quedó sin confirmar.</p>
          {matchingUnconfirmed && <p>El historial contiene una pregunta con el mismo texto.</p>}
          <button type="button" className="btn" onClick={refresh}>Volver a consultar</button>
          <button type="button" className="btn btn--ghost" onClick={() => updateCompanionDraft(key, state =>
            state.delivery === 'unknown' && state.attempt?.startedAt === attempt.startedAt
              ? { text: state.text.trim() === attempt.question ? '' : state.text, selection: state.selection,
                images: state.images?.filter(image => !attempt.imageIds?.includes(image.id)) } : state)}>Preparar otra pregunta</button>
        </div>}
      </article>}
      {delivery === 'rejected' && !imageNotice &&
        <p className="chat-session-rail__loading" role="alert">La sesión rechazó la pregunta. Comprueba el acceso y el modelo.</p>}
      {resetState === 'unconfirmed' && <div className="chat-session-rail__loading">
        <span role="status">No se confirmó el vaciado. Consulta el historial antes de enviar o volver a vaciarlo.</span>{' '}
        <button ref={resetCheckButton} type="button" className="btn" aria-busy={checkingReset}
          aria-disabled={checkingReset || !connected} onClick={() => {
            if (checkingReset || !connected) return;
            setResetCheckRevision(revision + 1);
            refresh();
          }}>{checkingReset ? 'Consultando el chat lateral…' : 'Volver a consultar el chat lateral'}</button>
      </div>}
      {!resetState && checkedReset && <p className="chat-session-rail__loading" role="status">
        {exchanges?.length ? 'El historial consultado contiene mensajes.' : 'El historial consultado está vacío.'} El borrador se conserva.
      </p>}
    </div>
    {!readOnly && !denied && <div className="chat-session-rail__composer">
      <ChatComposerView companion mobile={narrow} scopeKey={key} placeholder="Haz una pregunta" editorRef={editor}
        draft={draft.text} setDraft={text => updateCompanionDraft(key, state => ({ ...state, text: text.slice(0, 400) }))}
        send={() => {
          if (dictationPhase === 'recording') microphone.current?.finishAndSend();
          else if (!dictating) void ask();
        }}
        dictating={dictating} canCompose={presented && connected}
        canSend={transcriptVisible && !attempt && !resetting && (!dictating || dictationPhase === 'recording') && (!images.length || Boolean(imageLimits))}
        sending={delivery === 'sending'} disconnected={!connected} hasAttachments={images.length > 0} preparingAttachments={preparingImages}
        onPaste={event => {
          const files = Array.from(event.clipboardData.files);
          if (!files.length) return;
          event.preventDefault();
          event.stopPropagation();
          attachImages(files, 'paste');
        }}
        add={transcriptVisible && imageLimits && <ChatComposerPlusMenu scope={scope} imagesOnly available={presented && connected && !dictating}
          uploading={false} onFiles={files => attachImages(files, 'file')} />}
        attachmentPreview={presented && <>
          {preparingImages && <p className="chat-session-rail__loading" role="status">Preparando imágenes…</p>}
          {imageNotice && <p className="chat-session-rail__loading" role="alert">{imageNotice}</p>}
          {images.length > 0 && <div className="chat-composer__attachments" aria-label="Imágenes de la pregunta lateral">
            {images.map(image => <CompanionImagePreview key={image.id} image={image} locked={Boolean(attempt?.imageIds?.includes(image.id))}
              remove={() => updateCompanionDraft(key, state => ({ ...state, images: state.images?.filter(item => item.id !== image.id) }))} />)}
          </div>}
        </>}
        model={transcriptVisible && <ChatSessionPicker kind="model" scope={scope} companion={companionControls} readOnly={controlsLocked} />}
        reasoning={transcriptVisible && supportsEffort &&
          <ChatSessionPicker kind="thinking" scope={scope} companion={companionControls} readOnly={controlsLocked} />}
        microphone={presented && actorId && <ComposerMicrophone actorId={actorId} generation={generation}
          conversationId={scope.conversationId} nativeSessionId={sessionId} canDictate={connected && transcriptVisible}
          ownsPresentation={() => Boolean(voicePresentation.current && authorized())}
          onStart={captureSelection} onFinal={insertDictation}
          directDictation={{ ref: microphone, onPhase: setDictationPhase, onSend: () => void ask() }} />} />
    </div>}
  </section>;
}

function DataPanel({ title, observed, refresh, deniedMessage, children }: {
  title: string; observed?: Observed<unknown>; refresh: () => void; deniedMessage?: string; children: ReactNode;
}) {
  return <section className="chat-side-data-panel" aria-label={title}>
    <div className="chat-side-data-panel__heading"><h3>{title}</h3>
      <button type="button" className="btn btn--ghost" onClick={refresh}>Actualizar</button>
    </div>
    {!observed && <p role="status">Cargando…</p>}
    {observed?.failure === 'denied' && <p role="alert">{deniedMessage ?? 'La sesión ya no permite consultar estos datos.'}</p>}
    {observed?.failure === 'unavailable' && <p role="alert">No se pudieron consultar los datos de la sesión.</p>}
    {observed?.data != null && children}
  </section>;
}

function PanelEmpty({ icon, title, description }: { icon: ReactNode; title: string; description: string }) {
  return <div className="chat-native-panel-empty" role="status">
    {icon}<strong>{title}</strong><p>{description}</p>
  </div>;
}

function useSubagentStop({ presented, readOnly, scope }: PanelProps, refresh: () => void) {
  type Outcome = 'requesting' | 'requested' | 'unconfirmed' | 'denied';
  const [pending, setPending] = useState<ReadonlyMap<string, Outcome>>(() => new Map());
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => request.current?.abort(), []);
  async function stop(id: string, confirmation: string, body: Record<string, string>) {
    function authorized() {
      const { user, sessionGeneration } = useAuthStore.getState();
      return `${user?.id ?? ''}:${sessionGeneration}` === scope.principal &&
        !useChatWorkspaceStore.getState().byConversation[scope.conversationId]?.revoked;
    }
    if (!presented || readOnly || !authorized() || request.current || pending.has(id) || !window.confirm(confirmation) || !authorized()) return;
    const current = new AbortController();
    request.current = current;
    const mark = (outcome: Outcome) => setPending(previous => new Map(previous).set(id, outcome));
    mark('requesting');
    try {
      const { data } = await api.post<{ data: { requested: boolean } }>(panelRoute(scope.conversationId, 'subagents/stop'), {
        session_id: scope.sessionId, ...body,
      }, { signal: current.signal });
      if (!current.signal.aborted && authorized()) {
        mark(data.requested ? 'requested' : 'unconfirmed');
        refresh();
      }
    } catch (error) {
      if (!current.signal.aborted && authorized()) {
        mark(error instanceof ApiError && error.status === 403 ? 'denied' : 'unconfirmed');
        refresh();
      }
    } finally {
      if (request.current === current) request.current = undefined;
    }
  }
  return { pending, stop, inFlight: [...pending.values()].includes('requesting') };
}

type SubagentSelection = { key: string; id: string };
type SubagentReturn = { pane: string; target: SubagentSelection; top: number; showAllDone: boolean };
let subagentReturn: SubagentReturn | undefined;
function rememberSubagentReturn(value?: SubagentReturn) {
  subagentReturn = value;
}
const stopSubagentReturn = useAuthStore.subscribe((state, previous) => {
  if (state.sessionGeneration !== previous.sessionGeneration || state.user?.id !== previous.user?.id || state.logoutState !== 'idle') {
    subagentReturn = undefined;
  }
});
import.meta.hot?.dispose(stopSubagentReturn);

export function ChatSubagentsView(props: PanelProps & { narrow: boolean; instance?: string }) {
  const location = useLocation();
  const { principal, conversationId, sessionKey, sessionId } = props.scope;
  const pane = JSON.stringify([principal, conversationId, sessionKey, sessionId, props.instance, location.key]);
  return <SubagentsForSession key={pane} {...props} pane={pane} />;
}

function SubagentsForSession(props: PanelProps & { narrow: boolean; pane: string }) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const { observed, connected, reading, refresh } = usePersonalPanelRead<ChatSubagentObservation>(props, 'subagents');
  const { pending, stop, inFlight } = useSubagentStop(props, refresh);
  const rows = observed?.data?.sessions ?? [];
  const local = observed?.data?.native;
  const [doneOpen, setDoneOpen] = useState(true);
  const [restored] = useState(() => subagentReturn?.pane === props.pane ? subagentReturn : undefined);
  const [showAllDone, setShowAllDone] = useState(restored?.showAllDone ?? false);
  const [selection, setSelection] = useState<SubagentSelection | undefined>(restored?.target);
  const returnTarget = useRef<{ button: HTMLButtonElement; top: number } | undefined>(undefined);
  const firstMore = useRef<HTMLButtonElement>(null);
  const previewFallbackAction = useRef<HTMLButtonElement>(null);
  const selected = rows.find(row => row.key === selection?.key && row.session_id === selection?.id);
  const previewUnavailable = Boolean(props.presented && selection && !selected);
  const retryInventory = connected && observed?.failure === 'unavailable';
  useLayoutEffect(() => {
    if (previewUnavailable && document.activeElement === document.body) {
      previewFallbackAction.current?.focus({ preventScroll: true });
    }
  }, [previewUnavailable, retryInventory]);
  const running = rows.filter(row => ['running', 'waiting'].includes(subagentGroup(row)));
  const previous = rows.filter(row => !['running', 'waiting'].includes(subagentGroup(row)));
  const renderRow = (row: ChatSubagent, more = false) => {
    const duration = subagentDuration(row.runtime_ms, props.narrow);
    const status = subagentState(row.status, row.has_active_run === true);
    return <li key={row.session_id ?? row.key} className="chat-subagents__row">
    {row.session_id && <button className="chat-subagents__open" type="button" data-subagent-id={row.session_id} ref={more ? firstMore : undefined}
      onClick={event => {
        returnTarget.current = { button: event.currentTarget, top: list.current?.scrollTop ?? 0 };
        setSelection({ key: row.key, id: row.session_id! });
      }}>
        <span className="chat-subagents__avatar" aria-hidden="true"><Bot size={15} /></span>
        <span className="chat-subagents__identity">
          <span>{subagentLabel(row)}</span>
          {props.narrow && status && <small>{status}</small>}
        </span>
        {duration && <small className="chat-subagents__elapsed" title="Duración">{duration}</small>}
        {props.narrow && <ChevronRight size={12} aria-hidden="true" />}
    </button>}
    {row.has_active_run && row.stop_run_id && row.session_id && !props.readOnly && <button type="button" className="btn btn--ghost chat-processes__stop"
      aria-label="Detener subagente" disabled={inFlight || pending.has(row.stop_run_id)} onClick={() => {
        if (!row.stop_run_id || !row.session_id) return;
        void stop(row.stop_run_id, `¿Detener la ejecución de «${subagentLabel(row)}»?`,
          { child_key: row.key, child_session_id: row.session_id, run_id: row.stop_run_id });
      }}><Square size={10} aria-hidden="true" />Detener</button>}
    </li>;
  };
  const back = () => {
    if (subagentReturn?.pane === props.pane) rememberSubagentReturn();
    setSelection(undefined);
    requestAnimationFrame(() => {
      const target = returnTarget.current;
      if (!list.current || !props.presented) return;
      list.current.scrollTop = target?.top ?? restored?.top ?? 0;
      const row = target?.button.isConnected ? target.button : selection &&
        list.current.querySelector<HTMLButtonElement>(`[data-subagent-id="${CSS.escape(selection.id)}"]`);
      (row ?? list.current).focus({ preventScroll: true });
      returnTarget.current = undefined;
    });
  };
  const renderDone = (label: string, done: ChatSubagent[]) => <section className="chat-subagents__group" aria-label={label}>
    <button className="chat-processes__finished" type="button" aria-expanded={doneOpen} aria-controls={`${id}-done`}
      onClick={() => setDoneOpen(value => !value)}>
      {label} <small>{done.length}</small>{doneOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
    </button>
    <ul id={`${id}-done`} hidden={!doneOpen}>
      {doneOpen && (props.narrow || showAllDone ? done : done.slice(0, 10)).map((row, index) => renderRow(row, showAllDone && index === 10))}
    </ul>
    {!props.narrow && doneOpen && !showAllDone && done.length > 10 &&
      <button className="chat-subagents__more" type="button" onClick={() => {
        setShowAllDone(true);
        requestAnimationFrame(() => firstMore.current?.focus({ preventScroll: true }));
      }}>Mostrar más</button>}
  </section>;
  return <section className="chat-subagents" aria-label="Subagentes">
    <div ref={list} className="chat-subagents__list" tabIndex={-1} hidden={Boolean(selection)} inert={Boolean(selection)}>
    {!observed && <div className="chat-processes__message" role="status">Cargando subagentes…</div>}
    {observed?.failure && <div className="chat-processes__message" role="alert">
      {observed.failure === 'denied' ? 'La sesión ya no permite consultar estos subagentes.' : 'No se pudieron consultar los subagentes de esta sesión.'}
      {observed.failure === 'unavailable' && <button className="btn" type="button" onClick={refresh}>Reintentar</button>}
    </div>}
    {observed?.data && <>
    {!rows.length && !local?.children.length && <PanelEmpty icon={<Bot aria-hidden="true" />} title="Subagentes"
      description="No hay subagentes en esta conversación." />}
    {rows.filter(row => row.has_active_run && row.stop_run_id && pending.has(row.stop_run_id)).map(row => {
      const outcome = pending.get(row.stop_run_id!);
      return <p key={row.stop_run_id} role="status">{subagentLabel(row)} · {outcome === 'requested' ? 'Gateway recibió la detención.'
        : outcome === 'denied' ? 'Tu sesión no puede detener este subagente.'
          : outcome === 'unconfirmed' ? 'No se pudo confirmar la detención.' : 'Solicitando detención…'}</p>;
    })}
    {props.narrow && rows.length > 0 && <section className="chat-subagents__group" aria-label="En ejecución">
      <h4>En ejecución <small>{running.length}</small></h4>
      {running.length ? <ul>{running.map(row => renderRow(row))}</ul> : <p>No hay subagentes en ejecución.</p>}
    </section>}
    {props.narrow ? previous.length > 0 && renderDone('Anteriores', previous) :
      subagentGroupEntries.map(([group, label]) => {
        const entries = rows.filter(row => subagentGroup(row) === group);
        if (!entries.length) return null;
        return <div key={group}>{group === 'done' ? renderDone(label, entries) :
          <section className="chat-subagents__group" aria-label={label}>
            <h4>{label} <small>{entries.length}</small></h4><ul>{entries.map(row => renderRow(row))}</ul>
          </section>}</div>;
      })}
    {!!local?.children.length && <section className="chat-subagents__group" aria-label="Subagentes de la ejecución">
      <h4>Subagentes de la ejecución</h4>
      <ul>{local.children.map(child => <li key={child.id}>{child.label} · {subagentState(child.status)}</li>)}</ul>
      {local.truncated && <p>Gateway ha limitado el número de resultados.</p>}
    </section>}
    {observed?.data?.next_offset != null && <Link to={nativeGatewaySessionHref({ session_key: props.scope.sessionKey, session_id: props.scope.sessionId })}>Ver en Sesiones</Link>}
    </>}
    </div>
    {selection && selected && props.presented && <SubagentPreview key={`${props.scope.principal}:${props.scope.sessionId}:${selection.id}`}
      target={selection} name={subagentLabel(selected)} back={back}
      conversationId={props.scope.conversationId} onOpenSession={event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        rememberSubagentReturn({ pane: props.pane, target: selection, top: returnTarget.current?.top ?? restored?.top ?? 0, showAllDone });
      }}
      duration={subagentState(selected.status, selected.has_active_run) === 'Terminado' ? subagentDuration(selected.runtime_ms, true) : undefined} />}
    {previewUnavailable && <div className="chat-processes__message">
      <p role="status">{!connected ? 'Esperando conexión para consultar el subagente…'
        : retryInventory ? 'No se pudieron consultar los subagentes de esta sesión.'
          : observed?.failure === 'denied' ? 'La sesión ya no permite consultar estos subagentes.'
            : observed?.data ? 'La sesión del subagente ya no está disponible.'
              : 'Consultando subagentes…'}</p>
      {retryInventory && <button ref={previewFallbackAction} className="btn" type="button" disabled={reading} onClick={refresh}>Reintentar</button>}
      <button ref={retryInventory ? undefined : previewFallbackAction} className="btn" type="button" onClick={back}>Volver a subagentes</button>
    </div>}
  </section>;
}

function SubagentPreview({ target, name, duration, back, conversationId, onOpenSession }: {
  target: SubagentSelection; name: string; duration?: string; back: () => void;
  conversationId: string; onOpenSession: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const { key, id } = target;
  const principal = useAuthStore(state => state.logoutState === 'idle' && state.user ? `${state.user.id}:${state.sessionGeneration}` : null);
  const connected = useWebSocketStore(state => state.status === 'connected');
  const client = useWebSocketStore(state => state.client);
  const [revision, setRevision] = useState(0);
  const [observation, setObservation] = useState<{ principal: string; revision: number;
    data?: Awaited<ReturnType<typeof readSessionHistory>>; denied?: boolean }>();
  const backButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => backButton.current?.focus({ preventScroll: true }), []);
  useEffect(() => useWebSocketStore.subscribe((connection, previous) => {
    if (connection.status === previous.status && connection.client === previous.client) return;
    setObservation(undefined);
    setRevision(value => value + 1);
  }), []);
  useEffect(() => {
    if (!principal || !connected) return;
    const request = new AbortController();
    const invalidate = () => { request.abort(); setObservation(undefined); setRevision(value => value + 1); };
    const stop = ['chat.access.revoked', 'chat.collaboration.changed', 'gateway.sessions.invalidate']
      .map(event => client?.on(event, invalidate));
    void Promise.resolve().then(() => {
      request.signal.throwIfAborted();
      return readSessionHistory({ key, sessionId: id, includeActivity: true }, request.signal);
    }).then(data => {
      if (!request.signal.aborted) setObservation({ principal, revision, data });
    }, error => {
      if (!request.signal.aborted) setObservation({ principal, revision,
        denied: error instanceof ApiError && (error.status === 403 || error.status === 404 || error.status === 409) });
    });
    return () => { request.abort(); stop.forEach(off => off?.()); };
  }, [client, connected, id, key, principal, revision]);
  const current = principal && connected && observation?.principal === principal && observation.revision === revision ? observation : undefined;
  return <section className="chat-subagents__detail-pane" aria-label="Vista previa del subagente">
    <header>
      <button ref={backButton} className="btn btn--ghost btn--icon" type="button" aria-label="Volver a subagentes" onClick={back}>
        <ChevronLeft size={16} aria-hidden />
      </button>
      <span className="chat-subagents__detail-agent" aria-hidden="true"><Bot size={15} /></span>
      <strong>{name}</strong>
      {current?.data && <Link to={nativeGatewaySessionHref({ session_key: key, session_id: id }, true)}
        state={{ fromChat: conversationId }} onClick={onOpenSession}>Abrir sesión</Link>}
    </header>
    {!current ? <p role="status">{connected ? 'Consultando la sesión…' : 'Esperando conexión con Core…'}</p> : current.data ?
      <SubagentTranscript key={revision} data={current.data} duration={duration} /> :
    <p role="status">{current.denied ? 'Esta sesión ya no está disponible para tu cuenta.' : 'No se pudo consultar esta sesión.'}
      {!current.denied && <button type="button" onClick={() => setRevision(value => value + 1)}>Reintentar</button>}
    </p>}
  </section>;
}

function SubagentTranscript({ data, duration }: {
  data: Awaited<ReturnType<typeof readSessionHistory>>;
  duration?: string;
}) {
  const { visibility, transcript } = useToolVisibility();
  const [output, setOutput] = useState<{ content: ChatToolOutput; trigger: HTMLElement }>();
  const backButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (output) backButton.current?.focus();
  }, [output]);
  const { tools, groups } = useMemo(() => {
    const tools = new Map<string, ToolCallRecord[]>();
    const visibleSources = new Set<string>();
    const messages = data.messages.map((row, index) => {
      const source = String(index);
      if (row.tools?.length) {
        tools.set(source, row.tools);
        if (row.tools.some(tool => tool.entity_refs?.length || shouldRenderPresentedTool(tool, visibility, transcript.tools))) {
          visibleSources.add(source);
        }
      }
      return { role: row.role, content: row.text, timestamp: row.timestamp, __openclaw: { id: source } };
    });
    return { tools, groups: coalesceChatActivity(groupChatHistory(messages, visibleSources)) };
  }, [data, visibility, transcript.tools]);
  const last = groups.at(-1);
  const back = () => {
    const trigger = output?.trigger;
    setOutput(undefined);
    requestAnimationFrame(() => {
      if (trigger?.isConnected && !trigger.closest('[inert], [hidden]')) trigger.focus({ preventScroll: true });
    });
  };
  return <>
    <div className="chat-subagents__transcript chat-thread chat-thread--direct" hidden={Boolean(output)} inert={Boolean(output)}>
      {data.hasMore && <p>Se muestran los mensajes recientes.</p>}
      {groups.length ? groups.map(group => <FramedMessageGroup key={group.key} group={group}
        duration={group === last && group.role === 'assistant' ? duration : undefined} companion
        toolsBySource={tools} showTools={transcript.tools} visibility={visibility}
        openToolOutput={(content, trigger) => setOutput({ content, trigger })} />) :
        <p>Esta sesión todavía no tiene mensajes.</p>}
    </div>
    {output && <div className="chat-subagents__transcript" onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); back(); }
    }}>
      <button ref={backButton} type="button" className="btn btn--ghost" onClick={back}>
        <ChevronLeft size={16} aria-hidden />Volver a la actividad del subagente
      </button>
      <ChatToolOutputView content={output.content} />
    </div>}
  </>;
}

export function useDetailsProcessInventory(props: PanelProps) {
  return usePersonalPanelRead<ProcessInventory>(props, 'processes');
}

type ProcessesProps = PanelProps & {
  request?: { sequence: number; instanceId: string | null };
  onBackToDetails?: () => void;
};

export function ChatProcessesView(props: ProcessesProps) {
  return <ProcessesForSession key={JSON.stringify([props.scope.principal, props.scope.sessionKey, props.scope.sessionId])} {...props} />;
}

function ProcessesForSession(props: ProcessesProps) {
  const { observed, refresh, connected, reading } = usePersonalPanelRead<ProcessInventory>(props, 'processes');
  const { pending } = useProcessStopSnapshot(props.scope);
  const inFlight = [...pending.values()].includes('requesting');
  const [selection, setSelection] = useState<{ instanceId: string; fromDetails: boolean }>();
  const selected = selection?.instanceId;
  const [handledRequest, setHandledRequest] = useState<number>();
  const [finishedOpen, setFinishedOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const list = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLButtonElement>(null);
  const listTop = useRef(0);
  const output = useRef<HTMLPreElement>(null);
  const retryButton = useRef<HTMLButtonElement | null>(null);
  const failure = useRef<HTMLDivElement>(null);
  const outputPositions = useRef(new Map<string, { left: number; top: number }>());
  const denied = observed?.failure === 'denied';
  if (props.presented && props.request && handledRequest !== props.request.sequence) {
    setHandledRequest(props.request.sequence);
    setSelection(!denied && props.request.instanceId ? { instanceId: props.request.instanceId, fromDetails: true } : undefined);
  } else if (denied && selection) setSelection(undefined);
  const fromDetails = selection?.fromDetails === true && Boolean(props.onBackToDetails);
  useLayoutEffect(() => {
    if (props.presented && fromDetails && observed?.data && document.activeElement === document.body) {
      back.current?.focus({ preventScroll: true });
    }
  }, [fromDetails, observed?.data, props.presented]);
  useLayoutEffect(() => {
    if (!denied) return;
    outputPositions.current.clear();
    returnFocus.current = null;
    listTop.current = 0;
  }, [denied]);
  const rows = observed?.data?.processes ?? [];
  const active = rows.find(row => row.instance_id === selected);
  const running = rows.filter(row => row.status === 'running');
  const finished = rows.filter(row => row.status !== 'running');
  const ticking = props.presented && running.length > 0;
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  const activeInstance = active?.instance_id;
  useLayoutEffect(() => {
    if (!props.presented || !activeInstance || !output.current) return;
    const position = outputPositions.current.get(activeInstance);
    if (position) output.current.scrollTo(position.left, position.top);
  }, [activeInstance, props.presented]);
  useLayoutEffect(() => {
    const source = retryButton.current;
    if (!source || reading) return;
    retryButton.current = null;
    if (!props.presented || source.isConnected || document.activeElement !== document.body) return;
    const destination = observed?.data ? (selected ? back.current : list.current) : failure.current;
    destination?.focus({ preventScroll: true });
  }, [observed, props.presented, reading, selected]);
  const labels: Record<Process['status'], string> = { running: 'En ejecución', completed: 'Terminado', failed: 'Falló', killed: 'Detenido' };
  const action = (row: Process) => row.can_stop && props.presented && !props.readOnly && row.status === 'running' &&
    <button type="button" className="btn btn--ghost chat-processes__stop" disabled={inFlight || pending.has(row.instance_id)}
      aria-label="Detener proceso" onClick={() => void requestChatProcessStop(props.scope, row)}>
      <Square size={10} aria-hidden="true" />Detener</button>;
  const rowLabel = (row: Process) => {
    const end = row.status === 'running' ? now : row.ended_at;
    const seconds = end === undefined || row.started_at === undefined ? undefined : Math.max(0, Math.floor((end - row.started_at) / 1000));
    const elapsed = seconds === undefined ? undefined : seconds < 60 ? `${seconds} s`
      : seconds < 3600 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s`
        : `${Math.floor(seconds / 3600)} h ${Math.floor(seconds % 3600 / 60)} min`;
    const pendingState = pending.get(row.instance_id);
    const state = row.status !== 'running' || !pendingState ? labels[row.status]
      : pendingState === 'requesting' || pendingState === 'requested' ? 'Deteniendo…'
        : pendingState === 'denied' ? 'Detención denegada' : 'Detención sin confirmar';
    return [state, elapsed, row.exit_code == null ? null : `Salida ${row.exit_code}`].filter(Boolean).join(' · ');
  };
  const renderRow = (row: Process) => <div key={row.instance_id} className="chat-processes__row" data-status={row.status} role="listitem">
    <span className="chat-processes__icon" aria-hidden="true"><Terminal size={16} />
      {row.status === 'running' && <span className="chat-processes__spinner" />}</span>
    <button type="button" className="chat-processes__open" aria-label={row.name} onClick={event => {
      listTop.current = list.current?.scrollTop ?? 0;
      returnFocus.current = event.currentTarget;
      setSelection({ instanceId: row.instance_id, fromDetails: false });
      requestAnimationFrame(() => back.current?.focus());
    }}><strong>{row.name}</strong><span>{rowLabel(row)}</span></button>
    {action(row)}<ChevronRight size={12} aria-hidden="true" />
  </div>;
  const outcome = activeInstance ? pending.get(activeInstance) : undefined;
  const acknowledged = outcome && <div className="chat-processes__ack"><p role="status">{active?.status === 'killed' ? 'La lectura confirma que el proceso está detenido.' :
      outcome === 'requested' ? 'Detención solicitada. Comprueba el estado del proceso.' :
      outcome === 'denied' ? 'Tu sesión no puede detener el proceso.' :
        outcome === 'unconfirmed' ? 'No se pudo confirmar la detención del proceso.' : 'Solicitando detención…'}</p>
    {active?.status === 'running' && (outcome === 'requested' || outcome === 'unconfirmed') &&
      <button type="button" className="btn" aria-disabled={reading} onClick={() => {
        if (!reading) refresh();
      }}>Comprobar estado</button>}
  </div>;
  return <section className="chat-processes" aria-label="Procesos">
    {!observed && <div className="chat-processes__message" role="status">Cargando procesos…</div>}
    {observed?.failure && <div ref={failure} tabIndex={-1} className="chat-processes__message" role="alert">
      {observed.failure === 'denied' ? 'La sesión ya no permite consultar estos procesos.'
        : !connected ? 'Esperando conexión con Core para consultar los procesos.'
          : reading ? 'Volviendo a consultar los procesos…' : 'No se pudieron consultar los procesos de esta sesión.'}
      {observed.failure === 'unavailable' && connected && <button className="btn" type="button" aria-disabled={reading}
        onClick={event => {
          if (reading || retryButton.current) return;
          retryButton.current = event.currentTarget;
          refresh();
        }}>Reintentar</button>}
    </div>}
    {observed?.data && <>
      <div className="chat-processes__list" hidden={Boolean(selected)} tabIndex={-1} ref={list}>
        {!rows.length ? <PanelEmpty icon={<Terminal aria-hidden="true" />} title="No hay procesos"
          description="No hay procesos en segundo plano en esta conversación." /> : <>
          <h3>En ejecución <small>{running.length}</small></h3>
          {running.length ? <div role="list">{running.map(renderRow)}</div> : <p>No hay procesos en ejecución.</p>}
          {finished.length > 0 && <button className="chat-processes__finished" type="button" aria-expanded={finishedOpen} onClick={() => setFinishedOpen(value => !value)}>
            Finalizados <small>{finished.length}</small>{finishedOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>}
          {finishedOpen && finished.length > 0 && <div role="list">{finished.map(renderRow)}</div>}
        </>}
        {observed.data.truncated && <p>Gateway ha limitado el número de procesos de la lista.</p>}
      </div>
      {selected && <div className="chat-processes__detail">
        <header><button ref={back} className="btn btn--ghost btn--icon" type="button"
          aria-label={fromDetails ? 'Volver a Detalles' : 'Volver a procesos'} onClick={() => {
          setSelection(undefined);
          if (fromDetails) { props.onBackToDetails?.(); return; }
          requestAnimationFrame(() => {
            if (list.current) list.current.scrollTop = listTop.current;
            (returnFocus.current?.getClientRects().length ? returnFocus.current : list.current)?.focus({ preventScroll: true });
          });
        }}><ArrowLeft size={16} aria-hidden="true" /></button><strong>{active?.name ?? 'Detalles del proceso'}</strong>{active && action(active)}</header>
        {acknowledged}
        {active ? <>
          <p>{rowLabel(active)}</p>
          {active.exit_reason && <p>{active.exit_reason}</p>}
          {active.tail ? <pre key={active.instance_id} ref={output} className="chat-processes__output" tabIndex={0} aria-label="Salida del proceso"
            onScroll={event => outputPositions.current.set(active.instance_id, { left: event.currentTarget.scrollLeft, top: event.currentTarget.scrollTop })}>{active.tail}</pre>
            : <div className="chat-processes__empty"><Terminal size={18} aria-hidden="true" /><strong>Sin salida</strong><p>El proceso aún no tiene salida visible.</p></div>}
          <p>La salida se conserva temporalmente.</p>
          {active.truncated && <p>Se muestra el final de la salida.</p>}
        </> : <div className="chat-processes__empty" role="status">
          {observed.data.truncated ? 'El proceso no figura en el listado acotado.' : 'El proceso ya no está disponible.'}
        </div>}
      </div>}
    </>}
  </section>;
}

export function ChatReviewView(props: PanelProps & { openFile?: (file: ChatFileEntry, action: ReviewFileAction) => void; narrow?: boolean }) {
  const [selection, setSelection] = useState<ReviewSelection>({ scope: 'all' });
  const [commits, setCommits] = useState<{ generation?: number; rows: NonNullable<SessionDiff['commits']> }>();
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [treeOpen, setTreeOpen] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpQuery, setJumpQuery] = useState('');
  const { principal, conversationId, sessionId } = props.scope;
  const [preferences, setPreferences] = useState(() => readReviewPreferences(principal));
  const [wide, setWide] = useState(false);
  const [compactMenu, setCompactMenu] = useState(true);
  const [mobileWrap, setMobileWrap] = useState(true);
  const [disclosure, setDisclosure] = useState<{ key: string; exceptions: ReadonlySet<string> }>();
  const [path, setPath] = useState<string>();
  const search = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const jumpSearch = useRef<HTMLInputElement>(null);
  const filesPort = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<string, HTMLDivElement>());
  const menuJump = useRef<string | undefined>(undefined);
  const secondaryControls = useRef<HTMLDivElement>(null);
  const { observed, refresh, connected, connectionGeneration } =
    usePersonalPanelRead<{ session_id: string; result: SessionDiff }>(props, 'native-files', selection);
  const diff = observed?.data?.result;
  const cachedCommits = commits && commits.generation === connectionGeneration ? commits.rows : undefined;
  const availableCommits = diff ? diff.commits ?? cachedCommits ?? [] : [];
  const files = diff?.files ?? [];
  const jumpFiles = jumpOpen ? files.filter(file => file.path.toLocaleLowerCase().includes(jumpQuery.trim().toLocaleLowerCase())) : [];
  const reason = diff?.unavailableReason;
  const ready = Boolean(diff && !reason && !diff.computing);
  const scopeValue = selection.commit ?? selection.scope;
  const scopeName = selection.scope === 'all' ? 'Todos los cambios' : selection.scope === 'uncommitted'
    ? 'Cambios sin confirmar' : availableCommits.find(commit => commit.sha === selection.commit)?.subject ?? 'Commit seleccionado';
  const mobile = Boolean(props.narrow);
  const split = mobile ? preferences.mobileSplit : preferences.mode === 'split' || preferences.mode === 'auto' && wide;
  const { words } = preferences;
  const wrap = mobile ? mobileWrap : preferences.wrap;
  const prefer = (patch: Partial<typeof preferences>) => {
    setPreferences(previous => ({ ...previous, ...patch }));
    storeReviewPreferences(principal, patch);
  };
  const setViewMode = (mode: ReviewMode) => {
    prefer(mobile ? { mobileSplit: mode === 'split' } : { mode });
  };
  const presented = props.presented;
  useLayoutEffect(() => {
    if (!jumpOpen || !presented) return;
    const frame = requestAnimationFrame(() => jumpSearch.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [jumpOpen, presented]);
  useLayoutEffect(() => {
    const port = filesPort.current;
    if (!port || !ready || mobile || !presented) return;
    const observer = new ResizeObserver(([entry]) => setWide((entry?.contentRect.width ?? 0) >= 860));
    observer.observe(port);
    return () => observer.disconnect();
  }, [mobile, presented, ready]);
  const disclosureKey = mobile ? 'mobile' : `desktop:${props.accessEpoch ?? ''}`;
  const exceptions = disclosure?.key === disclosureKey ? disclosure.exceptions : undefined;
  const fileExpanded = (path: string) => mobile !== Boolean(exceptions?.has(path));
  const allExpanded = files.length > 0 && files.every(file => fileExpanded(file.path));
  const discloseAll = (expand: boolean) => setDisclosure({ key: disclosureKey,
    exceptions: expand !== mobile ? new Set(files.map(file => file.path)) : new Set(),
  });
  const updateDisclosure = (path: string, expand: boolean) => setDisclosure(previous => {
    const paths = new Set(previous?.key === disclosureKey ? previous.exceptions : undefined);
    if (expand === mobile) paths.delete(path); else paths.add(path);
    return { key: disclosureKey, exceptions: paths };
  });

  const reasonLabels = {
    unknown_session: 'Gateway ya no reconoce esta sesión.',
    not_git: 'El espacio de trabajo de esta sesión no usa Git.',
    unknown_commit: 'Este commit no está disponible en la sesión.',
    workspace_stopped: 'El espacio de trabajo está detenido.',
  };
  const chooseScope = (value: string) => {
    if (diff?.commits) setCommits({ generation: connectionGeneration, rows: diff.commits });
    setPath(undefined);
    filesPort.current?.scrollTo({ top: 0 });
    setSelection(value === 'all' || value === 'uncommitted' ? { scope: value } : { scope: 'commit', commit: value });
  };
  const jumpToFile = (path: string) => {
    setPath(path);
    updateDisclosure(path, true);
    requestAnimationFrame(() => {
      const card = cards.current.get(path);
      card?.scrollIntoView({ block: 'start' });
      card?.querySelector<HTMLButtonElement>('header > button')?.focus({ preventScroll: true });
    });
  };
  const closeSearch = () => {
    setQuery('');
    setSearching(false);
    searchButton.current?.focus({ preventScroll: true });
  };
  const renderTree = (nodes: ReviewNode[]): ReactNode => <ul>{nodes.map(node => <li key={node.key}>
    {node.kind === 'file' ? <button type="button" className="chat-review__path" title={node.file.path} aria-label={node.file.path}
      aria-current={path === node.file.path ? 'true' : undefined} onClick={() => jumpToFile(node.file.path)}>
      <FileText size={14} aria-hidden="true" /><span>{node.name}</span>
      <span aria-label={reviewFileStatus[node.file.status]}><b>+{node.file.additions}</b> <em>−{node.file.deletions}</em></span>
    </button> : <details open><summary>{node.name}</summary>{renderTree(node.children)}</details>}
  </li>)}</ul>;
  const renderFile = (file: SessionDiffFile) => {
    const canRead = Boolean(file.patch && !file.truncated && !file.binary && file.status !== 'deleted' && selection.scope !== 'commit');
    const readContext = canRead ? async (signal: AbortSignal) => {
      const result = await readChatFile({ conversationId, sessionId }, file.path, signal);
      if (result.content_encoding !== 'utf8' || result.content === undefined) return;
      // Confirm the displayed patch against the workspace after reading the
      // omitted lines. A preflight comparison alone can miss a concurrent edit.
      const { data } = await api.get<{ data: { session_id: string; result: SessionDiff } }>(panelRoute(conversationId, 'native-files'),
        { view: 'changes', scope: selection.scope, session_id: sessionId }, { signal });
      signal.throwIfAborted();
      if (data.session_id !== sessionId || data.result.computing || data.result.unavailableReason ||
          data.result.files.find(candidate => candidate.path === file.path)?.patch !== file.patch) return;
      return result.content;
    } : undefined;
    return <div key={JSON.stringify([sessionId, scopeValue, file.path])} className="chat-review__file-card" ref={element => {
      if (element) cards.current.set(file.path, element);
      else cards.current.delete(file.path);
    }}>
      <SessionDiffFileView file={file} split={split} words={words} wrap={wrap} readContext={readContext} narrow={mobile}
        expanded={fileExpanded(file.path)} onToggle={() => {
          setPath(file.path);
          updateDisclosure(file.path, !fileExpanded(file.path));
        }}
        editIdentity={presented && props.openFile && !props.readOnly && !mobile && !file.binary && file.status !== 'deleted' && selection.scope !== 'commit'
          ? async signal => {
            const result = await readChatFile({ conversationId, sessionId }, file.path, signal);
            return result.edit_revision && result.content_encoding === 'utf8' && result.content !== undefined ? result.edit_identity : undefined;
          } : undefined}
        openFile={props.openFile && file.status !== 'deleted' && selection.scope !== 'commit' ? action => props.openFile?.({
          path: file.path, name: file.path.split('/').at(-1) ?? file.path, kind: 'file',
        }, action) : undefined} />
    </div>;
  };

  const commitItems = availableCommits.map(commit => <DropdownMenuItem key={commit.sha} role="menuitemradio"
    aria-checked={scopeValue === commit.sha} onSelect={() => chooseScope(commit.sha)}>
    <span><code>{commit.sha.slice(0, 7)}</code> {commit.subject}</span>
  </DropdownMenuItem>);
  const scopeMenu = <DropdownMenu>
        <DropdownMenuTrigger asChild><button type="button" className="btn btn--ghost chat-review__scope" aria-label="Ámbito de cambios" disabled={!connected}>
          <span>{scopeName}</span><ChevronDown size={13} aria-hidden="true" />
        </button></DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="chat-review__menu">
          <DropdownMenuItem role="menuitemradio" aria-checked={scopeValue === 'all'} onSelect={() => chooseScope('all')}>
            <GitBranch size={14} aria-hidden />Todos los cambios
          </DropdownMenuItem>
          <DropdownMenuItem role="menuitemradio" aria-checked={scopeValue === 'uncommitted'} onSelect={() => chooseScope('uncommitted')}>
            <Diff size={14} aria-hidden />
            Cambios sin confirmar
          </DropdownMenuItem>
          {commitItems.length > 0 && <>
            <DropdownMenuSeparator />
            {mobile ? commitItems : <DropdownMenuSub>
              <DropdownMenuSubTrigger>Commits</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="chat-review__menu">{commitItems}</DropdownMenuSubContent>
            </DropdownMenuSub>}
          </>}
        </DropdownMenuContent>
      </DropdownMenu>;
  const counts = <span className="chat-review__counts"><b>+{diff?.additions}</b> <em>−{diff?.deletions}</em></span>;

  return <section className="chat-review" aria-label="Revisar" data-narrow={props.narrow || undefined}>
    <div className="chat-review__rail">
      {!props.narrow && <>
        <button className="btn btn--ghost btn--icon" type="button" aria-label="Árbol de archivos" aria-pressed={treeOpen}
          onClick={() => { setTreeOpen(!treeOpen); if (treeOpen) { setSearching(false); setQuery(''); } }}>
          <PanelLeft size={16} aria-hidden="true" />
        </button>
        <button ref={searchButton} className="btn btn--ghost btn--icon" type="button" aria-label="Buscar archivos con cambios"
          aria-pressed={searching} onClick={() => {
            if (searching) closeSearch();
            else { setTreeOpen(true); setSearching(true); requestAnimationFrame(() => search.current?.focus()); }
          }}><Search size={16} aria-hidden="true" /></button>
      </>}
      {mobile && scopeMenu}
      <button className="btn btn--ghost btn--icon" type="button" aria-label="Actualizar cambios"
        disabled={!connected || !observed || observed.refreshing || diff?.computing} aria-busy={observed?.refreshing || undefined} onClick={refresh}>
        <RefreshCw size={15} aria-hidden="true" />
      </button>
      {!mobile && <DropdownMenu open={presented && jumpOpen} onOpenChange={open => {
        if (open) setJumpQuery('');
        setJumpOpen(open);
      }}>
        <DropdownMenuTrigger asChild><button className="btn btn--ghost btn--icon" type="button" aria-label="Ir a archivo" disabled={!ready || !files.length}>
          <List size={16} aria-hidden="true" />
        </button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="chat-review__menu" onCloseAutoFocus={event => {
          const path = menuJump.current;
          if (!path) return;
          menuJump.current = undefined;
          event.preventDefault();
          jumpToFile(path);
        }}>
          <input ref={jumpSearch} className="chat-review__search chat-review__jump-search" type="search"
            aria-label="Buscar un archivo" placeholder="Buscar archivos" value={jumpQuery}
            onChange={event => setJumpQuery(event.currentTarget.value)} onKeyDown={event => {
              if (event.key === 'Escape' || event.key === 'Tab') return;
              event.stopPropagation();
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const options = event.currentTarget.closest('[role="menu"]')?.querySelectorAll<HTMLElement>('[role="menuitem"]');
                const item = options?.[event.key === 'ArrowDown' ? 0 : options.length - 1];
                item?.focus({ preventScroll: true });
                item?.scrollIntoView({ block: 'nearest' });
              } else if (event.key === 'Enter' && jumpFiles.length) {
                event.preventDefault();
                menuJump.current = jumpFiles[0]!.path;
                setJumpOpen(false);
              }
            }} />
          {jumpFiles.map(file => <DropdownMenuItem key={file.path} aria-current={file.path === path ? 'true' : undefined}
            aria-label={file.path} onSelect={() => { menuJump.current = file.path; }}>
            <FileText size={14} aria-hidden="true" />
            <span>{file.path.split('/').at(-1)}<small>{file.path.slice(0, Math.max(0, file.path.lastIndexOf('/')))}</small></span>
          </DropdownMenuItem>)}
          {!jumpFiles.length && <p className="chat-review__jump-empty" role="status">No hay archivos que coincidan.</p>}
        </DropdownMenuContent>
      </DropdownMenu>}
      {!mobile && <div className="chat-review__secondary" ref={secondaryControls}>
        <button className="btn btn--ghost btn--icon" type="button" aria-label="Ajustar líneas" aria-pressed={wrap}
          onClick={() => prefer({ wrap: !wrap })}><WrapText size={15} aria-hidden /></button>
        <button className="btn btn--ghost btn--icon" type="button" aria-label={allExpanded ? 'Plegar archivos' : 'Desplegar archivos'}
          disabled={!files.length} onClick={() => discloseAll(!allExpanded)}>
          {allExpanded ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
        </button>
        <button className="btn btn--ghost btn--icon" type="button" aria-label={`Cambiar vista · ${preferences.mode === 'auto' ? 'Automático' : preferences.mode === 'unified' ? 'Unificado' : 'Lado a lado'}`}
          aria-pressed={preferences.mode === 'split'} onClick={() => setViewMode(preferences.mode === 'auto' ? 'unified' : preferences.mode === 'unified' ? 'split' : 'auto')}>
          <Columns2 size={15} aria-hidden />
        </button>
      </div>}
      <DropdownMenu onOpenChange={open => {
        if (open && secondaryControls.current) setCompactMenu(getComputedStyle(secondaryControls.current).display === 'none');
      }}>
        <DropdownMenuTrigger asChild><button className="btn btn--ghost btn--icon" type="button" aria-label="Opciones de vista">
          <MoreHorizontal size={16} aria-hidden="true" />
        </button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="chat-review__menu">
          {mobile ? <>
            <DropdownMenuItem disabled={!files.length} onSelect={() => discloseAll(false)}>Plegar archivos</DropdownMenuItem>
            <DropdownMenuItem disabled={!files.length} onSelect={() => discloseAll(true)}>Desplegar archivos</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setMobileWrap(!wrap)}><WrapText size={14} aria-hidden />
              {wrap ? 'Desactivar ajuste de líneas' : 'Activar ajuste de líneas'}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setViewMode(split ? 'unified' : 'split')}><Columns2 size={14} aria-hidden />
              {split ? 'Cambiar a vista unificada' : 'Cambiar a vista lado a lado'}
            </DropdownMenuItem>
          </> : <>
            {compactMenu && <>
              {([['auto', 'Automático'], ['unified', 'Unificado'], ['split', 'Lado a lado']] as const).map(([mode, label]) =>
                <DropdownMenuItem key={mode} role="menuitemradio" aria-checked={preferences.mode === mode}
                  onSelect={() => setViewMode(mode)}><Columns2 size={14} aria-hidden />{label}</DropdownMenuItem>)}
              <DropdownMenuItem role="menuitemcheckbox" aria-checked={wrap} onSelect={() => prefer({ wrap: !wrap })}>
                <WrapText size={14} aria-hidden />Ajustar líneas
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>}
            <DropdownMenuItem role="menuitemcheckbox" aria-checked={words} onSelect={() => prefer({ words: !words })}>
              <Diff size={14} aria-hidden />Cambios en palabras
            </DropdownMenuItem>
            {compactMenu && <>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!files.length} onSelect={() => discloseAll(!allExpanded)}>
                {allExpanded ? 'Plegar archivos' : 'Desplegar archivos'}
              </DropdownMenuItem>
            </>}
          </>}
        </DropdownMenuContent>
      </DropdownMenu>
      {!mobile && <div className="chat-review__desktop-scope">{scopeMenu}{ready && counts}</div>}
    </div>
    {!connected && <p role="status">Revisar volverá a comprobar los cambios al reconectar.</p>}
    {connected && !observed && <p role="status">Cargando cambios…</p>}
    {observed?.refreshing && <span className="sr-only" role="status">Actualizando cambios…</span>}
    {connected && observed?.failure && <p role="alert">{observed.failure === 'denied' ? 'La sesión ya no permite consultar los cambios.' : 'No se pudieron cargar los cambios.'}</p>}
    {diff?.computing && <p role="status">Calculando los cambios…</p>}
    {reason && <p role="status">{reasonLabels[reason]}</p>}
    {ready && <div className="chat-review__reading">
      {treeOpen && !props.narrow && <aside className="chat-review__tree">
        {searching && <input ref={search} className="chat-review__search" type="search" aria-label="Buscar archivos con cambios"
          placeholder="Buscar archivos" value={query} onChange={event => setQuery(event.currentTarget.value)}
          onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.stopPropagation(); closeSearch(); } }} />}
        <nav aria-label="Archivos con cambios" className="chat-review__files">{renderTree(reviewTree(files, query))}</nav>
        {query && !files.some(file => file.path.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) && <p>No hay archivos que coincidan.</p>}
      </aside>}
      <div ref={filesPort} className="chat-review__diffs">
        {(mobile || diff?.branch || diff?.baseRef) && <div className="chat-review__summary">
          {(diff?.branch || diff?.baseRef) && <p className="chat-review__branch">
            <GitBranch size={15} aria-hidden="true" />{diff.baseRef && diff.baseRef !== diff.branch && <small>{diff.baseRef}</small>}{diff.branch}
          </p>}
          {mobile && counts}
        </div>}
        {files.length > 0 ? files.map(renderFile) : <p>No hay cambios en este ámbito.</p>}
        {diff?.truncated && <p>La comparación contiene más cambios.</p>}
      </div>
    </div>}
  </section>;
}
