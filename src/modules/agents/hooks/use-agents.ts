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

import { useState, useEffect, useCallback, useRef } from 'react';
import { api } from '@/services/api';
import type { ManagedAgent } from '../types';

export function useAgents() {
  const [agents, setAgents] = useState<ManagedAgent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const modelUpdates = useRef(new Map<string, { model: string }>());

  const observeModel = useCallback((id: string, model: string) => {
    modelUpdates.current.set(id, { model });
    setAgents(current => current.map(agent => agent.id === id ? { ...agent, model } : agent));
  }, []);

  const load = useCallback(async () => {
    const modelsAtStart = new Map(modelUpdates.current);
    try {
      const res = await api.get<{ data: ManagedAgent[] }>('/managed-agents');
      setAgents(res.data.map(agent => {
        const update = modelUpdates.current.get(agent.id);
        return update && update !== modelsAtStart.get(agent.id) ? { ...agent, model: update.model } : agent;
      }));
      setLoading(false);
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 404) {
        setAgents([]);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load agents');
      }
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const addAgent = (agent: ManagedAgent) => {
    setAgents(prev => prev.some(current => current.id === agent.id)
      ? prev.map(current => current.id === agent.id ? agent : current)
      : [...prev, agent]);
  };

  const refetch = useCallback(() => { load(); }, [load]);

  return { agents, loading, error, addAgent, refetch, observeModel };
}
