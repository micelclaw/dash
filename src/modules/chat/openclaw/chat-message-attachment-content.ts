/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · lib/chat/message-normalizer{,-attachments}.ts.
 */
import { isChatArtifactId } from '@/lib/openclaw-chat-artifact';

const labels = { image: 'Imagen', audio: 'Audio', video: 'Vídeo', document: 'Archivo' };
const failures = {
  'file-not-found': 'Archivo no encontrado',
  'unsupported-format': 'Formato no compatible',
  'delivery-failed': 'No se pudo entregar',
  'invalid-reference': 'Referencia no válida',
};
const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : undefined;
const kindOf = (value: unknown): value is keyof typeof labels => typeof value === 'string' && Object.hasOwn(labels, value);

export type MessageAttachment = {
  key: string;
  kind: keyof typeof labels;
  name: string;
  artifactId?: string;
  size?: number;
  failure?: string;
  voiceNote?: true;
  playback?: 'transcode';
};

/** The personal artifact reader authorizes the ID. Message URLs and bytes never reach the DOM. */
export function readMessageAttachments(content: unknown): MessageAttachment[] {
  if (!Array.isArray(content)) return [];
  const seen = new Set<string>();
  return content.flatMap((value, index) => {
    const item = record(value);
    if (!item) return [];
    const envelope = item.type === 'attachment' || item.type === 'attachment_error';
    const media = envelope ? record(item.attachment) : item;
    const kind = envelope ? media?.kind : item.type === 'file' ? 'document' : item.type;
    if (!media || !kindOf(kind)) return [];
    const failureCode = item.type === 'attachment_error' ? media.code : undefined;
    const failure = item.type === 'attachment_error'
      ? typeof failureCode === 'string' && Object.hasOwn(failures, failureCode)
        ? failures[failureCode as keyof typeof failures] : 'No se pudo adjuntar'
      : undefined;
    const artifactId = !failure && isChatArtifactId(media.artifactId) ? media.artifactId : undefined;
    // Unmanaged input images are carried separately by the existing Core upload ledger.
    if (!artifactId && !envelope && item.omitted !== true) return [];
    if (artifactId && seen.has(artifactId)) return [];
    if (artifactId) seen.add(artifactId);
    const label = media.label ?? media.fileName ?? media.title;
    const name = (typeof label === 'string' ? label.split(/[\\/]/u).at(-1)?.replace(/[\r\n\t]/gu, ' ').trim().slice(0, 255) : undefined) || labels[kind];
    const bytes = media.sizeBytes ?? (item.omitted === true ? media.bytes : undefined);
    return [{
      key: artifactId ?? `attachment:${index}`, kind, name, artifactId, failure,
      ...(kind === 'audio' && media.isVoiceNote === true && { voiceNote: true }),
      ...((kind === 'audio' || kind === 'video') && media.playback === 'transcode' && { playback: 'transcode' }),
      size: typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : undefined,
    }];
  });
}
