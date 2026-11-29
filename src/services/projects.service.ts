import { ApiError, api } from './api';
import type { Card } from '@/modules/projects/types';

export interface DetachedTaskBoard {
  board_id: string;
  connector_id: string;
  remote_collection_id: string;
  remote_deleted: false;
}

export async function detachTaskBoard(boardId: string): Promise<DetachedTaskBoard> {
  const res = await api.post<{ data: DetachedTaskBoard }>(`/projects/boards/${boardId}/detach-sync`);
  return res.data;
}

export async function loadProjectCard(boardId: string, cardId: string, signal?: AbortSignal): Promise<Card> {
  const { data } = await api.get<{ data: Card }>(
    `/projects/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}`, undefined, { signal },
  );
  signal?.throwIfAborted();
  if (typeof data?.id !== 'string' || typeof data.board_id !== 'string' ||
      data.id.toLowerCase() !== cardId.toLowerCase() || data.board_id.toLowerCase() !== boardId.toLowerCase()) {
    throw new ApiError('PROJECT_CARD_TARGET_CHANGED', 'La lectura devolvió otra tarjeta o tablero.');
  }
  return data;
}
