/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · new-session composer, chooser and commit boundary. Session preparation uses Core.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Bot, Check, ChevronDown, ShieldCheck } from 'lucide-react';
import { AgentAvatar } from '@/components/shared/AgentAvatar';
import { ComposerMicrophone, type DictationPhase } from '@/components/voice/ComposerMicrophone';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useChatStore } from '@/stores/chat.store';
import { useAuthStore } from '@/stores/auth.store';
import { useProfileStore } from '@/stores/profile.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { ApiError } from '@/services/api';
import { chatDraftKey, readAvailableChatDraft, writeChatDraft, type ChatDraft } from '@/lib/chat-composer-draft';
import { placeComposerDictation } from '@/lib/openclaw-chat/composer-dictation';
import { prepareOpenClawChat, readNewChatCommands, readPreparedChatConfiguration,
  type ChatModelAccount, type NativeChatCommand, type NativeChatConfiguration, type NewChatThinking } from '@/services/openclaw-react-chat.service';
import { webchatConversationId } from '@/services/native-shell-contract';
import { ChatPaneComposer } from './chat-pane-composer';
import { ChatComposerView } from './chat-composer-view';
import { ChatComposerPlusMenu, type ChatPlusSection } from './chat-composer-plus-menu';
import { ChatComposerAttachmentList } from './chat-composer-attachment-list';
import { stageNewChatAttachments } from './chat-composer-attachments';
import { ChatDraftModelPicker } from './chat-draft-model-picker';
import { ChatDraftEffortPicker } from './chat-draft-effort-picker';
import { ChatDraftDestinations } from './chat-draft-destinations';
import { draftModelRef, useChatDraftModelCatalog } from './use-chat-draft-model-catalog';
import { useChatComposerSlashMenu } from './chat-composer-slash-menu';
import { nativeChatOutbox, submitNativeTurn } from './chat-outbox-owner';
import type { ChatSendScope } from './chat-send-contract';
import { captureChatWorkContext } from './chat-work-context';
import { stripInternalRuntimeContext } from './chat-display-text';
import { findNativeChatAgent, useChatAgentRoster } from './use-chat-agent-roster';
import { useChatWorkContext } from './use-chat-work-context';

const recentTime = new Intl.RelativeTimeFormat('es', { numeric: 'auto', style: 'short' });
type ComposerControl = 'add' | 'permissions' | 'model';
type StartControl = ComposerControl | 'editor' | 'send';
const composerControl = (control: StartControl): ComposerControl | undefined =>
  control === 'add' || control === 'permissions' || control === 'model' ? control : undefined;
const isDraftCommand = (command: NativeChatCommand) => command.name === 'status' && command.source === 'native';
const archivedPreparation = 'La sesión preparada está archivada. El borrador se conserva.';
const disconnectedDraft = 'Sin conexión. Puedes seguir escribiendo.';
const rejectedDraftNotice = 'No se pudo devolver el borrador a Nuevo chat. Tu texto y adjuntos siguen en el intento anterior.';
const attachmentReadNotice = 'No se pudieron confirmar los adjuntos del borrador. Vuelve a intentarlo.';
const sameDraftAttachments = (left: ChatDraft['files'], right: ChatDraft['files']) =>
  left.length === right.length && left.every((file, index) => file.id === right[index]?.id && file.filepath === right[index]?.filepath);
const validModel = (value: unknown): value is string => typeof value === 'string' && value.length <= 512 && /^[\w.-]+\/[\w.:/-]+$/u.test(value);
type PreparationRecord = {
  principal: string; conversationId: string; initialAgent: string; control?: StartControl;
  sessionKey?: string; sessionId?: string; model?: string; account?: ChatModelAccount; thinking?: NewChatThinking; plusSection?: ChatPlusSection;
  modelRejected?: true;
};
type DraftModel = { agent: string; id: string; account?: ChatModelAccount; implicit?: true };
type DraftThinking = NewChatThinking & { agent: string };

function readDraftAccount(value?: ChatModelAccount): ChatModelAccount | undefined {
  if (typeof value?.authProfileId === 'string' && /^[^\x00-\x20\x7f@/]{1,256}$/u.test(value.authProfileId) &&
      typeof value.label === 'string' && typeof value.provider === 'string') {
    return { authProfileId: value.authProfileId, label: value.label, provider: value.provider };
  }
}

function validThinking(value: unknown): value is NewChatThinking {
  return typeof value === 'object' && value !== null && 'model' in value && validModel(value.model) &&
    'level' in value && typeof value.level === 'string' && /^[a-z0-9_-]{1,32}$/u.test(value.level);
}

function readDraftThinking(storageKey: string): DraftThinking | undefined {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
    if (validThinking(value) && 'agent' in value && typeof value.agent === 'string') return { ...value, agent: value.agent };
  } catch { /* Unavailable storage leaves the effort at its initial value. */ }
}

