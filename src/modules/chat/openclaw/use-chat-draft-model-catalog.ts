import { useEffect, useState } from 'react';
import { chatModelRef, readNewChatModels, type ChatModelChoice } from '@/services/openclaw-react-chat.service';

export function draftModelRef(choice: ChatModelChoice) {
  return chatModelRef(choice.id, choice.provider);
}

export function useChatDraftModelCatalog(agent: string, authProfileId?: string) {
  const context = JSON.stringify([agent, authProfileId]);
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
      if (!request.signal.aborted) setResult({ context, revision, catalog, failed: catalog.catalogStatus !== 'confirmed' || undefined });
    }).catch(() => {
      if (!request.signal.aborted) setResult(previous => ({
        context, revision, failed: true, catalog: previous?.context === context ? previous.catalog : undefined,
      }));
    });
    return () => request.abort();
  }, [agent, authProfileId, context, revision]);
  const current = result?.context === context ? result : undefined;
  return { catalog: current?.catalog, failed: current?.failed, retry: () => setRevision(value => value + 1) };
}
