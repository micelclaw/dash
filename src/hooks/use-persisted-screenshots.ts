import { useState, useEffect, useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { chatWorkspaceService, downloadWorkspaceBlob } from '@/services/chat-workspace.service';
import { useAuthStore } from '@/stores/auth.store';
import type { PersistedScreenshot } from '@/modules/chat/components/BrowserSessionView';

const empty: PersistedScreenshot[] = [];
type Gallery = { scope: string; items: PersistedScreenshot[]; selectedId?: string };

export function usePersistedScreenshots(conversationId: string | null) {
  const [gallery, setGallery] = useState<Gallery>();
  const [loading, setLoading] = useState(false); const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const generation = useAuthStore(s => s.sessionGeneration);
  const scope = JSON.stringify([generation, conversationId]);
  const current = gallery?.scope === scope ? gallery : undefined;
  const screenshots = current?.items ?? empty;
  const currentIndex = Math.max(0, screenshots.findIndex(item => item.id === current?.selectedId));
  const epoch = useRef(0); const loaded = useRef(new Map<string, string>());
  useEffect(() => {
    const ticket = ++epoch.current; let active = true;
    loaded.current.clear(); setError(''); setLoading(Boolean(conversationId));
    setGallery(previous => ({ scope, items: empty, selectedId: previous?.scope === scope ? previous.selectedId : undefined }));
    if (!conversationId) return;
    void chatWorkspaceService.screenshots(conversationId).then(items => {
      if (!active || epoch.current !== ticket || useAuthStore.getState().sessionGeneration !== generation) return;
      const matching = items.filter(item => item.conversation_id === conversationId);
      setGallery(previous => ({
        scope, items: matching,
        selectedId: previous?.scope === scope && matching.some(item => item.id === previous.selectedId)
          ? previous.selectedId : matching.at(-1)?.id,
      }));
    }).catch(() => { if (active && epoch.current === ticket) setError('No se pudieron recuperar las capturas.'); })
      .finally(() => { if (active && epoch.current === ticket) setLoading(false); });
    return () => { active = false; epoch.current++; loaded.current.clear(); };
  }, [conversationId, generation, revision, scope]);
  const selected = screenshots[currentIndex];
  useEffect(() => {
    if (!selected || selected.base64) return;
    const ticket = epoch.current; let active = true; const cache = loaded.current.get(selected.id);
    if (cache) {
      setGallery(previous => previous?.scope === scope ? { ...previous,
        items: previous.items.map(item => item.id === selected.id ? { ...item, base64: cache } : item),
      } : previous);
      return;
    }
    setLoading(true); setError('');
    void chatWorkspaceService.screenshot(selected.id).then(async ({ blob }) => {
      if (blob.size > 10 * 1024 * 1024) throw new Error('La captura es demasiado grande');
      const base64 = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1] ?? ''); reader.onerror = reject; reader.readAsDataURL(blob); });
      if (!active || epoch.current !== ticket || useAuthStore.getState().sessionGeneration !== generation) return;
      if (loaded.current.size >= 8) loaded.current.delete(loaded.current.keys().next().value!);
      loaded.current.set(selected.id, base64);
      setGallery(previous => previous?.scope === scope ? { ...previous,
        items: previous.items.map(item => ({ ...item, base64: loaded.current.get(item.id) })),
      } : previous);
    }).catch(() => { if (active && epoch.current === ticket) setError('No se pudo cargar esta captura.'); })
      .finally(() => { if (active && epoch.current === ticket) setLoading(false); });
    return () => { active = false; };
  }, [selected, generation, scope]);
  const refresh = useCallback(() => setRevision(v => v + 1), []);
  const navigate = useCallback((index: number) => setGallery(previous => {
    const item = previous?.scope === scope ? previous.items[index] : undefined;
    return previous && item ? { ...previous, selectedId: item.id } : previous;
  }), [scope]);
  const deleteScreenshot = useCallback(async (id: string) => {
    const ticket = epoch.current;
    try {
      await chatWorkspaceService.removeScreenshot(id);
      if (ticket !== epoch.current) return;
      loaded.current.delete(id);
      setGallery(previous => {
        if (previous?.scope !== scope) return previous;
        const items = previous.items.filter(item => item.id !== id);
        if (previous.selectedId !== id) return { ...previous, items };
        const removedIndex = previous.items.findIndex(item => item.id === id);
        return { ...previous, items, selectedId: items[Math.max(0, removedIndex - 1)]?.id };
      });
    }
    catch { toast.error('No se pudo eliminar la captura.'); }
  }, [scope]);
  const downloadScreenshot = useCallback(async (id: string) => {
    const current = screenshots.find(s => s.id === id); if (!current) return;
    const ticket = epoch.current;
    try { const result = await chatWorkspaceService.screenshot(id); if (ticket === epoch.current && useAuthStore.getState().sessionGeneration === generation) downloadWorkspaceBlob(result.blob, current.filename); }
    catch { toast.error('No se pudo descargar la captura.'); }
  }, [screenshots, generation]);
  return { screenshots, currentIndex, loading, error, navigate, deleteScreenshot, downloadScreenshot, refresh };
}
