import { Paperclip, X } from 'lucide-react';
import type { ChatAttachment } from '@/types/chat';

export function ChatComposerAttachmentList({ files, locked, onRemove }: {
  files: readonly ChatAttachment[];
  locked: (id: string) => boolean;
  onRemove: (id: string) => void;
}) {
  if (!files.length) return null;
  return <div className="chat-composer__attachments" aria-label="Archivos adjuntos">
    {files.map(file => <span key={file.id}>
      <Paperclip size={13} aria-hidden="true" />{file.filename}
      <button type="button" aria-label={`Quitar ${file.filename}`} disabled={locked(file.id)}
        onClick={() => onRemove(file.id)}><X size={13} aria-hidden="true" /></button>
    </span>)}
  </div>;
}
