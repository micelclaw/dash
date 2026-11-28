import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { usePersistedScreenshots } from '@/hooks/use-persisted-screenshots';
import { useCanvasStore } from '@/stores/canvas.store';
import { BrowserSessionView } from './BrowserSessionView';

export function BrowserCaptureHistory({ chat, readOnly }: { chat: string; readOnly?: boolean }) {
  const sessions = useCanvasStore(state => state.browserSessions);
  const matching = [...sessions.values()].filter(session => session.conversationId === chat);
  const session = matching.find(candidate => candidate.status === 'active') ?? matching.at(-1);
  const saved = usePersistedScreenshots(chat);
  const refresh = saved.refresh;
  const previous = useRef(session?.snapshot);
  useEffect(() => {
    if (session?.snapshot && previous.current !== session.snapshot) {
      previous.current = session.snapshot;
      refresh();
    }
  }, [refresh, session?.snapshot]);

  return <>
    <p className="m-0 px-4 py-3 text-xs text-[var(--text-muted)]">Imágenes guardadas por el agente.</p>
    {saved.error && <div role="alert" className="flex items-center justify-between gap-2 p-3 text-xs">{saved.error}
      <Button size="sm" variant="ghost" onClick={saved.refresh}>Reintentar</Button>
    </div>}
    {saved.loading && <p role="status" className="px-4 pb-3 text-xs text-[var(--text-muted)]">Cargando capturas…</p>}
    <BrowserSessionView session={session ?? { sessionId: 'history', conversationId: chat, currentUrl: null, humanizedAction: null,
      snapshot: null, actions: [], status: 'complete', pagesVisited: 0 }} persistedScreenshots={saved.screenshots}
      currentIndex={saved.currentIndex} onNavigate={saved.navigate} onDelete={readOnly ? undefined : saved.deleteScreenshot} onDownload={saved.downloadScreenshot} />
  </>;
}
