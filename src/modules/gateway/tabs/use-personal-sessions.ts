import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/services/api';
import { buildSessionsRead, type SessionListResult, type SessionSearchResult, type SessionsView } from '../lib/personal-sessions';
import { useNativeSessionInvalidation } from './useNativeSessionInvalidation';

type Result = { kind: 'list'; value: SessionListResult } | { kind: 'search'; value: SessionSearchResult };
type Receipt = { request: string; scope: string } & ({ result: Result } | { error: true });
type Counts = { active: number; archived: number; all: number };
type CountsReceipt = { scope: string } & ({ data: Counts } | { error: true });

export function usePersonalSessions(identity: string, { status, filter, transcript, offset, agentId, labelFilter, limit, activeMinutes, includeGlobal, includeUnknown }: SessionsView, { editingFilter, showCounts, onRetire }: { editingFilter: boolean; showCounts: boolean; onRetire: () => void }) {
  const [refresh, setRefresh] = useState(0);
  const [receipt, receive] = useState<Receipt>();
  const [counts, setCounts] = useState<CountsReceipt>();
  const refreshView = useCallback(() => setRefresh(current => current + 1), []);
  const invalidate = useCallback(() => {
    receive(undefined);
    setCounts(undefined);
    onRetire();
    refreshView();
  }, [onRetire, refreshView]);
  const suspended = useNativeSessionInvalidation(invalidate);
  const paused = editingFilter || suspended;
  const query = useMemo(() => buildSessionsRead({ status, filter, transcript, offset, agentId, labelFilter, limit, activeMinutes, includeGlobal, includeUnknown }),
    [status, filter, transcript, offset, agentId, labelFilter, limit, activeMinutes, includeGlobal, includeUnknown]);
  const countsQuery = useMemo(() => ({ ...(filter.trim() && { search: filter.trim() }),
    ...(agentId && { agentId }), ...(labelFilter?.trim() && { label: labelFilter.trim() }),
    ...(includeGlobal !== undefined && { includeGlobal }), ...(includeUnknown !== undefined && { includeUnknown }),
  }), [filter, agentId, labelFilter, includeGlobal, includeUnknown]);
  const [countsRetry, setCountsRetry] = useState(0);
  const countsScope = JSON.stringify([identity, countsQuery, refresh, countsRetry]);
  useEffect(() => {
    if (paused || !showCounts) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { data } = await api.post<{ data: Counts }>(
          '/conversations/native-sessions/counts', countsQuery, { signal: controller.signal },
        );
        if (!controller.signal.aborted) setCounts({ scope: countsScope, data });
      } catch {
        if (!controller.signal.aborted) setCounts({ scope: countsScope, error: true });
      }
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [paused, showCounts, countsScope, countsQuery]);
  // Only authoritative data for the current route owner and committed query can render.
  const queryScope = JSON.stringify([identity, query]);
  const request = JSON.stringify([queryScope, refresh]);
  useEffect(() => {
    if (paused) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const timer = window.setTimeout(async () => {
      try {
        const result: Result = query.kind === 'list'
          ? { kind: 'list', value: (await api.post<{ data: SessionListResult }>('/conversations/native-sessions/list', query.body, options)).data }
          : { kind: 'search', value: (await api.post<{ data: SessionSearchResult }>('/conversations/native-sessions/search', query.body, options)).data };
        if (!controller.signal.aborted) receive({ request, scope: queryScope, result });
      } catch {
        if (!controller.signal.aborted) receive({ request, scope: queryScope, error: true });
      }
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [paused, query, queryScope, request]);

  const visible = !paused && receipt?.scope === queryScope
    && (receipt.request === request || 'result' in receipt) ? receipt : undefined;
  const visibleCounts = showCounts && !paused && counts?.scope === countsScope ? counts : undefined;

  return {
    revision: refresh,
    counts: visibleCounts && 'data' in visibleCounts ? visibleCounts.data : undefined,
    countsError: visibleCounts !== undefined && 'error' in visibleCounts,
    refreshCounts: () => setCountsRetry(current => current + 1),
    receipt: visible,
    refreshing: !!visible && visible.request !== request,
    refresh: refreshView,
    suspended,
  };
}
