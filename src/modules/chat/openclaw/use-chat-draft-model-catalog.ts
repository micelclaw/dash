import { useEffect, useState } from 'react';
import { readNewChatModels, type ChatModelChoice } from '@/services/openclaw-react-chat.service';

export function draftModelRef(choice: ChatModelChoice) {
  return choice.id.startsWith(`${choice.provider}/`) ? choice.id : `${choice.provider}/${choice.id}`;
}

export function useChatDraftModelCatalog(agent: string) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ agent: string; revision: number;
    catalog?: Awaited<ReturnType<typeof readNewChatModels>>; failed?: true }>();
  useEffect(() => {
    if (!agent) return;
    const request = new AbortController();
    void Promise.resolve().then(() => {
      request.signal.throwIfAborted();
      return readNewChatModels(agent, request.signal);
    }).then(catalog => {
      if (!request.signal.aborted) setResult({ agent, revision, catalog });
    }).catch(() => {
      if (!request.signal.aborted) setResult({ agent, revision, failed: true });
    });
    return () => request.abort();
  }, [agent, revision]);
  const current = result?.agent === agent && result.revision === revision ? result : undefined;
  return { catalog: current?.catalog, failed: current?.failed, retry: () => setRevision(value => value + 1) };
}
