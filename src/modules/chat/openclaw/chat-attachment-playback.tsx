/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-audio-player.tsx, chat-video-player.tsx, chat-media-source.ts,
 * and styles/chat/layout.css.
 */
import { Maximize, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { ApiError } from '@/services/api';
import { chatArtifactStreamUrl, downloadChatArtifact, readChatArtifact, readChatArtifactPlayback,
  type ChatFilePreview, type ChatFileScope } from '@/services/openclaw-chat-files.service';
import { decodeChatAudioWaveform, resampleChatAudioWaveform } from './chat-audio-waveform';
import type { MessageAttachment } from './chat-message-attachment-content';
import './chat-attachment-playback.css';

const audioTypes = new Set(['audio/aac', 'audio/flac', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/x-wav', 'audio/opus']);
const videoTypes = new Set(['video/mp4', 'video/ogg', 'video/webm', 'video/quicktime']);
const audioLimit = 8 * 1024 * 1024;
const videoLimit = 32 * 1024 * 1024;
const seekStep = 5;
let playingAudio: HTMLAudioElement | undefined;
const time = (seconds: number) => {
  const value = Math.floor(Number.isFinite(seconds) && seconds > 0 ? seconds : 0);
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
};
type Source = { url: string; blob?: Blob; focus: boolean };
type PlaybackProblem = 'missing' | 'format' | 'oversized' | 'retry';

function stopPlayback(element?: HTMLMediaElement | null) {
  element?.pause();
  if (element && !element.isConnected) {
    element.removeAttribute('src');
    element.load();
  }
}

function AudioPlayer({ source, label, voiceNote, onError }: {
  source: Source; label: string; voiceNote?: true; onError: () => void;
}) {
  const media = useRef<HTMLAudioElement>(null);
  const play = useRef<HTMLButtonElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [position, setPosition] = useState({ now: 0, duration: 0, buffered: 0 });
  const [peaks, setPeaks] = useState<readonly number[]>();
  const [width, setWidth] = useState(0);
  const [retryPlay, setRetryPlay] = useState(false);
  const waveform = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    const element = media.current;
    const target = timeline.current;
    const observer = target && new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    if (observer && target) observer.observe(target);
    if (source.focus) play.current?.focus({ preventScroll: true });
    void element?.play().catch(() => { if (element.isConnected) setRetryPlay(true); });
    return () => {
      observer?.disconnect();
      waveform.current?.abort();
      stopPlayback(element);
      if (playingAudio === element) playingAudio = undefined;
    };
  }, [source.focus]);

  function update(element: HTMLAudioElement) {
    const duration = Number.isFinite(element.duration) ? element.duration : 0;
    const buffered = duration && element.buffered.length ? element.buffered.end(element.buffered.length - 1) / duration : 0;
    setPosition({ now: element.currentTime, duration, buffered: Math.min(1, buffered) });
  }
  function seek(seconds: number) {
    const element = media.current;
    if (!element || !position.duration) return;
    element.currentTime = Math.max(0, Math.min(position.duration, seconds));
    update(element);
  }
  function toggle() {
    const element = media.current;
    if (!element) return;
    if (element.paused) void element.play().catch(() => setRetryPlay(true));
    else element.pause();
  }
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target;
    const slider = target instanceof HTMLInputElement;
    if (target !== event.currentTarget && !slider) return;
    if (!slider && event.key === ' ') {
      event.preventDefault();
      toggle();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' ||
      slider && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      seek((media.current?.currentTime ?? 0) + (event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -seekStep : seekStep));
    }
  }
  const progress = position.duration > 0 ? Math.min(1, position.now / position.duration) : 0;
  const timeLabel = `${time(position.now)} / ${time(position.duration)}`;
  const displayedPeaks = peaks && resampleChatAudioWaveform(peaks, width);
  return <>
    <div className="chat-audio-player" role="group" aria-label={voiceNote ? 'Nota de voz' : label} tabIndex={0} onKeyDown={keyDown}>
      <button type="button" ref={play} className="chat-audio-player__toggle" aria-label={playing ? 'Pausar' : 'Reproducir'} onClick={toggle}>
        {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
      </button>
      <span className="chat-audio-player__time">{timeLabel}</span>
      <div className="chat-audio-player__timeline" ref={timeline}>
        {displayedPeaks && <svg viewBox={`0 0 ${displayedPeaks.length} 24`} preserveAspectRatio="none" aria-hidden="true">
          {displayedPeaks.map((peak, index) => {
            const height = voiceNote ? 6 + peak * 8 : Math.max(2, peak * 20);
            return <rect key={index} className={index / displayedPeaks.length < progress ? 'is-played' : undefined}
              x={index + .25} y={(24 - height) / 2} width=".5" height={height} rx=".25" />;
          })}
        </svg>}
        <input className={displayedPeaks ? 'chat-audio-player__seek chat-audio-player__seek--waveform' : 'chat-audio-player__seek'}
          type="range" min="0" max={position.duration} step=".01" value={Math.min(position.now, position.duration)}
          aria-label="Posición de reproducción" aria-valuetext={timeLabel} disabled={!position.duration}
          style={{ '--chat-audio-progress': `${progress * 100}%`, '--chat-audio-buffered': `${Math.max(progress, position.buffered) * 100}%` } as CSSProperties}
          onChange={event => seek(Number(event.currentTarget.value))} />
      </div>
      <button type="button" className="chat-audio-player__volume" aria-label={muted ? 'Activar sonido' : 'Silenciar'}
        onClick={() => {
          if (media.current) media.current.muted = !media.current.muted;
          setMuted(Boolean(media.current?.muted));
        }}>{muted ? <VolumeX size={17} aria-hidden="true" /> : <Volume2 size={17} aria-hidden="true" />}</button>
    </div>
    <audio className="chat-audio-player__media" ref={media} src={source.url} preload="metadata"
      onLoadedMetadata={event => {
        const element = event.currentTarget;
        update(element);
        if (waveform.current || !source.blob) return;
        const controller = new AbortController();
        waveform.current = controller;
        void decodeChatAudioWaveform(source.blob, element.duration, controller.signal).then(result => {
          if (!controller.signal.aborted) setPeaks(result);
        }).catch(() => { /* retain the native progress track when decoding is unsupported */ });
      }}
      onDurationChange={event => update(event.currentTarget)} onTimeUpdate={event => update(event.currentTarget)}
      onProgress={event => update(event.currentTarget)} onPlay={event => {
        const element = event.currentTarget;
        if (playingAudio !== element) playingAudio?.pause();
        playingAudio = element;
        setPlaying(true);
        setRetryPlay(false);
      }}
      onPause={() => setPlaying(false)} onEnded={event => {
        if (playingAudio === event.currentTarget) playingAudio = undefined;
        setPlaying(false);
      }} onError={onError} />
    {retryPlay && <p className="chat-message-attachment__status" role="status">Pulsa Reproducir para iniciar el audio.</p>}
    {!source.blob && position.duration === 0 && <p className="chat-message-attachment__status" role="status">Preparando reproducción…</p>}
  </>;
}

function VideoPlayer({ source, label, onError }: { source: Source; label: string; onError: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const expand = useRef<HTMLButtonElement>(null);
  const expandedHere = useRef(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const element = video.current;
    if (source.focus) element?.focus({ preventScroll: true });
    void element?.play().catch(() => { /* the browser controls remain available */ });
    const restoreFocus = () => {
      if (expandedHere.current && !document.fullscreenElement) {
        expandedHere.current = false;
        expand.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('fullscreenchange', restoreFocus);
    return () => {
      document.removeEventListener('fullscreenchange', restoreFocus);
      stopPlayback(element);
    };
  }, [source.focus]);
  return <div className="chat-assistant-video-frame">
    <video ref={video} src={source.url} preload="metadata" controls playsInline aria-label={label}
      onLoadedMetadata={() => setReady(true)} onError={onError} />
    {!source.blob && !ready && <span className="chat-message-attachment__status" role="status">Preparando reproducción…</span>}
    {document.fullscreenEnabled && <button type="button" ref={expand} className="chat-video-expand" aria-label={`Ampliar ${label}`}
      onClick={() => {
        expandedHere.current = true;
        void video.current?.requestFullscreen?.().catch(() => { expandedHere.current = false; });
      }}>
      <Maximize size={15} aria-hidden="true" />
    </button>}
  </div>;
}

type PlaybackAttachment = Pick<MessageAttachment, 'name' | 'artifactId' | 'kind' | 'size' | 'playback' | 'voiceNote'>;

export function ChatAttachmentPlayback({ item, scope, knownFile, fallback, onUnavailable }: {
  item: PlaybackAttachment; scope: ChatFileScope; knownFile?: ChatFilePreview; fallback?: ReactNode; onUnavailable: () => void;
}) {
  const [source, setSource] = useState<Source>();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<PlaybackProblem>();
  const transfer = useRef<AbortController | undefined>(undefined);
  const url = useRef<string | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  const isAudio = item.kind === 'audio';
  useEffect(() => () => {
    transfer.current?.abort();
    if (url.current) URL.revokeObjectURL(url.current);
  }, []);

  async function load() {
    if (!item.artifactId || transfer.current) return;
    const controller = new AbortController();
    transfer.current = controller;
    let transcode = item.playback === 'transcode';
    let stream = chatArtifactStreamUrl(scope, item.artifactId, transcode);
    const focusOnPlayback = () => document.activeElement === trigger.current || document.activeElement === document.body;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]);
    setPending(true);
    setProblem(undefined);
    try {
      const limit = isAudio ? audioLimit : videoLimit;
      const canPlay = (mime?: string) => Boolean(mime && (isAudio ? audioTypes : videoTypes).has(mime) &&
        document.createElement(isAudio ? 'audio' : 'video').canPlayType(mime));
      const file = transcode ? undefined : knownFile?.artifact_id === item.artifactId ? knownFile
        : await readChatArtifact(scope, item.artifactId, signal);
      let type = file?.mime_type;
      if (!transcode) {
        if (!file?.downloadable) { setProblem('missing'); return; }
        if (!canPlay(type)) {
          if (!stream || !type?.startsWith(isAudio ? 'audio/' : 'video/')) { setProblem('format'); return; }
          transcode = true;
          stream = chatArtifactStreamUrl(scope, item.artifactId, true);
        }
      }
      let media: Blob;
      if (transcode) {
        if (stream && (file?.size ?? item.size ?? 0) > limit) { setSource({ url: stream, focus: focusOnPlayback() }); return; }
        const { blob, mime } = await readChatArtifactPlayback(scope, item.artifactId,
          AbortSignal.any([controller.signal, AbortSignal.timeout(140_000)]), limit);
        type = mime.split(';')[0]?.trim().toLowerCase();
        if (!canPlay(type)) { setProblem('format'); return; }
        media = blob.slice(0, blob.size, type);
      } else {
        if ((file?.size ?? 0) > limit) {
          if (stream) setSource({ url: stream, focus: focusOnPlayback() });
          else setProblem('oversized');
          return;
        }
        const { blob } = await downloadChatArtifact(scope, item.artifactId, signal, limit);
        media = blob.slice(0, blob.size, type);
      }
      if (!media.size) { setProblem('format'); return; }
      url.current = URL.createObjectURL(media);
      setSource({ url: url.current, blob: media, focus: focusOnPlayback() });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && [403, 404, 409, 410].includes(error.status ?? 0)) onUnavailable();
      else if (error instanceof ApiError && error.status === 415) setProblem('format');
      else if (error instanceof ApiError && error.code === 'BINARY_TOO_LARGE') {
        if (stream) setSource({ url: stream, focus: focusOnPlayback() });
        else setProblem('oversized');
      } else setProblem('retry');
    } finally {
      if (transfer.current === controller) transfer.current = undefined;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  function invalidMedia() {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = undefined;
    setSource(undefined);
    setProblem('format');
  }
  if (source) return isAudio
    ? <AudioPlayer source={source} label={item.name} voiceNote={item.voiceNote} onError={invalidMedia} />
    : <VideoPlayer source={source} label={item.name} onError={invalidMedia} />;
  return <div className={isAudio ? 'chat-audio-player' : 'chat-video-unloaded'}>
    {problem && problem !== 'retry' ? <p className="chat-message-attachment__status" role="status">
      {problem === 'oversized' ? 'El archivo supera el límite de reproducción en el chat. Puedes descargar el original.'
        : problem === 'format' ? 'Este formato no se puede reproducir aquí. Puedes descargar el original.'
        : 'Este adjunto no ofrece reproducción.'}</p>
      : <button type="button" ref={trigger} className={isAudio ? 'chat-audio-player__toggle' : 'chat-video-unloaded__play'}
        aria-disabled={pending} aria-label={`Reproducir ${item.name}`} onClick={() => void load()}>
        <Play size={16} aria-hidden="true" /></button>}
    {pending && <span role="status">Preparando reproducción…</span>}
    {problem === 'retry' && <span role="status">No se pudo cargar. Puedes volver a intentar reproducir.</span>}
    {problem && fallback}
  </div>;
}
