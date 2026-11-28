import { api } from './api';
import type { ChatAttachment } from '@/types/chat';

/** Upload to the same private attachment folder used by the composer. */
export async function uploadChatAttachment(file: File, signal?: AbortSignal): Promise<ChatAttachment> {
  const form = new FormData();
  form.append('file', file);
  // A sent message keeps this file ID. A later draft may attach different
  // bytes under the same filename, including from another browser window.
  form.append('parent_folder', `/chat-attachments/${crypto.randomUUID()}/`);
  const { data } = await api.upload<{ data: ChatAttachment }>('/files/upload', form, 'POST', { signal });
  return { id: data.id, filename: data.filename, mime_type: data.mime_type, size_bytes: data.size_bytes, filepath: data.filepath };
}
