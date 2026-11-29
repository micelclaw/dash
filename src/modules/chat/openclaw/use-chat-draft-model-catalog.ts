import { useEffect, useState } from 'react';
import { chatModelRef, readNewChatModels, type ChatModelChoice } from '@/services/openclaw-react-chat.service';
import { useWebSocket } from '@/hooks/use-websocket';

export function draftModelRef(choice: ChatModelChoice) {
  return chatModelRef(choice.id, choice.provider);
}

export function useChatDraftModelCatalog(agent: string, authProfileId?: string) {
  const context = JSON.stringify([agent, authProfileId]);
  const membershipChanged = useWebSocket('gateway.conversation_models.changed');
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ context: string; revision: number;
    catalog?: Awaited<ReturnType<typeof readNewChatModels>>; failed?: true }>();
  useEffect(() => {
    if (!agent) return;
    const request = new AbortController();
    void Promise.resolve().then(() => {
      request.signal.throwIfAborted();
      return readNewChatModels(agent, request.signal, authProfileId);
    }).then(catalog => {
      if (!request.signal.aborted) setResult(previous => ({ context, revision,
        catalog: catalog.membershipStatus === 'unavailable' && previous?.context === context && previous.catalog
          ? { ...catalog, members: previous.catalog.members } : catalog,
        failed: catalog.catalogStatus !== 'confirmed' || catalog.membershipStatus === 'unavailable' || undefined,
      }));
    }).catch(() => {
      if (!request.signal.aborted) setResult(previous => ({
        context, revision, failed: true, catalog: previous?.context === context ? previous.catalog : undefined,
      }));
    });
    return () => request.abort();
  }, [agent, authProfileId, context, revision, membershipChanged]);
  const current = result?.context === context ? result : undefined;
  return { catalog: current?.catalog, failed: current?.failed, retry: () => setRevision(value => value + 1) };
}
