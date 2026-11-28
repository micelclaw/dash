/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · components/chat-message-attachments-solid.tsx and styles/chat/message-layout.css.
 */
import { Download, FileText, Film, Image, Music } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { formatFileSize } from '@/lib/file-utils';
import { ApiError } from '@/services/api';
import { chatFileImageSource, downloadChatArtifact, readChatArtifact, saveChatFileDownload, type ChatFileScope } from '@/services/openclaw-chat-files.service';
import type { MessageAttachment } from './chat-message-attachment-content';

const AttachmentPlayback = lazy(() => import('./chat-attachment-playback').then(module => ({ default: module.ChatAttachmentPlayback })));
const icons = { document: FileText, image: Image, audio: Music, video: Film };
type OpenAttachment = (attachment: MessageAttachment, trigger: HTMLButtonElement) => void;

function AttachmentCard({ item, scope, open }: { item: MessageAttachment; scope?: ChatFileScope; open?: OpenAttachment }) {
  const card = useRef<HTMLDivElement>(null);
  const conversationId = scope?.conversationId;
  const sessionId = scope?.sessionId;
  const { artifactId, kind } = item;
  const [preview, setPreview] = useState<{ image?: string; unavailable?: boolean; downloadable?: boolean }>();
  const transfer = useRef<AbortController | undefined>(undefined);
  const [download, setDownload] = useState<'pending' | 'unavailable' | 'failed'>();
  useEffect(() => () => transfer.current?.abort(), []);
  useEffect(() => {
    if (!conversationId || !sessionId || !artifactId || kind !== 'image' || !card.current) return;
    const controller = new AbortController();
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void readChatArtifact({ conversationId, sessionId }, artifactId, controller.signal).then(file => {
        if (!controller.signal.aborted) setPreview({ image: chatFileImageSource(file), downloadable: file.downloadable });
      }).catch(error => {
        if (!controller.signal.aborted && error instanceof ApiError && [403, 404, 409, 410].includes(error.status ?? 0)) {
          setPreview({ unavailable: true });
        }
      });
    });
    observer.observe(card.current);
    return () => { observer.disconnect(); controller.abort(); };
  }, [artifactId, conversationId, kind, sessionId]);
  async function save() {
    if (!scope || !artifactId || transfer.current) return;
    const controller = new AbortController();
    transfer.current = controller;
    setDownload('pending');
    try {
      const { blob } = await downloadChatArtifact(scope, artifactId, controller.signal);
      saveChatFileDownload(blob, item.name);
      setDownload(undefined);
    } catch (error) {
      if (!controller.signal.aborted) setDownload(error instanceof ApiError && [403, 404, 409, 410].includes(error.status ?? 0)
        ? 'unavailable' : 'failed');
    } finally {
      if (transfer.current === controller) transfer.current = undefined;
    }
  }
  const Icon = icons[kind];
  const unavailable = preview?.unavailable || download === 'unavailable';
  const failure = item.failure || (unavailable ? 'Ya no está disponible' : !artifactId ? 'Vista previa no disponible' : undefined);
  const active = Boolean(scope && artifactId && !failure);
  const playable = active && (kind === 'audio' || kind === 'video');
  const typeLabel = kind === 'document' ? item.name.match(/\.([a-z0-9]{1,8})$/iu)?.[1]?.toUpperCase() ?? 'Archivo'
    : kind === 'audio' ? 'Audio' : kind === 'video' ? 'Vídeo' : 'Imagen';
  const metadata = item.size === undefined ? typeLabel : `${typeLabel} · ${formatFileSize(item.size)}`;
  const title = `Abrir ${item.name} en Archivos`;
  const downloadButton = active && preview?.downloadable !== false && <button type="button"
    aria-label={`Descargar ${item.name}`} disabled={download === 'pending'} onClick={() => void save()}>
    <Download size={14} aria-hidden="true" />
  </button>;
  return <div ref={card} className="chat-message-attachment" data-chat-attachment={kind}
    data-voice-note={item.voiceNote && playable ? '' : undefined}>
    {active && preview?.image && (open
      ? <button className="chat-message-attachment__preview" type="button" tabIndex={-1} aria-label={`Vista previa de ${item.name}`}
        onClick={event => open(item, event.currentTarget)}>
        <img className="chat-message-attachment__image" src={preview.image} alt="" />
      </button> : <img className="chat-message-attachment__image" src={preview.image} alt={item.name} />)}
    {!(item.voiceNote && playable) && <div className="chat-message-attachment__header">
      <span className="chat-message-attachment__icon"><Icon size={17} aria-hidden="true" /></span>
      <span className="chat-message-attachment__identity"><strong title={item.name}>{item.name}</strong>
        <small>{item.failure && <b>No enviado · </b>}{failure ?? metadata}</small></span>
      {active && <span className="chat-message-attachment__actions">
        {downloadButton}
        {open && <button type="button" aria-label={title} onClick={event => open(item, event.currentTarget)}>Abrir</button>}
      </span>}
    </div>}
    {playable && scope && <Suspense fallback={<p className="chat-message-attachment__status" role="status">Preparando reproductor…</p>}>
      <AttachmentPlayback item={item} scope={scope} onUnavailable={() => setPreview({ unavailable: true })}
        fallback={item.voiceNote ? <span className="chat-message-attachment__actions">{downloadButton}</span> : undefined} />
    </Suspense>}
    {download === 'failed' && <p className="chat-message-attachment__status" role="status">No se pudo descargar. Puedes volver a intentarlo.</p>}
  </div>;
}

export function MessageAttachments({ attachments, scope, open }: {
  attachments: readonly MessageAttachment[]; scope?: ChatFileScope & { principal: string }; open?: OpenAttachment;
}) {
  return <div className="chat-message-attachments">
    {attachments.map(item => <AttachmentCard key={JSON.stringify([scope?.principal, scope?.conversationId, scope?.sessionId, item.key])}
      item={item} scope={scope} open={open} />)}
  </div>;
}
