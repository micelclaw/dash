/** Shared Micelclaw Chat attachment upload. The file stays in Core's file domain. */
import { api } from '@/services/api';
import type { ChatAttachment } from '@/types/chat';

export async function uploadChatAttachment(file: File): Promise<ChatAttachment> {
  const form = new FormData();
  form.append('file', file);
  form.append('parent_folder', '/chat-attachments/');
  const response = await api.upload<{ data: ChatAttachment }>('/files/upload', form);
  const { id, filename, mime_type, size_bytes, filepath } = response.data;
  if (typeof id !== 'string' || typeof filename !== 'string' || typeof mime_type !== 'string' ||
    !Number.isFinite(size_bytes) || typeof filepath !== 'string') throw new Error('Respuesta de adjunto incompleta');
  return { id, filename, mime_type, size_bytes, filepath };
}