function readDraftModel(storageKey: string): DraftModel | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
    if (typeof value?.agent === 'string' && validModel(value.id)) {
      return { agent: value.agent, id: value.id, account: readDraftAccount(value.account),
        implicit: value.implicit === true ? true : undefined };
    }
  } catch { /* Unavailable storage leaves the model at its initial value. */ }
}
function readPreparation(storageKey: string, principal: string): PreparationRecord | undefined {
  try {
    const value: Partial<PreparationRecord> | null = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
    if (!value || value.principal !== principal || typeof value.conversationId !== 'string' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value.conversationId) ||
      typeof value.initialAgent !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/u.test(value.initialAgent)) return;
    if (value.sessionKey !== undefined || value.sessionId !== undefined) {
      if (typeof value.sessionKey !== 'string' || typeof value.sessionId !== 'string' || !value.sessionId ||
        webchatConversationId(value.sessionKey) !== value.conversationId) return;
    }
    const { control, plusSection } = value;
    return { principal, conversationId: value.conversationId, initialAgent: value.initialAgent,
      sessionId: value.sessionId, sessionKey: value.sessionKey, model: validModel(value.model) ? value.model : undefined,
      account: readDraftAccount(value.account),
      thinking: validThinking(value.thinking) ? value.thinking : undefined,
      modelRejected: value.modelRejected === true && !value.sessionId ? true : undefined,
      plusSection: plusSection === 'skills' || plusSection === 'connectors' || plusSection === 'web' ? plusSection : undefined,
      control: control === 'add' || control === 'permissions' || control === 'model' ? control : undefined };
  } catch { return undefined; }
}

function rememberPreparation(storageKey: string, value: PreparationRecord) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(value));
    return true;
  } catch { return false; }
}

function readDraftAgent(storageKey: string) {
  try { return sessionStorage.getItem(storageKey) ?? ''; } catch { return ''; }
}

function formatRecentTime(timestamp: string) {
  const minutes = Math.floor((Date.now() - Date.parse(timestamp)) / 60_000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 60) return recentTime.format(-Math.max(0, minutes), 'minute');
  if (minutes < 1440) return recentTime.format(-Math.floor(minutes / 60), 'hour');
  return recentTime.format(-Math.floor(minutes / 1440), 'day');
}

// e31bbf0 · chat-welcome.ts. Core grants operator.write to the three personal roles.
const welcomePrompts = [
  '¿Qué puedes hacer?', 'Resume mis conversaciones recientes',
  'Ayúdame a configurar un canal', 'Comprueba el estado del sistema',
];

