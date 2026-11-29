/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-send-composer.ts and components/chat-composer-view.tsx.
 */
import { ArrowDown, ArrowUp, Layers, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps } from 'react';
import { toast } from 'sonner';
import { CHAT_DRAFT_CHANGED, chatDraftKey, emptyChatDraft, readAvailableChatDraft, readChatDraft, writeChatDraft,
  type ChatDraft, type ChatDraftReply } from '@/lib/chat-composer-draft';
import { useAuthStore } from '@/stores/auth.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { useChatStore } from '@/stores/chat.store';
import { ComposerMicrophone } from '@/components/voice/ComposerMicrophone';
import { placeComposerDictation } from '@/lib/openclaw-chat/composer-dictation';
import { NativeChatApprovals } from '@/components/openclaw/NativeChatApprovals';
import { useChatWorkspaceStore } from '@/stores/chat-workspace.store';
import { ChatComposerContext } from './chat-composer-context';
import { ChatComposerView } from './chat-composer-view';
import { dispatchNextNativeTurn, nativeChatOutbox, nativeChatQueue, queueNativeTurn, reconcileQueuedNativeTurn,
  observePendingNativeTurn, recoverNativeChatSubmission, submitNativeTurn } from './chat-outbox-owner';
import type { ChatSendMode, ChatSendScope } from './chat-send-contract';
import type { QueuedChatTurn } from './chat-outbox-queue';
import type { ChatWorkContext } from './chat-work-context';
import { useChatWorkContext } from './use-chat-work-context';
import { stageChatAttachments } from './chat-composer-attachments';
import { useChatComposerSlashMenu } from './chat-composer-slash-menu';
import { readNativeChatConfiguration, readOpenClawChatCommands, readPreparedChatConfiguration,
  type NativeChatCommand, type NativeChatComposerSettings, type NativeChatConfiguration, type NativeChatStartup } from '@/services/openclaw-react-chat.service';
import { ChatSessionPicker } from './chat-composer-session-controls';
import { resolveChatModelSpeed } from './chat-model-speed';
import { ChatComposerGoal } from './chat-composer-goal';
import { ChatComposerPlusMenu, type ChatPlusSection } from './chat-composer-plus-menu';
import { ChatComposerAttachmentList } from './chat-composer-attachment-list';
import { ChatAgentMenu } from './chat-agent-menu';
import { executeLocalChatCommand, presentChatCommands, readChatCompanionCommand, readChatStopCommand, readLocalChatCommand } from './chat-command-executor';
import { ChatPendingQueue, projectPendingInputs } from './chat-pending-inputs';
import { findSlashCompletion } from './chat-composer-inline-slash';
import { stageCompanionLaunch } from './chat-companion-drafts';
import { navigateChatInputHistory, readChatInputHistory, recordChatInput, type ChatInputHistoryRound } from './chat-input-history';
import { correlateChatUserContent } from './chat-ledger-user-content';

type Props = Pick<ComponentProps<typeof ChatComposerView>,
  'add' | 'permissions' | 'agent' | 'context' | 'model' | 'reasoning' | 'microphone' | 'editorRef' | 'mobile' | 'readOnly' | 'menu' | 'onEditorKeyDown'> & {
  scope?: ChatSendScope;
  getWorkContext?: () => ChatWorkContext | undefined;
  commands?: readonly NativeChatCommand[];
  composerSettings?: NativeChatComposerSettings;
  agentDisplayName?: string;
  initialControl?: 'add' | 'permissions' | 'model';
  initialPlusSection?: ChatPlusSection;
  preparedConfiguration?: NativeChatConfiguration;
  presented?: boolean;
  nativeHistory?: NativeChatStartup;
  historyReady?: boolean;
  openCompanion?: (launchId: string) => void;
  onChooseAgent?: (nativeId: string) => void;
  openContextDetails?: (trigger: HTMLButtonElement) => void;
};
const emptyQueue: readonly QueuedChatTurn[] = [];

