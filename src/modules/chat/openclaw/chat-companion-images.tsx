/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-session-rail-composer.tsx and attachment-api.ts.
 */
import { X } from 'lucide-react';
import { useCallback } from 'react';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { canResizeChatAttachment, resizeChatAttachmentImage } from './chat-attachment-image';

export type CompanionImage = { id: string; file: File; origin: 'paste' | 'file' };
export type CompanionImageLimits = { max_image_bytes: number; max_batch_bytes: number };
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export function reserveCompanionImages(files: readonly File[], stagedBytes: number, limits: CompanionImageLimits) {
  const images: { file: File; bytes: number; index: number }[] = [];
  let total = stagedBytes;
  for (const [index, file] of files.entries()) {
    const bytes = Math.min(file.size, limits.max_image_bytes);
    if (!imageTypes.has(file.type) || bytes <= 0 || file.size > bytes && !canResizeChatAttachment(file) ||
        total + bytes > limits.max_batch_bytes) continue;
    images.push({ file, bytes, index });
    total += bytes;
  }
  return images;
}

export async function prepareCompanionImage({ file, bytes }: ReturnType<typeof reserveCompanionImages>[number],
  signal: AbortSignal) {
  return file.size <= bytes ? file : resizeChatAttachmentImage(file, bytes, signal);
}

export async function encodeCompanionImage({ file, origin }: CompanionImage) {
  const content = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.onload = () => {
      const data = reader.result;
      const separator = typeof data === 'string' ? data.indexOf(',') : -1;
      if (typeof data !== 'string' || separator < 0 || !data.slice(0, separator).endsWith(';base64')) {
        reject(new Error('No se pudo leer la imagen.'));
      } else resolve(data.slice(separator + 1));
    };
    reader.readAsDataURL(file);
  });
  return { mime_type: file.type, file_name: file.name.replace(/[\\/\p{Cc}]/gu, '_').slice(0, 255) || 'imagen', origin, content };
}

function PreviewImage({ file }: { file: File }) {
  const renderImage = useCallback((node: HTMLImageElement | null) => {
    if (!node) return;
    const src = URL.createObjectURL(file);
    node.src = src;
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return <img ref={renderImage} alt={file.name} />;
}

export function CompanionImagePreview({ image, locked, remove }: { image: CompanionImage; locked: boolean; remove: () => void }) {
  return <span className="chat-companion-image">
    <Dialog>
      <DialogTrigger asChild><button type="button" aria-label={`Abrir ${image.file.name}`}><PreviewImage file={image.file} /></button></DialogTrigger>
      <DialogContent className="chat-companion-image__dialog" aria-describedby={undefined}>
        <DialogTitle>{image.file.name}</DialogTitle>
        <PreviewImage file={image.file} />
      </DialogContent>
    </Dialog>
    <button type="button" aria-label={`Quitar ${image.file.name}`} disabled={locked} onClick={remove}><X size={13} aria-hidden="true" /></button>
  </span>;
}