export function ChatNewSession({ principal, narrow, archived, onCreated, nativeAgent, onChooseAgent }: {
  principal: string; narrow: boolean; archived: ReadonlySet<string>; onCreated: (id: string) => void;
  nativeAgent?: string; onChooseAgent?: (nativeId: string) => void;
}) {
  const { agents: roster, ready: rosterReady } = useChatAgentRoster();
  const selectedAgent = useChatStore(state => state.selectedAgent);
  const conversations = useChatStore(state => state.conversations);
  const conversationsGeneration = useChatStore(state => state.conversationsGeneration);
  const userId = useAuthStore(state => state.user?.id);
  const role = useAuthStore(state => state.user?.role);
  const generation = useAuthStore(state => state.sessionGeneration);
  const connected = useWebSocketStore(state => state.status === 'connected');
  const getWorkContext = useChatWorkContext();
  const stagedDraftKey = userId && chatDraftKey(userId, null, `welcome:${nativeAgent ?? 'default'}`);
  const storageKey = `micelclaw.chat.prepared:${principal}${nativeAgent ? `:${nativeAgent}` : ''}`;
  const draftAgentKey = `${storageKey}:draft-agent`;
  const draftModelKey = `${storageKey}:draft-model`;
  const draftThinkingKey = `${storageKey}:draft-thinking`;
  const [draftModel, setDraftModel] = useState(() => readDraftModel(draftModelKey));
  const [draftThinking, setDraftThinking] = useState(() => readDraftThinking(draftThinkingKey));
  const [thinkingUnconfirmed, setThinkingUnconfirmed] = useState(false);
  const [modelRejected, setModelRejected] = useState(false);
  const [saved] = useState(() => {
    const candidate = readPreparation(storageKey, principal);
    if (nativeAgent && candidate?.sessionKey && candidate.sessionKey.split(':')[1] !== nativeAgent) return undefined;
    return candidate;
  });
  const [agent, setAgent] = useState(() => saved?.initialAgent ?? readDraftAgent(draftAgentKey));
  const [attempt, setAttempt] = useState(saved);
  const attemptRef = useRef(saved);
  const [scope, setScope] = useState<ChatSendScope>();
  const [preparedConfiguration, setPreparedConfiguration] = useState<NativeChatConfiguration>();
  const [waiting, setWaiting] = useState(Boolean(saved?.sessionId));
  const [readRevision, setReadRevision] = useState(0);
  const [notice, setNotice] = useState<string | undefined>(saved && !saved.sessionId
    ? saved.modelRejected ? rejectedDraftNotice : 'La preparación anterior sigue sin confirmarse.' : undefined);
  const [storageFailed, setStorageFailed] = useState(false);
  const [draftWriteFailed, setDraftWriteFailed] = useState(false);
  const rejectedDraftRecovery = attempt?.modelRejected === true;
  const [preparationAbsent, setPreparationAbsent] = useState(false);
  const welcomeDraftKey = attempt && userId ? chatDraftKey(userId, attempt.conversationId, '') : stagedDraftKey;
  const [initialDraft] = useState(() => readAvailableChatDraft(welcomeDraftKey ?? null));
  const [unreadPreparedDraft, setUnreadPreparedDraft] = useState(Boolean(saved?.sessionId && !initialDraft));
  const [preview, setPreview] = useState(initialDraft?.text ?? '');
  const [files, setFiles] = useState(initialDraft?.files ?? []);
  const [attachmentNotice, setAttachmentNotice] = useState<string>();
  const [uploading, setUploading] = useState(false);
  const previewText = useRef(preview);
  const draftRevision = useRef(0);
  const preparation = useRef<AbortController | undefined>(undefined);
  const attachmentUpload = useRef<AbortController | undefined>(undefined);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [initialControl, setInitialControl] = useState<ComposerControl>();
  const [initialPlusSection, setInitialPlusSection] = useState<ChatPlusSection>();
  const focusEditor = useRef(false);
  const voiceOwner = useRef<string | undefined>(undefined);
  const dictationSelection = useRef<{ start: number; end: number; value: string } | null>(null);
  const dictationCaret = useRef<{ value: string; caret: number } | undefined>(undefined);
  const [voice, setVoice] = useState<{ agent: string; phase: DictationPhase }>();
  const visibleRoster = roster.filter(item => item.role !== 'slack_meeting' && item.native_agent_id);
  const directedAgent = findNativeChatAgent(visibleRoster, nativeAgent);
  const choice = agent ? visibleRoster.find(item => item.name === agent)?.name ?? ''
    : nativeAgent ? directedAgent?.name ?? ''
      : visibleRoster.some(item => item.name === selectedAgent) ? selectedAgent : visibleRoster[0]?.name ?? '';
  const selection = draftModel?.agent === choice ? draftModel : undefined;
  const stagedModel = selection?.id;
  const stagedAccount = selection?.account;
  const modelCatalog = useChatDraftModelCatalog(!scope ? choice : '', stagedAccount?.authProfileId);
  const effectiveDraftModel = stagedModel ?? modelCatalog.catalog?.initialModel;
  const effortOptions = modelCatalog.catalog?.models.find(row => draftModelRef(row) === effectiveDraftModel);
  const accountChoiceUnverified = Boolean(stagedAccount && (!effortOptions || modelCatalog.failed));
  const effortLevels = effortOptions?.thinkingLevels;
  const stagedThinking = draftThinking?.agent === choice ? { model: draftThinking.model, level: draftThinking.level } : undefined;
  const dictating = voice?.agent === choice && voice.phase !== 'idle';
  useLayoutEffect(() => {
    voiceOwner.current = scope ? undefined : choice;
    return () => { voiceOwner.current = undefined; dictationSelection.current = null; dictationCaret.current = undefined; };
  }, [choice, scope]);
  useLayoutEffect(() => {
    const pending = dictationCaret.current, input = editor.current;
    if (!pending || pending.value !== preview || !input?.isConnected || !voiceOwner.current) return;
    dictationCaret.current = undefined;
    input.focus({ preventScroll: true });
    input.setSelectionRange(pending.caret, pending.caret);
  }, [preview]);
  const delivery = useSyncExternalStore(nativeChatOutbox.subscribe, () => scope ? nativeChatOutbox.snapshot(scope) : undefined);
  const selected = visibleRoster.find(item => item.name === (scope?.initialAgent ?? choice));
  const agentUnavailable = !scope && rosterReady && Boolean(agent || nativeAgent) && !choice;
  const canChooseAgent = visibleRoster.length > 1 || (agentUnavailable && visibleRoster.length === 1);
  const agentLocked = uploading || waiting || Boolean(attempt && !scope) || Boolean(delivery && delivery.state !== 'rejected');
  const preparationControlsLocked = waiting || !choice || unreadPreparedDraft || Boolean(notice);
  const chooseDraftThinking = (value?: DraftThinking) => {
    setDraftThinking(value);
    try {
      if (value) sessionStorage.setItem(draftThinkingKey, JSON.stringify(value));
      else sessionStorage.removeItem(draftThinkingKey);
    } catch { /* Keep the in-memory choice. */ }
  };
  const chooseDraftModel = (value?: DraftModel) => {
    if (value?.agent !== choice || (value?.id ?? modelCatalog.catalog?.initialModel) !== effectiveDraftModel) chooseDraftThinking();
    setDraftModel(value);
    setModelRejected(false);
    try {
      if (value) sessionStorage.setItem(draftModelKey, JSON.stringify(value));
      else sessionStorage.removeItem(draftModelKey);
    } catch { /* Keep the in-memory choice. */ }
  };
  const [commandCatalog, setCommandCatalog] = useState<{ owner: string; commands?: NativeChatCommand[] }>();
  const commandOwner = !scope && choice ? JSON.stringify([principal, choice]) : undefined;
  const commandsHere = commandCatalog?.owner === commandOwner ? commandCatalog : undefined;
  const commandDraft = /^\s*\//u.test(preview);
  const readingCommands = Boolean(commandOwner && commandDraft && !commandsHere && !notice && !waiting);
  const unsupportedDraftCommand = commandDraft && (files.length > 0 ||
    !(preview.trim() === '/status' && commandsHere?.commands?.some(isDraftCommand)));
  // e31bbf0 · chat-welcome.ts · active-agent sessions ordered by recency.
  const recents = conversations.filter(row => row.agent === (scope?.initialAgent ?? choice) &&
    !archived.has(row.id) && !row.is_agent_task && !row.is_delegated && !row.is_heartbeat && row.access !== 'admin')
    .toSorted((left, right) => Date.parse(right.updated_at) - Date.parse(left.updated_at) || left.id.localeCompare(right.id))
    .slice(0, 5);
  const fadeRecents = Boolean(preview.trim() || waiting || scope);
  const offerSuggestions = !recents.length && conversationsGeneration === generation && Boolean(choice) &&
    (role === 'owner' || role === 'admin' || role === 'user');

  useEffect(() => () => { preparation.current?.abort(); attachmentUpload.current?.abort(); }, []);

  useEffect(() => {
    if (!commandOwner || !readingCommands) return;
    const request = new AbortController();
    void readNewChatCommands(choice, request.signal).then(commands => {
      if (!request.signal.aborted) setCommandCatalog({ owner: commandOwner, commands });
    }).catch(() => {
      if (!request.signal.aborted) setCommandCatalog({ owner: commandOwner });
    });
    return () => request.abort();
  }, [choice, commandOwner, readingCommands]);

  const persistPreview = (value: string): boolean => {
    const prepared = attemptRef.current;
    const key = prepared && userId ? chatDraftKey(userId, prepared.conversationId, '') : stagedDraftKey;
    if (!key) return false;
    const draft = readAvailableChatDraft(key);
    if (!draft || !sameDraftAttachments(draft.files, files)) {
      setAttachmentNotice(attachmentReadNotice);
      return false;
    }
    const saved = writeChatDraft(key, { ...draft, text: value });
    setDraftWriteFailed(!saved);
    if (saved) {
      setAttachmentNotice(current => current === attachmentReadNotice ? undefined : current);
    }
    return saved;
  };
  const updatePreview = (value: string) => {
    if (previewText.current !== value) draftRevision.current++;
    previewText.current = value;
    setPreview(value);
    persistPreview(value);
  };
  const attach = async (add: File[]) => {
    if (!stagedDraftKey || !choice || preparationControlsLocked || attachmentUpload.current || attemptRef.current || !add.length) return;
    const request = new AbortController();
    attachmentUpload.current = request;
    setUploading(true);
    setAttachmentNotice(undefined);
    try {
      const result = await stageNewChatAttachments(principal, nativeAgent ?? 'default', add, request.signal);
      if (request.signal.aborted) return;
      const storedDraft = readAvailableChatDraft(stagedDraftKey);
      if (storedDraft) setFiles(storedDraft.files);
      if (result.failed) setAttachmentNotice(result.attached ? 'Algunos archivos no se pudieron adjuntar.' : 'No se pudieron adjuntar los archivos.');
    } finally {
      attachmentUpload.current = undefined;
      if (!request.signal.aborted) setUploading(false);
    }
  };
  const slash = useChatComposerSlashMenu({ commands: commandsHere?.commands, draft: preview, setDraft: updatePreview,
    owner: commandOwner, enabled: Boolean(commandOwner && !waiting && !notice), draftOnly: true,
    canSelect: isDraftCommand, run: () => {}, runInline: () => false });

  useEffect(() => {
    if (!saved?.sessionId || !saved.sessionKey) return;
    const target: ChatSendScope = { principal: saved.principal, conversationId: saved.conversationId,
      initialAgent: saved.initialAgent, sessionId: saved.sessionId, sessionKey: saved.sessionKey };
    const abort = new AbortController();
    preparation.current = abort;
    // The first development mount may be cleaned up before the read is needed.
    void Promise.resolve().then(() => {
      abort.signal.throwIfAborted();
      return readPreparedChatConfiguration(target, abort.signal);
    }).then(config => {
      if (!abort.signal.aborted) {
        if (config.archived === true) {
          setNotice(archivedPreparation);
          return;
        }
        const draftKey = userId && chatDraftKey(userId, target.conversationId, '');
        if (!draftKey || !readAvailableChatDraft(draftKey)) {
          setUnreadPreparedDraft(true);
          setNotice('No se pudo leer el borrador de la sesión preparada. Vuelve a comprobarlo.');
          return;
        }
        setUnreadPreparedDraft(false);
        setPreparedConfiguration(config);
        setScope(target);
      }
    }).catch(() => {
      if (!abort.signal.aborted) setNotice('No se pudo recuperar la sesión preparada. Comprueba su estado antes de volver a abrirla.');
    }).finally(() => {
      if (!abort.signal.aborted) setWaiting(false);
      if (preparation.current === abort) preparation.current = undefined;
    });
    return () => abort.abort();
  }, [readRevision, saved, userId]);

  useEffect(() => {
    if (scope && delivery?.state === 'admitted') {
      try {
        sessionStorage.removeItem(storageKey);
        sessionStorage.removeItem(draftAgentKey);
        sessionStorage.removeItem(draftModelKey);
        sessionStorage.removeItem(draftThinkingKey);
      } catch { /* active session still selected */ }
      onCreated(scope.conversationId);
    }
  }, [delivery?.state, draftAgentKey, draftModelKey, draftThinkingKey, onCreated, scope, storageKey]);

  useEffect(() => {
    if (scope && focusEditor.current) {
      focusEditor.current = false;
      editor.current?.focus();
    }
  }, [scope]);

  function recoverRejectedDraft() {
    const rejected = attemptRef.current;
    if (!rejected || !userId || !stagedDraftKey) return;
    const key = chatDraftKey(userId, rejected.conversationId, '');
    const failed = () => {
      const retained = { ...rejected, modelRejected: true as const };
      rememberPreparation(storageKey, retained);
      attemptRef.current = retained;
      setAttempt(retained);
      setNotice(rejectedDraftNotice);
    };
    const draft = readAvailableChatDraft(key);
    const staging = readAvailableChatDraft(stagedDraftKey);
    const restored = draft && { ...draft, text: previewText.current };
    const occupied = staging && (staging.text || staging.files.length || staging.submission || staging.reply);
    if (!draft || !sameDraftAttachments(draft.files, files) ||
        !staging || (occupied && JSON.stringify(staging) !== JSON.stringify(restored)) ||
        !restored || !writeChatDraft(stagedDraftKey, restored)) {
      failed();
      return;
    }
    try { sessionStorage.removeItem(storageKey); } catch {
      failed();
      return;
    }
    writeChatDraft(key, { text: '', files: [] });
    attemptRef.current = undefined;
    setAttempt(undefined);
    setNotice(undefined);
    setModelRejected(true);
  }

  const prepare = async (control: StartControl, intent?: 'observe', reviewThinking = false, plusSection?: ChatPlusSection) => {
    if (rejectedDraftRecovery || dictating || attachmentUpload.current || control === 'send' && unsupportedDraftCommand) return;
    if (control === 'send' && useWebSocketStore.getState().status !== 'connected') return;
    if (saved?.sessionId && !scope && !preparation.current) {
      focusEditor.current = control === 'editor';
      setInitialControl(composerControl(control));
      setWaiting(true);
      setReadRevision(value => value + 1);
      return;
    }
    const existing = attemptRef.current;
    // Reconciliation uses the original selection. After Core confirms
    // absence, its writer revalidates that selection on the same attempt.
    const resumesAttempt = existing && (intent === 'observe' || preparationAbsent);
    if (!resumesAttempt && (modelRejected || accountChoiceUnverified)) return;
    const target: PreparationRecord = existing ? { ...existing, control, thinking: reviewThinking ? undefined : existing.thinking }
      : { principal, conversationId: crypto.randomUUID(), initialAgent: choice, control,
        model: stagedModel, account: stagedAccount, thinking: stagedThinking, plusSection };
    const nativeAgentId = visibleRoster.find(row => row.name === target.initialAgent)?.native_agent_id;
    if (!nativeAgentId || preparation.current || scope || !userId) return;
    const expectedSessionKey = `agent:${nativeAgentId}:webchat:${target.conversationId}`;
    const confirmedText = previewText.current;
    const prompt = control === 'send' ? confirmedText.trim() : undefined;
    const confirmedRevision = draftRevision.current;
    const confirmedProfile = useProfileStore.getState().activeProfileId;
    const context = control === 'send' ? getWorkContext() : undefined;
    const workContext = context ? captureChatWorkContext(context) : undefined;
    const draftKey = chatDraftKey(userId, target.conversationId, '');
    const sourceDraft = readAvailableChatDraft(existing ? draftKey : stagedDraftKey ?? null);
    if (!sourceDraft || !sameDraftAttachments(sourceDraft.files, files)) {
      setAttachmentNotice(attachmentReadNotice);
      return;
    }
    setAttachmentNotice(current => current === attachmentReadNotice ? undefined : current);
    const storedDraft = writeChatDraft(draftKey, { ...sourceDraft, text: confirmedText });
    if (!storedDraft || !rememberPreparation(storageKey, target)) {
      if (storedDraft && !existing) writeChatDraft(draftKey, { text: '', files: [] });
      setStorageFailed(true);
      return;
    }
    // The attempt owns the copied draft now. A later response must never
    // clear the welcome draft, which another surface may have filled again.
    if (!existing && stagedDraftKey &&
        JSON.stringify(readAvailableChatDraft(stagedDraftKey)) === JSON.stringify(sourceDraft)) {
      writeChatDraft(stagedDraftKey, { text: '', files: [] });
    }
    setStorageFailed(false);
    focusEditor.current = control === 'editor' || control === 'send';
    const abort = new AbortController();
    preparation.current = abort;
    attemptRef.current = target;
    setAttempt(target);
    setWaiting(true);
    try {
      const next = await prepareOpenClawChat(target.conversationId, target.initialAgent, abort.signal, intent,
        target.model, target.thinking, target.account?.authProfileId);
      const actor = useAuthStore.getState();
      if (abort.signal.aborted || `${actor.user?.id}:${actor.sessionGeneration}` !== principal) return;
      if (next.session_key !== expectedSessionKey) {
        throw new ApiError('NATIVE_CHAT_TARGET_MISMATCH', 'La sesión preparada no corresponde al agente elegido.');
      }
      const prepared = { principal, conversationId: target.conversationId, sessionId: next.session_id,
        sessionKey: next.session_key, initialAgent: target.initialAgent, model: target.model };
      const preparedDraft = readAvailableChatDraft(draftKey);
      if (!preparedDraft || !rememberPreparation(storageKey, prepared)) {
        setPreparationAbsent(false);
        setThinkingUnconfirmed(false);
        setNotice(preparedDraft ? 'No se pudo guardar la referencia de la sesión preparada. Vuelve a comprobarla.'
          : 'No se pudo leer el borrador de la sesión preparada. Vuelve a comprobarla.');
        return;
      }
      if (reviewThinking) chooseDraftThinking();
      if (actor.user) {
        const locallyChanged = draftRevision.current !== confirmedRevision;
        const latest = locallyChanged ? { ...preparedDraft, text: previewText.current } : preparedDraft;
        const sameText = !locallyChanged && preparedDraft.text === confirmedText;
        const sameAttachments = sameDraftAttachments(latest.files, sourceDraft.files);
        const sameProfile = useProfileStore.getState().activeProfileId === confirmedProfile;
        const canSend = useWebSocketStore.getState().status === 'connected';
        const id = prompt !== undefined && sameText && sameAttachments && sameProfile && canSend
          ? submitNativeTurn(prepared, prompt, () => workContext, latest) : undefined;
        if (id === undefined) writeChatDraft(draftKey, latest);
      }
      setInitialControl(composerControl(control));
      setInitialPlusSection(control === 'add' ? target.plusSection : undefined);
      setScope(prepared);
    } catch (error) {
      if (!abort.signal.aborted) {
        if (error instanceof ApiError && error.code === 'CORE_CHAT_INITIAL_MODEL_NOT_AVAILABLE') {
          recoverRejectedDraft();
          return;
        }
        const absent = error instanceof ApiError && error.code === 'CORE_CHAT_PREPARATION_NOT_OBSERVED';
        const effort = error instanceof ApiError && error.code === 'CORE_CHAT_INITIAL_THINKING_UNCONFIRMED';
        setPreparationAbsent(absent);
        setThinkingUnconfirmed(effort);
        setNotice(absent ? 'Gateway todavía no muestra la sesión. Tu mensaje sigue en el borrador.'
          : effort ? 'El nivel de razonamiento no se confirmó. Puedes consultarlo o abrir el borrador para ajustarlo.'
          : error instanceof ApiError && error.code === 'CORE_CHAT_PREPARATION_SESSION_ARCHIVED' ? archivedPreparation
          : error instanceof ApiError && error.code === 'CORE_CHAT_PREPARATION_READ_TIMEOUT'
            ? 'Gateway no respondió al consultar la conversación. Puedes volver a comprobarla. El borrador se conserva.'
          : error instanceof ApiError && error.code === 'CORE_CHAT_INITIAL_MODEL_UNCONFIRMED'
            ? 'La sesión no confirma el modelo elegido. Tu mensaje sigue en el borrador.'
          : error instanceof ApiError && error.code === 'NATIVE_CHAT_TARGET_MISMATCH'
            ? 'La respuesta no confirma la sesión del agente elegido. Tu mensaje sigue en el borrador.'
          : error instanceof ApiError && error.status === 403 ? 'No tienes acceso a ese agente.'
            : 'No se pudo confirmar la sesión. Volver a comprobar conserva la misma conversación.');
      }
    } finally {
      if (!abort.signal.aborted) setWaiting(false);
      if (preparation.current === abort) preparation.current = undefined;
    }
  };

  return <section className="chat-new-session" aria-label="Borrador de nueva conversación" data-draft-menu-boundary>
    <div className="chat-new-session__welcome">
      <div className="chat-new-session__identity">
        {selected ? <AgentAvatar avatar={selected.avatar ?? null} name={selected.name} title={selected.display_name} color={selected.color} size={narrow ? 56 : 68} />
          : <span className="chat-new-session__avatar" aria-hidden="true"><Bot size={38} /></span>}
        <h2>{canChooseAgent ? <DropdownMenu>
          <DropdownMenuTrigger asChild><button className="chat-new-session__agent-trigger" type="button" aria-label="Agente"
            disabled={agentLocked}>
            <span>{selected?.display_name || 'Nueva conversación'}</span><ChevronDown size={17} aria-hidden />
          </button></DropdownMenuTrigger>
          <DropdownMenuContent align="center" className="chat-new-session__agent-menu">
            {visibleRoster.map(row => <DropdownMenuItem key={row.name} role="menuitemradio"
              aria-checked={row.name === selected?.name} disabled={Boolean(scope && !row.native_agent_id)} onSelect={() => {
                if (row.name === selected?.name) return;
                if (!scope) {
                  setAgent(row.name);
                  chooseDraftModel();
                  try { sessionStorage.setItem(draftAgentKey, row.name); } catch { /* Keep the in-memory choice. */ }
                } else if (row.native_agent_id) onChooseAgent?.(row.native_agent_id);
              }}>
              <AgentAvatar avatar={row.avatar ?? null} name={row.name} color={row.color} size={24} />
              <span>{row.display_name}</span>{row.name === choice && <Check size={14} aria-hidden />}
            </DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu> : selected?.display_name || 'Nueva conversación'}</h2>
        <p>{agentUnavailable ? 'El agente elegido no está disponible con tu cuenta.' : 'Escribe un mensaje para empezar.'}</p>
      </div>
      {!scope && choice && <ChatDraftDestinations key={choice} agent={choice} disabled={preparationControlsLocked || dictating} />}
      {scope ? <ChatPaneComposer scope={scope} editorRef={editor} add={undefined} mobile={narrow}
        initialControl={initialControl} initialPlusSection={initialPlusSection}
        preparedConfiguration={preparedConfiguration} onChooseAgent={onChooseAgent} /> :
        <ChatComposerView scopeKey="new-chat-welcome" editorRef={editor} mobile={narrow} keepMobileToolbar draft={preview} setDraft={slash.onDraftChange}
          menu={slash.menu} onEditorKeyDown={slash.onKeyDown} onEditorSelect={slash.onEditorSelect}
          send={() => void prepare('send')} canCompose={Boolean(choice && !unreadPreparedDraft)}
          disconnected={!connected} dictating={dictating} canSend={Boolean(connected && choice && (preview.trim() || files.length) && !dictating && !waiting && !notice &&
            !modelRejected && !accountChoiceUnverified && !unsupportedDraftCommand)}
          hasAttachments={files.length > 0} preparingAttachments={uploading}
          disabledReason={notice ? 'Comprueba la preparación antes de enviar.' : !connected ? disconnectedDraft : unsupportedDraftCommand ? (files.length ? 'Quita los adjuntos para ejecutar un comando.'
            : readingCommands ? 'Consultando comandos…' : 'Elige un comando disponible.') : undefined}
          placeholder="Escribe un mensaje…" sending={waiting}
          add={<ChatComposerPlusMenu available={!preparationControlsLocked && !dictating} uploading={uploading}
            onFiles={add => void attach(add)} draftCapability={section => void prepare('add', undefined, false, section)} />}
          onDropFiles={!preparationControlsLocked ? dropped => void attach(dropped) : undefined}
          onPaste={event => {
            const pasted = Array.from(event.clipboardData.files);
            if (!pasted.length || preparationControlsLocked) return;
            event.preventDefault();
            void attach(pasted);
          }}
          attachmentPreview={<ChatComposerAttachmentList files={files} locked={() => waiting || Boolean(notice)} onRemove={id => {
            if (!welcomeDraftKey) return;
            const latest = readAvailableChatDraft(welcomeDraftKey);
            if (!latest || !sameDraftAttachments(latest.files, files)) {
              setAttachmentNotice(attachmentReadNotice);
              return;
            }
            const remaining = latest.files.filter(file => file.id !== id);
            if (writeChatDraft(welcomeDraftKey, { ...latest, files: remaining })) {
              setFiles(remaining);
              setAttachmentNotice(current => current === attachmentReadNotice ? undefined : current);
            }
          }} />}
          permissions={<button type="button" className="btn btn--ghost btn--icon" aria-label="Permisos"
            disabled={preparationControlsLocked || modelRejected || dictating} onClick={() => void prepare('permissions')}><ShieldCheck size={16} aria-hidden="true" /></button>}
          model={<ChatDraftModelPicker key={choice} {...modelCatalog} agent={choice} model={stagedModel}
            account={stagedAccount} disabled={preparationControlsLocked}
            onChoose={id => chooseDraftModel(id ? { agent: choice, id,
              account: id.split('/')[0] === effectiveDraftModel?.split('/')[0] ? stagedAccount : undefined } : undefined)}
            onAccount={account => {
              if (effectiveDraftModel) chooseDraftModel(!account && selection?.implicit ? undefined : {
                agent: choice, id: effectiveDraftModel, account, implicit: !selection || selection.implicit ? true : undefined,
              });
            }} />}
          reasoning={effectiveDraftModel && effortLevels && effortLevels.length > 0 && <ChatDraftEffortPicker key={effectiveDraftModel}
            levels={effortLevels} initial={effortOptions?.thinkingDefault}
            value={stagedThinking?.model === effectiveDraftModel ? stagedThinking?.level : undefined} disabled={preparationControlsLocked}
            onChoose={level => chooseDraftThinking(level ? { agent: choice, model: effectiveDraftModel, level } : undefined)} />}
          microphone={userId && choice && <ComposerMicrophone nativePicker actorId={userId} generation={generation}
            conversationId={null} draftAgent={choice} draftRouteAgent={nativeAgent}
            canDictate={connected && !preparationControlsLocked} ownsPresentation={() => voiceOwner.current === choice && !preparation.current}
            onDictationPhase={phase => setVoice({ agent: choice, phase })}
            onStart={() => {
              const input = editor.current;
              dictationSelection.current = input ? { start: input.selectionStart, end: input.selectionEnd, value: input.value } : null;
              input?.focus({ preventScroll: true });
            }}
            onFinal={text => {
              if (voiceOwner.current !== choice || useAuthStore.getState().sessionGeneration !== generation) return;
              const input = editor.current;
              const value = previewText.current;
              const position = input?.value === value ? { start: input.selectionStart, end: input.selectionEnd } : { start: value.length, end: value.length };
              const insertion = placeComposerDictation(text, dictationSelection.current, { ...position, value }, true);
              dictationSelection.current = null;
              if (!insertion.changed) return;
              dictationCaret.current = { value: insertion.value, caret: insertion.caret };
              updatePreview(insertion.value);
            }} />}
          notices={<>{waiting && <p role="status">Preparando conversación…</p>}
            {!connected && !notice && <p role="status">{disconnectedDraft}</p>}
            {storageFailed && <p role="alert">No se pudo guardar el borrador para preparar la sesión. Vuelve a intentarlo.</p>}
            {draftWriteFailed && <p role="alert">El navegador no pudo guardar los cambios del borrador.{' '}
              <button type="button" className="btn" onClick={() => {
                if (persistPreview(previewText.current)) editor.current?.focus({ preventScroll: true });
              }}>Reintentar guardado</button></p>}
            {attachmentNotice && <p role="alert">{attachmentNotice}</p>}{notice ? <p role="alert">{notice} <button type="button" className="btn"
            aria-disabled={waiting} onClick={() => {
              if (waiting) return;
              if (rejectedDraftRecovery) recoverRejectedDraft();
              else void prepare(composerControl(attempt?.control ?? 'editor') ?? 'editor', preparationAbsent ? undefined : 'observe');
            }}>
            {rejectedDraftRecovery ? 'Recuperar borrador' : preparationAbsent ? 'Preparar esta conversación' : 'Volver a comprobar'}
          </button>{!rejectedDraftRecovery && thinkingUnconfirmed && <button type="button" className="btn" aria-disabled={waiting}
            onClick={() => { if (!waiting) void prepare('editor', 'observe', true); }}>
            Abrir borrador</button>}</p> : modelRejected ? <p role="alert">El modelo elegido ya no está disponible para este agente. Elige otro modelo.</p>
            : commandDraft && commandsHere && !commandsHere.commands ? <p role="status">
            No se pudieron consultar los comandos de este agente. <button type="button" className="btn"
              onClick={() => {
                editor.current?.focus({ preventScroll: true });
                setCommandCatalog(undefined);
              }}>Volver a comprobar</button></p> : undefined}</>} />}
      {(recents.length > 0 || offerSuggestions) && <div className="chat-new-session__secondary" data-faded={fadeRecents || undefined}
        aria-hidden={fadeRecents || undefined} inert={fadeRecents}>
        <div className="chat-new-session__secondary-inner">
          {recents.length ? <div className="chat-new-session__recents">
            <h3>Chats recientes</h3>
            {recents.map(row => <button key={row.id} type="button" onClick={() => onCreated(row.id)}>
              <span>{stripInternalRuntimeContext(row.first_message) || 'Conversación'}</span>
              <time dateTime={row.updated_at}>{formatRecentTime(row.updated_at)}</time>
            </button>)}
          </div> : <div className="chat-new-session__suggestions" role="group" aria-label="Sugerencias para empezar">
            {welcomePrompts.map(prompt => <button key={prompt} type="button" className="btn"
              disabled={preparationControlsLocked || modelRejected || uploading || dictating || !connected}
              onClick={() => { updatePreview(prompt); void prepare('send'); }}>{prompt}</button>)}
          </div>}
        </div>
      </div>}
    </div>
  </section>;
}
