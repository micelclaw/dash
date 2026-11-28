/**
 * Copyright (c) 2026 Micelclaw (Víctor García Valdunciel)
 * All rights reserved.
 *
 * This file is part of Micelclaw OS and is proprietary software.
 * Unauthorized copying, modification, distribution, or use of this
 * file, via any medium, is strictly prohibited.
 *
 * See LICENSE in the root of this repository for full terms.
 * https://micelclaw.com
 */

import { useOriginRefresh } from '@/hooks/use-origin-refresh';
import { useState, useEffect, useCallback } from 'react';
import { api, ApiError } from '@/services/api';
import { toast } from 'sonner';
import type { Album } from '@/types/files';
import type { ApiListResponse, ApiResponse } from '@/types/api';

export function useAlbums() {
  const [albums, setAlbums] = useState<Album[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchAlbums = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<ApiListResponse<Album>>('/albums', {
        sort: 'created_at',
        order: 'desc',
      });
      setAlbums(res.data);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Failed to load albums';
      console.error(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchAlbums(); }, [fetchAlbums]);
  useOriginRefresh('files', fetchAlbums);

  const createAlbum = async (name: string, description?: string): Promise<Album> => {
    const res = await api.post<ApiResponse<Album>>('/albums', { name, description });
    setAlbums(prev => [res.data, ...prev]);
    toast('Album created');
    return res.data;
  };

  const deleteAlbum = async (id: string): Promise<void> => {
    const removed = albums.find(a => a.id === id);
    setAlbums(prev => prev.filter(a => a.id !== id));
    try {
      await api.delete(`/albums/${id}`);
      toast('Album deleted');
    } catch {
      if (removed) setAlbums(prev => [removed, ...prev]);
      toast.error('Failed to delete album');
    }
  };

  const addPhotosToAlbum = async (albumId: string, fileIds: string[]) => {
    const { data } = await api.post<ApiResponse<{ added_count: number; photo_count: number }>>(
      `/albums/${albumId}/photos`, { file_ids: fileIds },
    );
    setAlbums(prev => prev.map(a => a.id === albumId ? { ...a, photo_count: data.photo_count } : a));
    if (data.added_count > 0) toast(`${data.added_count} photo${data.added_count === 1 ? '' : 's'} added`);
  };

  const removePhotoFromAlbum = async (albumId: string, fileId: string) => {
    const { data } = await api.delete<ApiResponse<{ photo_count: number; cover_photo_id: string | null }>>(
      `/albums/${albumId}/photos/${fileId}`,
    );
    setAlbums(prev => prev.map(a => a.id === albumId
      ? { ...a, photo_count: data.photo_count, cover_photo_id: data.cover_photo_id } : a));
    toast('Photo removed from album');
  };

  const setAlbumCover = async (albumId: string, photoId: string) => {
    const res = await api.patch<ApiResponse<Album>>(
      `/albums/${albumId}`, { cover_photo_id: photoId, cover_mode: 'custom' },
    );
    setAlbums(prev => prev.map(a => a.id === albumId ? res.data : a));
    toast('Cover updated');
  };

  const updateAlbum = async (albumId: string, data: { name?: string; description?: string }) => {
    const res = await api.patch<ApiResponse<Album>>(`/albums/${albumId}`, data);
    setAlbums(prev => prev.map(a => a.id === albumId ? res.data : a));
    toast('Album updated');
  };

  return {
    albums,
    loading,
    fetchAlbums,
    createAlbum,
    deleteAlbum,
    addPhotosToAlbum,
    removePhotoFromAlbum,
    setAlbumCover,
    updateAlbum,
  };
}
