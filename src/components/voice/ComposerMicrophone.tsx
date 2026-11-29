import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type Ref } from 'react';
import { Link, useNavigate } from 'react-router';
import { Mic, SendHorizontal, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { useAuthStore } from '@/stores/auth.store';
import { useChatStore, type ChatSendResult } from '@/stores/chat.store';
import { useWebSocketStore } from '@/stores/websocket.store';
import { nativeManagementHref } from '@/services/native-shell-contract';
import { readVoiceHoldToDictate, readVoiceInput, rememberVoiceHoldToDictate, subscribeVoiceHoldToDictate, voiceInputConstraints } from '@/lib/voice-input';
import { floatToG711Ulaw, RealtimeTalkPcmInputPump } from '@/lib/openclaw-chat/composer-dictation';
import { startTalkTurn } from '@/lib/openclaw-chat/talk-turn';
import { startRealtimeTalk } from '@/lib/openclaw-chat/realtime-talk';
import { VoiceInputPicker } from './VoiceInputPicker';
import { ChatComposerMicrophoneMenu } from './ChatComposerMicrophoneMenu';
import './chat-composer-microphone.css';

export type DictationPhase = 'idle' | 'starting' | 'recording' | 'finishing';
type TalkStatus = 'listening' | 'thinking' | 'synthesizing' | 'speaking';
type Capture = {
  id: string;
  phase: Exclude<DictationPhase, 'idle'>;
  cancel: () => void;
  finish: (sendAfterCommit?: boolean) => void;
};

export type DirectDictationHandle = { finishAndSend: () => void };

const messages: Record<string, string> = {
  'not-configured': 'El perfil de dictado local aún no está preparado.',
  denied: 'Ya no tienes acceso a la sesión de dictado.',
  busy: 'Hay otra captura de dictado en curso.',
  empty: 'No se detectó voz en la grabación.',
  error: 'No se pudo transcribir la grabación.',
};

type MicrophoneProps = {
  actorId: string;
  generation: number;
  conversationId: string | null;
  draftAgent?: string;
  draftRouteAgent?: string;
  onFinal: (text: string) => void;
  onStart: () => void;
  onDictationPhase?: (phase: DictationPhase) => void;
  canDictate: boolean;
  nativeSessionId?: string;
  ownsPresentation?: () => boolean;
  submitTurn?: (text: string) => ChatSendResult;
  onConversationVoice?: () => void;
  nativePicker?: boolean;
  directDictation?: {
    ref: Ref<DirectDictationHandle>;
    onPhase: (phase: DictationPhase) => void;
    onSend: () => void;
  };
};

export function ComposerMicrophone(props: MicrophoneProps) {
  const { actorId, generation, conversationId, nativeSessionId } = props;
  // A retained compositor must release the old microphone even if the new
  // conversation is also editable.
  return <SessionMicrophone key={JSON.stringify([actorId, generation, conversationId, nativeSessionId, props.draftAgent])} {...props} />;
}

function SessionMicrophone({ actorId, generation, conversationId, nativeSessionId, ownsPresentation, submitTurn,
  draftAgent, draftRouteAgent, onFinal, onStart, onDictationPhase, canDictate, onConversationVoice, directDictation, nativePicker }: MicrophoneProps) {
  const [menu, setMenu] = useState(false);
  const subscribeHold = useCallback((notify: () => void) => subscribeVoiceHoldToDictate(actorId, notify), [actorId]);
  const holdEnabled = useSyncExternalStore(subscribeHold, () => readVoiceHoldToDictate(actorId), () => true);
  const [holding, setHolding] = useState(false);
  const navigate = useNavigate();
  const [phase, setPhase] = useState<DictationPhase>('idle');
  const [talkStatus, setTalkStatus] = useState<TalkStatus>();
  const [realtimeStatus, setRealtimeStatus] = useState<'checking' | 'listening' | 'speaking'>();
  const [message, setMessage] = useState<string>();
  const record = useRef<Capture>(undefined);
  const turn = useRef<() => void>(undefined);
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const ignoreClick = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  useImperativeHandle(directDictation?.ref, () => ({ finishAndSend: () => record.current?.finish(true) }), []);
  const change = (next: Capture['phase']) => {
    if (record.current) record.current.phase = next;
    setPhase(next);
    directDictation?.onPhase(next);
    onDictationPhase?.(next);
  };
  const disabled = !canDictate || !(conversationId || draftAgent);
  const ownsConversation = () => useAuthStore.getState().user?.id === actorId
    && useAuthStore.getState().sessionGeneration === generation
    && (ownsPresentation ? ownsPresentation() : useChatStore.getState().activeConversationId === conversationId);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(hold.current);
      record.current?.cancel();
      turn.current?.();
      turn.current = undefined;
    };
  }, []);
  useEffect(() => {
    if (!disabled) return;
    clearTimeout(hold.current);
    record.current?.cancel();
    turn.current?.();
    turn.current = undefined;
    const reset = setTimeout(() => { setHolding(false); setTalkStatus(undefined); setRealtimeStatus(undefined); }, 0);
    return () => clearTimeout(reset);
  }, [disabled]);
  useEffect(() => {
    if (phase === 'idle' && !talkStatus && !realtimeStatus) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (record.current) record.current.cancel();
      else {
        turn.current?.();
        turn.current = undefined;
        setTalkStatus(undefined);
        setRealtimeStatus(undefined);
      }
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [phase, talkStatus, realtimeStatus]);

  // e31bbf0 · ComposerDictationOwner.handleWindowLeave. Permission
  // prompts can blur the window before the microphone has opened.
  useEffect(() => {
    if (phase === 'idle' && !holding) return;
    const leave = (event: Event) => {
      if (event.type === 'visibilitychange' ? document.visibilityState !== 'hidden' : record.current?.phase === 'starting') return;
      clearTimeout(hold.current);
      if (holding) {
        ignoreClick.current = true;
        setHolding(false);
      }
      record.current?.cancel();
    };
    document.addEventListener('visibilitychange', leave);
    window.addEventListener('blur', leave);
    return () => {
      document.removeEventListener('visibilitychange', leave);
      window.removeEventListener('blur', leave);
    };
  }, [holding, phase]);

  const stopTalk = () => {
    record.current?.cancel();
    turn.current?.();
    turn.current = undefined;
    setTalkStatus(undefined);
    setRealtimeStatus(undefined);
  };

  const startRealtime = () => {
    if (record.current || turn.current || disabled || !conversationId || !ownsConversation()) return;
    const { client, status } = useWebSocketStore.getState();
    if (!client || status !== 'connected') {
      setMessage('Espera a que se restablezca la conexión de Chat.');
      return;
    }
    const connected = () => useWebSocketStore.getState().client === client
      && useWebSocketStore.getState().status === 'connected';
    setMenu(false);
    setMessage(undefined);
    let unsubscribe = () => {};
    try {
      const stop = startRealtimeTalk({
        client, conversationId, expectedSessionId: nativeSessionId, device: voiceInputConstraints(readVoiceInput(actorId)),
        current: () => ownsConversation() && connected(),
        status: setRealtimeStatus,
        ended(notice) {
          unsubscribe();
          turn.current = undefined;
          setRealtimeStatus(undefined);
          if (ownsConversation()) setMessage(notice);
        },
      });
      turn.current = stop;
      unsubscribe = useWebSocketStore.subscribe(() => {
        if (!ownsConversation() || !connected()) {
          stop();
          if (ownsConversation()) setMessage('La conexión terminó. Vuelve a abrir la conversación en este hilo.');
        }
      });
    } catch {
      setRealtimeStatus(undefined);
      setMessage('El navegador no pudo preparar el audio en tiempo real.');
    }
  };

  const start = (mode: 'draft' | 'talk') => {
    if (record.current || turn.current || disabled || !ownsConversation() || (!conversationId && (!draftAgent || mode !== 'draft'))) return;
    const { client, status } = useWebSocketStore.getState();
    if (!client || status !== 'connected') {
      setMessage('Espera a que se restablezca la conexión de Chat.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') {
      setMessage('Este navegador no puede grabar para dictado.');
      return;
    }
    // Use the input selected for this gesture, including while admission is pending.
    const input = voiceInputConstraints(readVoiceInput(actorId));
    if (mode === 'draft') onStart();
    else setTalkStatus('listening');
    setMenu(false);
    setMessage(undefined);
    const id = crypto.randomUUID();
    const pump = new RealtimeTalkPcmInputPump();
    let seq = 0;
    let microphone: MediaStream | undefined;
    let context: AudioContext | undefined;
    const mediaLifetime = new AbortController();
    let mediaStarted = false;
    let heardSpeech = false;
    let submitOnFinal = false;
    let silenceSamples = 0;
    let unsubscribeStatus = () => {};
    let unsubscribeResult = () => {};
    const ownsDraft = ownsConversation;
    const current = () => record.current === capture && ownsDraft()
      && useWebSocketStore.getState().client === client && useWebSocketStore.getState().status === 'connected';
    const send = (action: 'start' | 'finish' | 'cancel' | 'audio', data: Record<string, unknown> = {}) =>
      client.send(`voice.dictation.${action}`, { request_id: id, ...data }).accepted;
    const stopMedia = () => {
      mediaLifetime.abort();
      pump.stop();
      microphone?.getTracks().forEach(track => track.stop());
      microphone = undefined;
      void context?.close().catch(() => undefined);
      context = undefined;
    };
    const release = () => {
      clearTimeout(timeout);
      unsubscribeStatus();
      unsubscribeResult();
      stopMedia();
    };
    const settle = (notice?: string, continueTalk = false) => {
      if (record.current !== capture) return;
      record.current = undefined;
      release();
      directDictation?.onPhase('idle');
      onDictationPhase?.('idle');
      if (mounted.current) setPhase('idle');
      if (mounted.current && ownsDraft()) {
        setMessage(notice);
        if (!continueTalk) setTalkStatus(undefined);
      }
    };
    const capture: Capture = {
      id, phase: 'starting',
      cancel: () => {
        if (record.current !== capture) return;
        send('cancel');
        settle();
      },
      finish: (sendAfterCommit = false) => {
        if (!current() || capture.phase !== 'recording') return;
        submitOnFinal = sendAfterCommit;
        stopMedia();
        change('finishing');
        if (!send('finish')) settle('No se pudo finalizar el dictado.');
      },
    };
    record.current = capture;
    change('starting');

    const openInput = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: input });
        if (!current() || capture.phase !== 'starting') {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        microphone = stream;
        for (const track of stream.getAudioTracks()) {
          track.addEventListener('ended', () => {
            if (!current()) return;
            send('cancel');
            settle('Se desconectó la entrada de micrófono. Selecciona otra para volver a empezar.');
          }, { signal: mediaLifetime.signal });
        }
        context = new AudioContext({ sampleRate: 8_000 });
        if (context.sampleRate !== 8_000) throw new Error('Unsupported sample rate');
        await context.resume();
        if (!current() || capture.phase !== 'starting') return;
        pump.start(stream, context, samples => {
          if (!current() || capture.phase !== 'recording') return;
          const bytes = floatToG711Ulaw(samples);
          const audio = btoa(String.fromCharCode(...bytes));
          if (!send('audio', { seq: seq++, audio })) {
            settle('Se interrumpió la conexión durante la captura.');
            return;
          }
          if (mode === 'talk') {
            // The pinned Split Talk transport closes a segment after speech
            // followed by silence. A click can also close the current segment.
            const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
            if (rms >= 0.015) {
              heardSpeech = true;
              silenceSamples = 0;
            } else if (heardSpeech && (silenceSamples += samples.length) >= 8_000) {
              capture.finish();
            }
          }
        });
        change('recording');
      } catch (error) {
        if (!current()) return;
        send('cancel');
        const code = error instanceof DOMException ? error.name : '';
        const reason = code === 'NotAllowedError' ? 'El navegador denegó el permiso del micrófono.'
          : code === 'NotFoundError' || code === 'OverconstrainedError'
            ? 'La entrada de micrófono ya no está disponible. Selecciona otra.'
            : 'No se pudo abrir la entrada de micrófono.';
        settle(reason);
      }
    };
    unsubscribeResult = client.on('voice.dictation.result', ({ data }) => {
      if (!current() || data.request_id !== id || typeof data.state !== 'string') return;
      if (data.state === 'ready' && !mediaStarted) {
        mediaStarted = true;
        void openInput();
      } else if (data.state === 'final' && capture.phase === 'finishing' && typeof data.text === 'string') {
        const text = data.text.trim();
        if (mode === 'draft') {
          settle(text ? undefined : messages.empty);
          if (text) onFinal(data.text);
          if (submitOnFinal && ownsDraft()) directDictation?.onSend();
          return;
        }
        settle(text ? undefined : 'No se detectó voz en la grabación.', Boolean(text));
        if (!text || !conversationId) return;
        const owner = () => ownsDraft() && useWebSocketStore.getState().client === client
          && useWebSocketStore.getState().status === 'connected';
        const retireTurn = () => {
          releaseTurn();
          unlistenConnection();
        };
        const releaseTurn = startTalkTurn(client, conversationId, text, {
          current: owner,
          submit: text => {
            if (submitTurn) return submitTurn(text);
            const chat = useChatStore.getState();
            return chat.streams.has(conversationId) ? { accepted: false, reason: 'streaming' } : chat.sendMessage(text);
          },
          status: setTalkStatus,
          done: notice => {
            if (turn.current !== retireTurn) return;
            unlistenConnection();
            turn.current = undefined;
            setTalkStatus(undefined);
            setMessage(notice);
            if (!notice) start('talk');
          },
        });
        const unlistenConnection = useWebSocketStore.subscribe(() => {
          if (owner() || turn.current !== retireTurn) return;
          retireTurn();
          turn.current = undefined;
          setTalkStatus(undefined);
          if (ownsDraft()) setMessage('La conexión terminó durante el turno de voz.');
        });
        turn.current = retireTurn;
      } else if (Object.hasOwn(messages, data.state)) {
        settle(draftAgent && data.state === 'not-configured'
          ? 'El dictado local aún no está disponible en un borrador nuevo.' : messages[data.state]);
        if (directDictation && data.state === 'not-configured') setMenu(true);
      }
    });
    unsubscribeStatus = useWebSocketStore.subscribe(state => {
      if (state.client !== client || state.status !== 'connected') {
        settle('La conexión terminó durante el dictado.');
      }
    });
    const timeout = setTimeout(() => {
      send('cancel');
      settle('El dictado no terminó a tiempo.');
    }, 95_000);
    const target = conversationId ? { conversation_id: conversationId, ...(nativeSessionId && { expected_native_session_id: nativeSessionId }) }
      : { draft_agent: draftAgent };
    if (!send('start', target)) {
      settle('No se pudo iniciar la conexión de dictado.');
    }
  };

  const stopHold = () => { clearTimeout(hold.current); if (nativePicker) setHolding(false); };
  const beginHold = () => {
    ignoreClick.current = false;
    if (phase !== 'idle' || talkStatus || realtimeStatus || disabled || nativePicker && !holdEnabled) return;
    stopHold();
    if (nativePicker) setHolding(true);
    const connection = useWebSocketStore.getState().connectionGeneration;
    hold.current = setTimeout(() => {
      ignoreClick.current = true;
      if (useWebSocketStore.getState().connectionGeneration !== connection ||
          nativePicker && !readVoiceHoldToDictate(actorId)) {
        stopHold();
        return;
      }
      start('draft');
    }, nativePicker ? 500 : 350);
  };
  const settingsHref = nativeManagementHref({ kind: 'voice-settings', section: 'microphone' });
  const settingsState = conversationId ? { voiceReturn: { conversationId, actorId, generation } }
    : draftAgent ? { voiceReturn: { draft: true, draftRouteAgent, actorId, generation } } : undefined;

  const mic = <Button ref={trigger} variant="ghost" size="icon" type="button"
        aria-label={realtimeStatus ? 'Terminar conversación en tiempo real' : phase === 'recording' ? (talkStatus ? 'Enviar turno de voz' : 'Finalizar dictado')
          : talkStatus ? 'Terminar conversación por turnos' : 'Micrófono'}
        aria-expanded={!nativePicker && phase === 'idle' && !talkStatus && !realtimeStatus ? menu : undefined}
        aria-haspopup={!nativePicker && phase === 'idle' && !talkStatus && !realtimeStatus ? 'dialog' : undefined}
        aria-keyshortcuts={nativePicker || directDictation ? 'Alt+ArrowDown' : undefined}
        title={talkStatus ? 'Conversación por turnos' : phase === 'recording' ? 'Finalizar dictado'
          : directDictation || nativePicker && !holdEnabled ? 'Micrófono · pulsa para dictar'
            : nativePicker ? 'Micrófono · pulsa o mantén pulsado para dictar' : 'Micrófono · mantén pulsado para dictar'}
        aria-busy={phase === 'starting' || phase === 'finishing'}
        disabled={Boolean(directDictation && disabled)}
        className={directDictation ? `chat-send-btn ${phase === 'recording' ? 'chat-send-btn--dictating' : 'chat-send-btn--voice'}`
          : nativePicker ? `chat-talk-control__mic chat-send-btn ${phase === 'recording' ? 'chat-send-btn--dictating' : 'chat-send-btn--voice'}`
            : phase === 'recording' ? 'text-[var(--danger)]' : undefined}
        {...directDictation && { style: { borderRadius: '50%' } }}
        onPointerDown={event => { if (!directDictation && event.button === 0) beginHold(); }}
        onPointerUp={stopHold} onPointerCancel={stopHold} onPointerLeave={stopHold}
        onContextMenu={event => {
          if (nativePicker && (holding || phase !== 'idle')) event.preventDefault();
          if (directDictation && !nativePicker) {
            event.preventDefault();
            if (phase === 'idle') setMenu(true);
          }
        }}
        onKeyDown={event => {
          if (event.key === 'Enter') ignoreClick.current = false;
          if (!directDictation && event.key === ' ' && !event.repeat) beginHold();
          if ((directDictation || nativePicker) && event.altKey && event.key === 'ArrowDown' && phase === 'idle') {
            event.preventDefault();
            setMenu(true);
          }
          if (event.key === 'Escape' && phase !== 'idle') {
            event.preventDefault();
            event.stopPropagation();
            record.current?.cancel();
          }
        }} onKeyUp={stopHold} onBlur={stopHold}
        onClick={() => {
          if (ignoreClick.current) { ignoreClick.current = false; return; }
          if (phase === 'recording') record.current?.finish();
          else if (talkStatus || realtimeStatus) stopTalk();
          else if (directDictation || nativePicker) { if (phase === 'idle') start('draft'); }
          else if (phase !== 'idle') record.current?.cancel();
          else setMenu(value => !value);
        }}>
        {phase === 'recording' && talkStatus ? <SendHorizontal size={16} />
          : phase === 'recording' || talkStatus || realtimeStatus ? <Square size={16} /> : <Mic size={17} />}
      </Button>;

  return <div className={nativePicker ? 'chat-talk-control' : 'relative flex shrink-0 items-center'}
    data-holding={nativePicker && holding || undefined}>
    {nativePicker ? <>
      {mic}
      <ChatComposerMicrophoneMenu open={menu} setOpen={setMenu} actorId={actorId} conversationId={conversationId}
        sessionId={nativeSessionId} draftAgent={draftAgent} disabled={disabled} active={phase !== 'idle' || Boolean(talkStatus || realtimeStatus)}
        holdEnabled={holdEnabled} toggleHold={!directDictation ? () => {
          if (!rememberVoiceHoldToDictate(actorId, !readVoiceHoldToDictate(actorId))) setMessage('El navegador no pudo guardar la preferencia del micrófono.');
        } : undefined}
        dictation={() => start('draft')} talk={!directDictation && conversationId ? () => start('talk') : undefined}
        realtime={!directDictation && conversationId ? startRealtime : undefined} classicVoice={onConversationVoice}
        configure={() => navigate(settingsHref, { state: settingsState })} />
    </> : <Popover open={menu} onOpenChange={setMenu}>
      <PopoverAnchor asChild>{mic}</PopoverAnchor>
      <PopoverContent side="top" align="end" aria-label="Opciones del micrófono" className="w-[min(20rem,calc(100vw-24px))] space-y-3"
        onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => start('draft')}>Dictar al borrador</Button>
        {!directDictation && <>
          <Button variant="ghost" size="sm" disabled={disabled} onClick={() => start('talk')}>Conversación por turnos</Button>
          <Button variant="ghost" size="sm" disabled={disabled} onClick={startRealtime}>En tiempo real</Button>
        </>}
        {disabled && <p className="text-xs text-[var(--text-muted)]">Abre una conversación editable para dictar.</p>}
        <VoiceInputPicker actorId={actorId} />
        {onConversationVoice && <Button variant="ghost" size="sm" onClick={() => { setMenu(false); onConversationVoice(); }}>
          Conversación por voz clásica
        </Button>}
        <Button asChild variant="link" size="sm"><Link to={settingsHref} state={settingsState}>
          Configurar voz
        </Link></Button>
      </PopoverContent>
    </Popover>}
    {talkStatus && phase === 'recording' && <Button type="button" size="icon" variant="ghost"
      aria-label="Terminar conversación por turnos" onClick={stopTalk}><Square size={16} /></Button>}
    {(phase !== 'idle' || talkStatus || realtimeStatus || message) && <span role="status"
      className="pointer-events-none absolute right-0 bottom-full z-10 mb-2 w-max max-w-[min(15rem,80vw)] rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-xs text-[var(--text)]">
      {realtimeStatus === 'checking' ? 'Comprobando el perfil de voz…' : realtimeStatus === 'speaking' ? 'Reproduciendo…'
        : realtimeStatus === 'listening' ? 'Escuchando…'
        : phase === 'starting' ? 'Comprobando micrófono…' : phase === 'recording' ? (talkStatus ? 'Escuchando…' : 'Dictando…')
        : phase === 'finishing' ? 'Transcribiendo…' : talkStatus === 'thinking' ? 'Esperando respuesta…'
          : talkStatus === 'synthesizing' ? 'Preparando audio…' : talkStatus === 'speaking' ? 'Reproduciendo…' : message}
    </span>}
  </div>;
}