/** e31bbf0 chat-send-support: use the visible quote when the transport has no replyToId. */
function prependReplyQuote(message: string, reply: ChatDraftReply | undefined) {
  if (!reply || /^\s*\//u.test(message)) return message;
  const label = (reply.senderLabel || 'Usuario').replace(/([\\`*_{}[\]()#+\-.!|>])/gu, '\\$1');
  const text = reply.text.trim();
  if (!text.includes('\n')) return `> **${label}:** ${text}\n\n${message}`;
  return `> **${label}:**\n${text.split('\n').map(line => `> ${line}`).join('\n')}\n\n${message}`;
}

function createDraftSnapshotReader(key: string | null) {
  let last = { draft: emptyChatDraft, readable: false };
  let serialized = '';
  return () => {
    const current = readAvailableChatDraft(key);
    if (!current) {
      if (last.readable) last = { ...last, readable: false };
      return last;
    }
    const next = JSON.stringify(current);
    if (!last.readable || next !== serialized) {
      last = { draft: current, readable: true };
      serialized = next;
    }
    return last;
  };
}

function useScopedDraft(key: string | null) {
  const subscribe = useCallback((notify: () => void) => {
    const onChanged = (event: Event) => { if ((event as CustomEvent<string>).detail === key) notify(); };
    window.addEventListener(CHAT_DRAFT_CHANGED, onChanged);
    return () => window.removeEventListener(CHAT_DRAFT_CHANGED, onChanged);
  }, [key]);
  const snapshot = useMemo(() => createDraftSnapshotReader(key), [key]);
  return useSyncExternalStore(subscribe, snapshot);
}

export function ChatPaneComposer({ scope, getWorkContext, commands: nativeCommands, composerSettings, agentDisplayName,
  initialControl, initialPlusSection, preparedConfiguration, presented = true, nativeHistory, historyReady, openCompanion, onChooseAgent, openContextDetails, ...props }: Props) {
  const getDashWorkContext = useChatWorkContext();
  const uploadActive = useRef<AbortController | undefined>(undefined);
  const [uploading, setUploading] = useState(false);
  const user = useAuthStore(state => state.user);
  const generation = useAuthStore(state => state.sessionGeneration);
  const scopedAgent = scope?.initialAgent ?? scope?.sessionKey.split(':')[1];
  const rosterName = useChatStore(state => state.agents.find(agent => agent.name === scopedAgent)?.display_name);
  const agentName = agentDisplayName ?? rosterName;
  const connected = useWebSocketStore(state => state.status === 'connected');
  const allowed = scope && user && scope.principal === `${user.id}:${generation}`;
  const sessionKey = scope?.sessionKey;
  const physicalSession = scope?.sessionId;
  const conversation = scope?.conversationId;
  const principal = scope?.principal;
  const initialAgent = scope?.initialAgent;
  const prepared = Boolean(scope?.initialAgent);
  const settingsKey = allowed ? JSON.stringify([scope.principal, sessionKey, physicalSession, composerSettings?.model]) : undefined;
  const [observedSettings, setObservedSettings] = useState<{ key: string; configuration: NativeChatConfiguration }>();
  const restoredConfiguration = allowed && prepared && preparedConfiguration?.key === sessionKey &&
    preparedConfiguration?.sessionId === physicalSession ? preparedConfiguration : undefined;
  const configuration = (observedSettings?.key === settingsKey ? observedSettings?.configuration : undefined) ?? restoredConfiguration;
  const hasReasoningProfile = composerSettings?.thinkingLevels !== undefined;
  const settingsAlreadyObserved = Boolean(configuration);
  useEffect(() => {
    if (!presented || !connected || !conversation || !physicalSession || !sessionKey || !settingsKey ||
        hasReasoningProfile || settingsAlreadyObserved) return;
    // The startup snapshot may omit the model's controls until catalog metadata arrives.
    // Read the exact session after the transcript and composer can paint.
    const read = new AbortController();
    const timer = window.setTimeout(() => {
      const observe = prepared ? readPreparedChatConfiguration({ sessionKey, sessionId: physicalSession }, read.signal)
        : readNativeChatConfiguration(conversation, { session_key: sessionKey, session_id: physicalSession }, read.signal);
      void observe.then(configuration => {
        if (!read.signal.aborted) setObservedSettings(previous => previous?.key === settingsKey ? previous : { key: settingsKey, configuration });
      }).catch(() => { /* No reasoning options are exposed without an observed profile. */ });
    }, 160);
    return () => { window.clearTimeout(timer); read.abort(); };
  }, [connected, conversation, hasReasoningProfile, physicalSession, prepared, presented, sessionKey, settingsAlreadyObserved, settingsKey]);
  const observeSettings = (configuration: NativeChatConfiguration) => {
    if (settingsKey && configuration.key === sessionKey && configuration.sessionId === physicalSession) {
      setObservedSettings({ key: settingsKey, configuration });
    }
  };
  const effortLevels = configuration ? configuration.thinkingLevels : composerSettings?.thinkingLevels;
  const effortLevel = configuration ? (configuration.thinkingLevel ?? configuration.thinkingDefault) : composerSettings?.thinking;
  const speedCandidate = resolveChatModelSpeed(configuration ?? composerSettings ?? {}, []).visible;
  const draftKey = allowed ? chatDraftKey(user.id, scope.conversationId, '') : null;
  const voiceKey = allowed && scope && presented && !props.readOnly ? JSON.stringify(scope) : null;
  const voiceOwner = useRef<string | null>(null);
  const dictationSelection = useRef<{ start: number; end: number; value: string } | null>(null);
  useLayoutEffect(() => {
    voiceOwner.current = voiceKey;
    return () => { voiceOwner.current = null; dictationSelection.current = null; uploadActive.current?.abort(); };
  }, [voiceKey]);
  const { draft, readable } = useScopedDraft(draftKey);
  const canEditDraft = Boolean(allowed && readable);
  const reply = draft.reply?.sessionId === scope?.sessionId ? draft.reply : undefined;
  useLayoutEffect(() => {
    if (allowed && principal && conversation && sessionKey && physicalSession && presented && connected && !props.readOnly) {
      observePendingNativeTurn({ principal, conversationId: conversation, sessionKey, sessionId: physicalSession, initialAgent });
    }
  }, [allowed, connected, conversation, initialAgent, physicalSession, presented, principal, props.readOnly, sessionKey]);
  const commandKey = allowed && scope && presented && !props.readOnly
    ? JSON.stringify([scope.principal, scope.sessionId, scope.conversationId, scope.sessionKey]) : undefined;
  const [commandIntent, setCommandIntent] = useState<{ key: string }>();
  const [commandCatalog, setCommandCatalog] = useState<{ key: string; commands?: NativeChatCommand[] }>();
  const catalogHere = commandCatalog?.key === commandKey ? commandCatalog : undefined;
  const publishedCommands = nativeCommands ?? catalogHere?.commands;
  const catalogNeeded = !publishedCommands && !prepared && Boolean(commandKey && commandIntent?.key === commandKey);
  useEffect(() => {
    if (!catalogNeeded || !commandKey || !conversation || !sessionKey || !physicalSession || !connected) return;
    const request = new AbortController();
    void readOpenClawChatCommands({ conversationId: conversation, sessionId: physicalSession, sessionKey }, request.signal)
      .then(commands => { if (!request.signal.aborted) setCommandCatalog({ key: commandKey, commands }); })
      .catch(() => { if (!request.signal.aborted) setCommandCatalog({ key: commandKey }); });
    return () => request.abort();
  }, [catalogNeeded, commandIntent, commandKey, connected, conversation, physicalSession, sessionKey]);
  const hasCompanion = Boolean(openCompanion);
  const commands = useMemo(() => presentChatCommands(hasCompanion ? publishedCommands
    : publishedCommands?.filter(command => command.name !== 'btw')), [publishedCommands, hasCompanion]);
  const commandRun = useRef<AbortController | undefined>(undefined);
  const [command, setCommand] = useState<{ key: string; busy?: boolean; title?: string; lines?: string[]; warning?: string }>();
  useLayoutEffect(() => () => {
    if (!commandRun.current) return;
    commandRun.current.abort();
    commandRun.current = undefined;
    setCommand(current => current && current.key === commandKey && current.busy
      ? { key: current.key, warning: 'La lectura del comando se interrumpió. Comprueba el estado de la sesión.' } : current);
  }, [commandKey]);
  const localCommand = !draft.files.length ? readLocalChatCommand(draft.text, commands) : undefined;
  const commandNotice = commandKey && command?.key === commandKey ? command : undefined;
  const inputHistory = useRef<ChatInputHistoryRound | undefined>(undefined);
  const draftWriteFailed = () => toast.error('No se pudo guardar el cambio. El borrador anterior se conserva.', { id: 'chat-draft-storage' });
  const updateStoredDraft = (update: (stored: ChatDraft) => ChatDraft) => {
    if (!draftKey) return;
    const stored = readAvailableChatDraft(draftKey);
    if (!stored) {
      window.dispatchEvent(new CustomEvent(CHAT_DRAFT_CHANGED, { detail: draftKey }));
      return;
    }
    if (!writeChatDraft(draftKey, update(stored))) draftWriteFailed();
  };
  const setDraft = (text: string) => {
    inputHistory.current = undefined;
    updateStoredDraft(stored => ({ ...stored, text }));
  };
  const delivery = useSyncExternalStore(nativeChatOutbox.subscribe, () => allowed ? nativeChatOutbox.snapshot(scope) : undefined);
  const draftNeedsCleanup = (delivery?.state === 'rejected' || delivery?.state === 'admitted' && delivery.terminal) &&
    draft.submission?.id === delivery.item.id &&
    draft.submission.nativeSessionId === scope?.sessionId;
  const queued = useSyncExternalStore(nativeChatQueue.subscribe, () => allowed ? nativeChatQueue.read(scope) : emptyQueue);
  const live = useChatStore(state => scope && state.streams.get(scope.conversationId));
  const activeRun = allowed && scope && live?.nativeSessionId === scope.sessionId ? live.runId : undefined;
  const canStopRun = Boolean(commandKey && activeRun && connected && !live?.cancellationPending);
  const pending = Boolean(activeRun) || Boolean(draft.submission) || delivery?.state === 'waiting-ack' || delivery?.state === 'unconfirmed' ||
    delivery?.state === 'admitted' && !delivery.terminal;
  const canStartTurn = !pending && !commandNotice?.busy;
  const canReadSubagents = localCommand?.name === 'subagents' && !commandNotice?.busy;
  const isStopCommand = readChatStopCommand(draft.text, commands);
  const isCompanionCommand = readChatCompanionCommand(draft.text, commands) !== undefined;
  const canStart = isCompanionCommand || isStopCommand || canReadSubagents || canStartTurn && (!/^\s*\//u.test(draft.text) || localCommand ||
    draft.text.trim() === '/status' && !draft.files.length);
  const holdForRun = Boolean(activeRun || delivery?.state === 'admitted' && !delivery.terminal || queued.length);
  const canQueue = holdForRun && !draft.submission && !/^\s*\//u.test(draft.text);
  const attachFiles = async (files: File[]) => {
    if (!scope || !draftKey || !readable || !presented || props.readOnly || uploadActive.current || !files.length) return;
    const request = new AbortController();
    uploadActive.current = request;
    setUploading(true);
    try {
      const result = await stageChatAttachments(scope, files, request.signal);
      if (!request.signal.aborted && result.failed) toast.error(result.attached ? 'Algunos archivos no se pudieron adjuntar.' : 'No se pudieron adjuntar los archivos.');
    } finally {
      uploadActive.current = undefined;
      setUploading(false);
    }
  };
  const ownsScope = () => {
    const identity = useAuthStore.getState();
    return scope && `${identity.user?.id}:${identity.sessionGeneration}` === scope.principal &&
      !useChatWorkspaceStore.getState().byConversation[scope.conversationId]?.revoked;
  };
  const stopActiveRun = () => Boolean(canStopRun && scope && activeRun && ownsScope() &&
    useChatStore.getState().cancelStream({ conversationId: scope.conversationId, runId: activeRun, nativeSessionId: scope.sessionId }).accepted);
  const runStop = (onDispatched: () => void, invocation = '/stop') => {
    if (!commandKey) return false;
    recordChatInput(commandKey, invocation);
    if (stopActiveRun()) {
      setCommand(undefined);
      onDispatched();
    } else if (!live?.cancellationPending) {
      setCommand({ key: commandKey, warning: 'No hay una ejecución confirmada que se pueda detener en esta sesión.' });
    }
    return true;
  };
  const runCompanion = (question: string, onTransfer: () => void, invocation = '/btw') => {
    if (!scope || !commandKey || !openCompanion || !ownsScope()) return false;
    const launch = stageCompanionLaunch(scope, question);
    if (!launch.id) setCommand({ key: commandKey, warning: launch.warning });
    else {
      recordChatInput(commandKey, invocation);
      setCommand(undefined);
      onTransfer();
      openCompanion(launch.id);
    }
    return true;
  };
  const runLocal = (local: NonNullable<ReturnType<typeof readLocalChatCommand>>, previousText: string, onSuccess: () => void,
    invocation = previousText) => {
    if (!scope || !draftKey || !commandKey || !connected || commandRun.current || !ownsScope() ||
        local.name !== 'subagents' && (!canStartTurn || queued.length) ||
        readChatDraft(draftKey).text !== previousText) return false;
    const request = new AbortController();
    commandRun.current = request;
    recordChatInput(commandKey, invocation);
    setCommand({ key: commandKey, busy: true });
    const isCurrent = () => !request.signal.aborted && commandRun.current === request && ownsScope();
    void executeLocalChatCommand(local, scope, commands ?? [], request.signal).then(result => {
      if (!isCurrent()) return;
      setCommand({ key: commandKey, ...result });
      if (result.configuration) observeSettings(result.configuration);
      if (!result.warning && readChatDraft(draftKey).text === previousText) onSuccess();
    }).catch(() => {
      if (isCurrent()) setCommand({ key: commandKey, warning: 'No se pudo confirmar el comando. Revisa el estado de la sesión antes de repetirlo.' });
    }).finally(() => {
      if (commandRun.current === request) commandRun.current = undefined;
    });
    return true;
  };
  const submit = (mode: ChatSendMode) => {
    if (!scope || !draftKey || !presented || !connected || props.readOnly || uploading || !ownsScope()) return;
    const stored = readAvailableChatDraft(draftKey);
    if (!stored) { toast.error('No se pudo leer el borrador. Vuelve a intentarlo.'); return; }
    const { text, files, reply: currentReply } = stored;
    if (!files.length && !text.trim()) return;
    if (mode === 'send' && readChatStopCommand(text, commands)) { runStop(() => setDraft(''), text); return; }
    const companionQuestion = readChatCompanionCommand(text, commands);
    if (mode === 'send' && companionQuestion !== undefined) { runCompanion(companionQuestion, () => setDraft(''), text); return; }
    const prompt = prependReplyQuote(text, currentReply?.sessionId === scope.sessionId ? currentReply : undefined);
    if (mode === 'queue') {
      if (canQueue && queueNativeTurn(scope, prompt, getWorkContext ?? getDashWorkContext, files)) {
        writeChatDraft(draftKey, { text: '', files: [] });
        if (!pending) dispatchNextNativeTurn(scope, true);
      }
      return;
    }
    if (mode !== 'send') return;
    const local = files.length ? undefined : readLocalChatCommand(text, commands);
    if (/^\s*\//u.test(text) && !local && (text.trim() !== '/status' || files.length)) return;
    if (local) {
      runLocal(local, text, () => setDraft(''));
      return;
    }
    if (!canStartTurn || queued.length) return;
    submitNativeTurn(scope, prompt, getWorkContext ?? getDashWorkContext, { text, files, reply: currentReply });
  };
  const slash = useChatComposerSlashMenu({ commands, draft: draft.text, setDraft, run: () => submit('send'),
    runInline: (invocation, previousText, onSuccess) => {
      if (readChatStopCommand(invocation, commands) && draftKey && readChatDraft(draftKey).text === previousText) return runStop(onSuccess, invocation);
      const question = readChatCompanionCommand(invocation, commands);
      if (question !== undefined && draftKey && readChatDraft(draftKey).text === previousText) return runCompanion(question, onSuccess, invocation);
      const local = readLocalChatCommand(invocation, commands);
      return Boolean(local && runLocal(local, previousText, onSuccess, invocation));
    },
    owner: commandKey, enabled: Boolean(commandKey), thinkingLevels: effortLevels });
  const reason = !canStart && !canQueue && !pending && /^\s*\//u.test(draft.text)
    ? draft.files.length ? 'Quita los archivos adjuntos para ejecutar un comando.'
      : draft.text.trim() === '/' ? 'Elige un comando de la lista.' : 'Este comando no está disponible en esta sesión.'
    : undefined;
  const workSurface = getDashWorkContext();
  const goalRequested = draft.text === '/goal' && Boolean(commands?.some(command => command.name === 'goal' && command.source === 'native'));
  return <ChatComposerView {...props} scopeKey={scope ? JSON.stringify(scope) : 'unbound'}
    draft={draft.text} setDraft={(value, editor) => {
      if (!publishedCommands && !prepared && commandKey && commandIntent?.key !== commandKey &&
        (findSlashCompletion(value, editor.selectionStart) || /^\/\S+\s/u.test(value))) setCommandIntent({ key: commandKey });
      slash.onDraftChange(value, editor);
    }}
    menu={props.menu ?? (goalRequested ? undefined : slash.menu)}
    onEditorSelect={slash.onEditorSelect}
    onEditorKeyDown={event => {
      props.onEditorKeyDown?.(event);
      if (!event.defaultPrevented && !props.menu && !goalRequested) slash.onKeyDown(event);
      if (event.defaultPrevented || props.menu || event.key !== 'ArrowUp' && event.key !== 'ArrowDown' ||
          !scope || !draftKey || !commandKey || !historyReady || nativeHistory?.session_id !== scope.sessionId ||
          nativeHistory.session_key !== scope.sessionKey || !ownsScope()) return;
      const editor = event.currentTarget;
      const before = readAvailableChatDraft(draftKey);
      if (!before || before.submission || before.text !== editor.value) return;
      const result = navigateChatInputHistory(commandKey, before.text, inputHistory.current, {
        key: event.key, selectionStart: editor.selectionStart, selectionEnd: editor.selectionEnd,
        altKey: event.altKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey,
        isComposing: event.nativeEvent.isComposing,
      }, () => {
        const ledger = useChatStore.getState().messages.get(scope.conversationId);
        const { originalUserText } = correlateChatUserContent(scope.conversationId, nativeHistory, ledger);
        return readChatInputHistory(commandKey, nativeHistory.history.messages, originalUserText);
      });
      if (result.value !== undefined && writeChatDraft(draftKey, { ...before, text: result.value })) {
        event.preventDefault();
        slash.dismissDraft(result.value);
        requestAnimationFrame(() => {
          if (document.activeElement === editor && editor.value === result.value) editor.setSelectionRange(result.caret, result.caret);
        });
      }
      inputHistory.current = result.round;
    }}
    placeholder={allowed && agentName ? `Envía un mensaje a ${agentName}` : undefined}
    readOnly={props.readOnly} disconnected={!connected} canCompose={canEditDraft}
    canSend={Boolean(canEditDraft && connected && (isCompanionCommand || isStopCommand || canReadSubagents || canQueue || canStart && !queued.length))} hasAttachments={draft.files.length > 0}
    followUpMode={canQueue ? 'queue' : 'send'}
    reply={reply && <div className="chat-composer__reply" aria-label="Cita para responder">
      <div><strong>En respuesta a {reply.senderLabel}</strong><p>{reply.text}</p></div>
      <button type="button" className="btn btn--ghost btn--icon" aria-label="Quitar cita" disabled={!readable || Boolean(draft.submission)} onClick={() => {
        updateStoredDraft(stored => ({ ...stored, reply: undefined }));
      }}><X size={14} aria-hidden="true" /></button>
    </div>}
    disabledReason={reason} sending={delivery?.state === 'waiting-ack'} preparingAttachments={uploading}
    goal={allowed && scope && <ChatComposerGoal scope={scope} presented={presented} connected={connected} readOnly={props.readOnly}
      canBegin={readable && !pending && !queued.length && !uploading && !commandNotice?.busy}
      creationRequested={goalRequested}
      closeCreation={() => {
        if (!draftKey || readChatDraft(draftKey).text !== '/goal') return;
        setDraft('');
        if (props.editorRef && typeof props.editorRef !== 'function') props.editorRef.current?.focus();
      }}
      getWorkContext={getWorkContext ?? getDashWorkContext} />}
    questionDock={allowed && scope && !scope.initialAgent && presented && connected && <NativeChatApprovals key={JSON.stringify(scope)}
      conversationId={scope.conversationId} readOnly={props.readOnly} />}
    queue={allowed && scope && <>
      {queued.length > 0 && <ChatComposerQueue key={JSON.stringify(scope)} rows={queued} scope={scope}
        canAct={connected && !props.readOnly} canDispatch={!pending} />}
      {nativeHistory?.session_id === scope.sessionId && nativeHistory.session_key === scope.sessionKey &&
        <ChatPendingQueue items={projectPendingInputs(nativeHistory)} />}
    </>}
    permissions={props.permissions ?? (allowed && scope && <ChatSessionPicker kind="permission" scope={scope} readOnly={props.readOnly}
      initiallyOpen={initialControl === 'permissions'} />)}
    agent={props.agent ?? (allowed && scope && <ChatAgentMenu scope={scope} onChooseAgent={props.readOnly ? undefined : onChooseAgent} />)}
    model={props.model ?? (allowed && scope && <ChatSessionPicker kind="model" scope={scope} readOnly={props.readOnly}
      initiallyOpen={initialControl === 'model'} onSettingsObserved={observeSettings}
      observedLabel={configuration?.model ?? composerSettings?.model}
      observedProvider={configuration?.modelProvider ?? composerSettings?.modelProvider}
      observedModelRevision={configuration?.sessionModelRevision} />)}
    reasoning={props.reasoning ?? (allowed && scope && (Boolean(effortLevels?.length) || speedCandidate) &&
      <ChatSessionPicker kind="thinking" scope={scope} readOnly={props.readOnly}
        initiallySpeedOnly={!effortLevels?.length && speedCandidate}
        onSettingsObserved={observeSettings} observedLabel={effortLevels?.find(level => level.id === effortLevel)?.label} />)}
    context={<>
      {props.context ?? (workSurface && <span className="chat-composer-context-label" role="img"
        title={workSurface.title ?? 'Pantalla actual'} aria-label={`Contexto: ${workSurface.title ?? 'pantalla actual'}`}>
        <Layers size={14} aria-hidden="true" /><span>{workSurface.title ?? 'Contexto'}</span>
      </span>)}
      {allowed && scope && <ChatComposerContext scope={scope} settings={composerSettings}
        configuration={configuration} historyRevision={nativeHistory?.history.activeLeafEntryId} presented={presented}
        onOpenContext={openContextDetails} />}
    </>}
    microphone={props.microphone ?? (scope && user && voiceKey && <ComposerMicrophone nativePicker actorId={user.id}
      generation={generation} conversationId={scope.conversationId} nativeSessionId={scope.sessionId}
      canDictate={connected && readable} ownsPresentation={() => voiceOwner.current === voiceKey &&
        !useChatWorkspaceStore.getState().byConversation[scope.conversationId]?.revoked}
      onStart={() => {
        const editor = typeof props.editorRef !== 'function' ? props.editorRef?.current : undefined;
        dictationSelection.current = editor ? { start: editor.selectionStart, end: editor.selectionEnd, value: editor.value } : null;
        editor?.focus({ preventScroll: true });
      }}
      onFinal={text => {
        if (!draftKey || voiceOwner.current !== voiceKey || useAuthStore.getState().sessionGeneration !== generation) return;
        const latest = readAvailableChatDraft(draftKey);
        if (!latest) {
          dictationSelection.current = null;
          draftWriteFailed();
          return;
        }
        const editor = typeof props.editorRef !== 'function' ? props.editorRef?.current : undefined;
        const end = latest.text.length;
        const live = editor?.value === latest.text ? { start: editor.selectionStart, end: editor.selectionEnd } : { start: end, end };
        const insertion = placeComposerDictation(text, dictationSelection.current, { ...live, value: latest.text }, true);
        dictationSelection.current = null;
        if (!insertion.changed) return;
        if (!writeChatDraft(draftKey, { ...latest, text: insertion.value })) { draftWriteFailed(); return; }
        if (!editor) return;
        requestAnimationFrame(() => {
          if (voiceOwner.current !== voiceKey || !editor.isConnected || editor.value !== insertion.value) return;
          editor.focus({ preventScroll: true });
          editor.setSelectionRange(insertion.caret, insertion.caret);
        });
      }} submitTurn={text => {
        const id = submitNativeTurn(scope, text, getWorkContext ?? getDashWorkContext);
        return id ? { accepted: true, conversation_id: scope.conversationId, submission_id: id }
          : { accepted: false, reason: 'send_failed' };
      }} />)}
    add={props.add ?? (scope && <ChatComposerPlusMenu scope={scope} available={canEditDraft && presented && !props.readOnly}
      uploading={uploading} onFiles={files => void attachFiles(files)} initiallyOpen={initialControl === 'add'} initialSection={initialPlusSection} />)}
    onDropFiles={canEditDraft && presented && !props.readOnly ? files => void attachFiles(files) : undefined}
    onPaste={event => {
      const files = Array.from(event.clipboardData.files);
      if (!canEditDraft || props.readOnly || !files.length) return;
      event.preventDefault();
      void attachFiles(files);
    }}
    attachmentPreview={<ChatComposerAttachmentList files={draft.files}
      locked={id => !readable || Boolean(props.readOnly || draft.submission?.files.includes(id))} onRemove={id => {
        updateStoredDraft(stored => ({ ...stored, files: stored.files.filter(item => item.id !== id) }));
      }} />}
    send={submit}
    abort={canStopRun ? stopActiveRun : undefined}
    abortPending={Boolean(activeRun && live?.cancellationPending)}
    runStatusAnnouncement={activeRun ? live?.cancellationPending ? 'Cancelación solicitada' : 'Respuesta en curso' : undefined}
    notices={<>{allowed && presented && !props.readOnly && !readable && <p role="alert">
      No se pudo leer el borrador.{' '}<button className="btn" type="button" onClick={() => {
        const input = typeof props.editorRef !== 'function' ? props.editorRef?.current : undefined;
        window.dispatchEvent(new CustomEvent(CHAT_DRAFT_CHANGED, { detail: draftKey }));
        requestAnimationFrame(() => {
          if (input?.isConnected && !input.disabled && ownsScope()) input.focus({ preventScroll: true });
        });
      }}>Volver a leer borrador</button>
    </p>}{catalogNeeded && draft.text.includes('/') && <p role="status">
      {catalogHere ? <>No se pudo consultar el catálogo de esta sesión.{' '}
        <button className="btn btn--ghost" type="button" onClick={() => {
          if (commandKey) { setCommandCatalog(undefined); setCommandIntent({ key: commandKey }); }
        }}>Reintentar</button></> : 'Consultando los comandos de la sesión…'}
    </p>}{commandNotice && <section className="chat-composer__command-result" role="status">
      {commandNotice.busy && <p>Consultando la sesión…</p>}
      {commandNotice.title && <strong>{commandNotice.title}</strong>}
      {commandNotice.warning && <p>{commandNotice.warning}</p>}
      {!!commandNotice.lines?.length && <ul>{commandNotice.lines.map((line,index) => <li key={index}>{line}</li>)}</ul>}
    </section>}
    {delivery?.state === 'rejected' && delivery.item.goalIssuedAt === undefined && delivery.detail && <p role="alert">{delivery.detail}</p>}
    {scope && (delivery?.state === 'unconfirmed' && delivery.item.goalIssuedAt === undefined || !delivery && draft.submission ||
      delivery?.state === 'admitted' && !delivery.terminal && !activeRun || draftNeedsCleanup) && <div role="status">
      {draftNeedsCleanup ? (delivery?.state === 'rejected' ? 'El envío se rechazó. Falta actualizar el borrador.'
        : 'El envío se confirmó. Falta actualizar el borrador.') :
        delivery?.state === 'admitted' ? 'Gateway admitió el envío. Falta confirmar el resultado.' : 'Aún no se pudo confirmar el envío.'}
      {' '}<button type="button" className="btn" disabled={!connected}
        onClick={() => {
          if (draftNeedsCleanup && typeof props.editorRef !== 'function') props.editorRef?.current?.focus({ preventScroll: true });
          void (draft.submission ? recoverNativeChatSubmission(scope, draft.submission) : nativeChatOutbox.reconcile(scope));
        }}>
        {draftNeedsCleanup ? 'Actualizar borrador' : 'Comprobar el envío'}</button>
    </div>}</>} />;
}

function ChatComposerQueue({ rows, scope, canAct, canDispatch }: {
  rows: readonly QueuedChatTurn[]; scope: ChatSendScope; canAct: boolean; canDispatch: boolean;
}) {
  const [edit, setEdit] = useState<{ id: string; text: string }>();
  const [ownedScope] = useState(() => scope);
  const editedId = edit?.id;
  useEffect(() => () => { if (editedId) nativeChatQueue.endEdit(ownedScope, editedId); }, [editedId, ownedScope]);
  const end = (id: string) => {
    nativeChatQueue.endEdit(scope, id);
    setEdit(undefined);
  };
  return <section aria-label="Cola de mensajes" className="agent-chat__queue">
    <header>Cola de mensajes</header>
    <ol>{rows.map((row, index) => <li key={row.item.id}>
      {edit?.id === row.item.id && row.state !== 'pending' ? <form onSubmit={event => {
        event.preventDefault();
        if (queueNativeTurn(scope, edit.text, undefined, row.item.attachments, edit.id)) end(edit.id);
      }}><textarea aria-label="Editar mensaje en cola" value={edit.text}
        onChange={event => setEdit({ id: row.item.id, text: event.currentTarget.value })} />
        <button type="button" className="btn" onClick={() => end(edit.id)}>Cancelar</button>
        <button type="submit" className="btn" disabled={!canAct || !edit.text.trim() && !row.item.attachments?.length}>Guardar edición</button>
      </form> : <><span className="agent-chat__queue-text">{row.item.text || `${row.requiredAttachmentCount ?? row.item.attachments?.length ?? 0} archivos`}</span>
        {row.workContextUnavailable && <span role="status">No se pudo recuperar el contexto original de este mensaje.</span>}
        {row.attachmentsUnavailable && <span role="status">No se pudieron recuperar todos los archivos adjuntos de este mensaje.</span>}
        <span className="agent-chat__queue-controls">
          {row.state === 'pending' ? <button type="button" className="btn" disabled={!canAct}
            onClick={() => void reconcileQueuedNativeTurn(scope, row.item.id)}>Comprobar envío</button> : <>
            {index === 0 && (row.state === 'held' || canDispatch) && <button type="button" className="btn"
              disabled={!canAct || !canDispatch || row.workContextUnavailable || row.attachmentsUnavailable}
              onClick={() => dispatchNextNativeTurn(scope, true)}>Enviar siguiente</button>}
            <button type="button" className="btn" disabled={!canAct || Boolean(edit)} onClick={() => {
              if (nativeChatQueue.beginEdit(scope, row.item.id)) setEdit({ id: row.item.id, text: row.item.text });
            }}>Editar</button>
            <button type="button" className="btn btn--ghost btn--icon" aria-label={`Subir mensaje ${index + 1}`}
              disabled={!canAct || Boolean(edit) || index === 0 || rows[index - 1]?.state === 'pending'}
              onClick={() => nativeChatQueue.move(scope, row.item.id, -1)}><ArrowUp size={14} aria-hidden="true" /></button>
            <button type="button" className="btn btn--ghost btn--icon" aria-label={`Bajar mensaje ${index + 1}`}
              disabled={!canAct || Boolean(edit) || index === rows.length - 1 || rows[index + 1]?.state === 'pending'}
              onClick={() => nativeChatQueue.move(scope, row.item.id, 1)}><ArrowDown size={14} aria-hidden="true" /></button>
            <button type="button" className="btn" disabled={!canAct} onClick={() => nativeChatQueue.remove(scope, row.item.id)}>Retirar</button>
          </>}
        </span></>}
    </li>)}</ol>
  </section>;
}
