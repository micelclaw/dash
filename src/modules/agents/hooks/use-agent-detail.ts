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
import { useWebSocket } from '@/hooks/use-websocket';
import type { ManagedAgent } from '../types';

export function useAgentDetail(agentId: string | null) {
  const [agent, setAgent] = useState<ManagedAgent | null>(null);
  // Arranca en `true` si ya hay un agente que pedir: el effect que hace el fetch
  // corre DESPUÉS del primer paint, así que con `false` el consumidor pintaba un
  // frame de "Agent not found" al montar el panel (ficha AB8, medido: 1 frame a
  // los 52 ms del click). Con selección previa el hueco lo tapa el agente viejo.
  const [loading, setLoading] = useState(agentId !== null);
  const modelEpoch = useRef(0);
  const observeModel = useCallback((id: string, model: string) => {
    modelEpoch.current++;
    setAgent(current => current?.id === id && current.model !== model ? { ...current, model } : current);
  }, []);

  // `isCancelled` evita la race de StrictMode (doble-invoke): la carga del primer
  // effect (ya cancelado) NO debe pisar el agente que el segundo effect cargó.
  const load = useCallback(async (id: string, isCancelled?: () => boolean) => {
    const modelRead = modelEpoch.current;
    setLoading(true);
    try {
      const res = await api.get<{ data: ManagedAgent }>(`/managed-agents/${id}`);
      if (!isCancelled?.()) setAgent(current => modelRead !== modelEpoch.current && current?.id === id
        ? { ...res.data, model: current.model } : res.data);
    } catch { /* ignore */ }
    finally { if (!isCancelled?.()) setLoading(false); }
  }, []);

  useEffect(() => {
    if (!agentId) { setAgent(null); setLoading(false); return; }
    let cancelled = false;
    void load(agentId, () => cancelled);
    return () => { cancelled = true; };
  }, [agentId, load]);

  // The model event updates the affected field for this mounted agent.
  const modelChangedEvent = useWebSocket('agent.model_changed');
  useEffect(() => {
    if (!modelChangedEvent || !agentId) return;
    const changedId = modelChangedEvent.data?.agent_id as string | undefined;
    const model = modelChangedEvent.data?.model;
    if (changedId === agentId && typeof model === 'string') {
      observeModel(agentId, model);
    }
  }, [modelChangedEvent, agentId, observeModel]);

  const refetch = useCallback(() => {
    if (agentId) load(agentId);
  }, [agentId, load]);

  return { agent, loading, refetch, observeModel };
}

export function useAgentFile(agentId: string | null, filename: string) {
  const [content, setContent] = useState<string | null>(null);
  const [revision, setRevision] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setContent(null);
    setRevision(undefined);
    if (!agentId) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const res = await api.get<{ data: { content: string; revision?: string } }>(
          `/managed-agents/${agentId}/workspace-file?path=${encodeURIComponent(filename)}`
        );
        if (!cancelled) {
          setContent(res.data.content);
          setRevision(res.data.revision);
          setLoading(false);
        }
      } catch {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [agentId, filename]);

  const save = async (newContent: string) => {
    if (!agentId) return;
    const result = await api.put<{ data: { revision?: string } }>(`/managed-agents/${agentId}/workspace-file`, {
      path: filename,
      content: newContent,
      ...(filename === 'USER.md' && revision ? { expected_revision: revision } : {}),
    });
    setContent(newContent);
    setRevision(result.data.revision);
  };

  return { content, loading, save };
}
