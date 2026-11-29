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
import { useEffect, useState, useCallback, useMemo } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useProjectsStore } from '@/stores/projects.store';
import { useWebSocket } from '@/hooks/use-websocket';
import { useIsMobile } from '@/hooks/use-media-query';
import { useBackGuard } from '@/hooks/use-back-guard';
import { BoardHeader } from './components/BoardHeader';
import { SemanticSuggestModal, tableroDescartado } from './components/SemanticSuggestModal';
import { KanbanBoard } from './views/KanbanBoard';
import { ListView } from './views/ListView';
import { TimelineView } from './views/TimelineView';
import { CalendarView } from './views/CalendarView';
import { DashboardView } from './views/DashboardView';
import { CardDetailPanel } from './components/CardDetailPanel';
import { BoardSettings } from './components/BoardSettings';
import { CustomFieldManager } from './components/CustomFieldManager';
import { EntityShareModal } from '@/components/shared/EntityShareModal';
import { ShortcutsOverlay } from './components/ShortcutsOverlay';
import { useKanbanKeyboard } from './hooks/use-kanban-keyboard';
import type { Column } from './types';
import { loadProjectCard } from '@/services/projects.service';
import { useAuthStore } from '@/stores/auth.store';
import { toast } from 'sonner';

export function Component() {
  const { boardId } = useParams<{ boardId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const fetchFullBoard = useProjectsStore((s) => s.fetchFullBoard);
  const activeBoardTitle = useProjectsStore((s) => s.activeBoardTitle);
  const selectCard = useProjectsStore((s) => s.selectCard);
  const activeView = useProjectsStore((s) => s.activeView);
  const boardLoading = useProjectsStore((s) => s.boardLoading);
  const selectedCardId = useProjectsStore((s) => s.selectedCardId);
  const cardDetailOpen = useProjectsStore((s) => s.cardDetailOpen);
  const handleWsEvent = useProjectsStore((s) => s.handleWsEvent);
  const isMobile = useIsMobile();

  // Sugerir el significado de las columnas SOLO si ninguna lo tiene declarado y
  // el usuario no lo pospuso ya para este tablero. Nunca se aplica nada solo.
  const [sugerirSemantica, setSugerirSemantica] = useState(false);
  // Se suscribe a los diccionarios CRUDOS, no a un array derivado: un selector
  // que construye un array nuevo en cada render hace que Zustand re-renderice sin
  // parar. El array se compone con useMemo, ya fuera del store.
  const columnasPorId = useProjectsStore((s) => s.columns);
  const idsDelTablero = useProjectsStore((s) => s.boardColumnIds[boardId ?? '']);
  const columnasDelTablero = useMemo(
    () => (idsDelTablero ?? [])
      .map((cid) => columnasPorId[cid])
      .filter((column): column is Column => column !== undefined),
    [idsDelTablero, columnasPorId],
  );
  useEffect(() => {
    if (!boardId || columnasDelTablero.length === 0) return;
    if (tableroDescartado(boardId)) return;
    if (columnasDelTablero.some((c) => c.status_semantic)) return;
    setSugerirSemantica(true);
  }, [boardId, columnasDelTablero]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fieldsOpen, setFieldsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const toggleShortcuts = useCallback(() => setShortcutsOpen(s => !s), []);
  useKanbanKeyboard(toggleShortcuts);

  // Back jerárquico (móvil): atrás cierra el overlay actual y vuelve al TABLERO en el que
  // estabas, en vez de salir a la elección de tableros. Cada capa se cierra por separado
  // (una pulsación de atrás por overlay). El fix clave es el de la tarjeta (selectCard).
  useBackGuard(cardDetailOpen && !!selectedCardId, () => selectCard(null), isMobile);
  useBackGuard(settingsOpen, () => setSettingsOpen(false), isMobile);
  useBackGuard(fieldsOpen, () => setFieldsOpen(false), isMobile);
  useBackGuard(shareOpen, () => setShareOpen(false), isMobile);
  useBackGuard(shortcutsOpen, () => setShortcutsOpen(false), isMobile);

  useEffect(() => {
    if (boardId) fetchFullBoard(boardId);
  }, [boardId, fetchFullBoard]);

  useOriginRefresh('tasks', () => boardId ? fetchFullBoard(boardId) : undefined);

  // Handle ?card= query param (e.g. from calendar navigation)
  const linkedCardId = searchParams.get('card');
  useEffect(() => {
    if (!boardId || !linkedCardId || boardLoading || useProjectsStore.getState().boardLoading) return;
    const request = new AbortController();
    const generation = useAuthStore.getState().sessionGeneration;
    const current = () => !request.signal.aborted && useAuthStore.getState().sessionGeneration === generation
      && useProjectsStore.getState().activeBoardId === boardId;
    const clearCardLink = () => setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      next.delete('card');
      return next;
    }, { replace: true });
    void loadProjectCard(boardId, linkedCardId, request.signal).then((card) => {
      if (!current()) return;
      useProjectsStore.setState((state) => ({ cards: { ...state.cards, [card.id]: card } }));
      // The mobile overlay adds a history entry. Its parent must be the board
      // without the consumed deep link, so going back cannot reopen the card.
      clearCardLink();
      selectCard(card.id);
    }).catch(() => {
      if (!current()) return;
      toast.error('La tarjeta ya no está disponible.');
      clearCardLink();
    });
    return () => request.abort();
  }, [boardId, linkedCardId, setSearchParams, selectCard, boardLoading]);

  // Listen for kanban WebSocket events
  const wsEvent = useWebSocket('kanban.*');
  useEffect(() => {
    if (wsEvent) handleWsEvent(wsEvent.event, wsEvent.data);
  }, [wsEvent, handleWsEvent]);

  if (boardLoading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <div className="animate-pulse" style={{ padding: 16, borderBottom: '1px solid var(--border)' }}>
          <div style={{ background: 'var(--surface-hover)', height: 20, width: 200, borderRadius: 4 }} />
        </div>
        <div style={{ flex: 1, display: 'flex', gap: 12, padding: 16, overflow: 'hidden' }}>
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="animate-pulse"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
                borderRadius: 8,
                width: 280,
                height: 300,
                flexShrink: 0,
              }}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <BoardHeader
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenShare={() => setShareOpen(true)}
        onOpenFields={() => setFieldsOpen(true)}
      />

      <div style={{ flex: 1, overflow: 'hidden', display: 'flex' }}>
        <div style={{ flex: 1, overflow: 'hidden' }}>
          {activeView === 'board' && <KanbanBoard />}
          {activeView === 'list' && <ListView />}
          {activeView === 'timeline' && <TimelineView />}
          {activeView === 'calendar' && <CalendarView />}
          {activeView === 'dashboard' && <DashboardView />}
        </div>

        {cardDetailOpen && selectedCardId && boardId && (
          <CardDetailPanel
            boardId={boardId}
            cardId={selectedCardId}
            isMobile={isMobile}
          />
        )}
      </div>

      {sugerirSemantica && boardId && (
        <SemanticSuggestModal
          boardId={boardId}
          columnas={columnasDelTablero}
          onClose={() => setSugerirSemantica(false)}
        />
      )}

      {settingsOpen && boardId && (
        <BoardSettings boardId={boardId} onClose={() => setSettingsOpen(false)} />
      )}
      {boardId && (
        <CustomFieldManager boardId={boardId} open={fieldsOpen} onClose={() => setFieldsOpen(false)} />
      )}
      {shareOpen && boardId && (
        <EntityShareModal
          open
          entityType="kanban_board"
          entityId={boardId}
          entityTitle={activeBoardTitle ?? ''}
          onClose={() => setShareOpen(false)}
        />
      )}
      {shortcutsOpen && <ShortcutsOverlay onClose={() => setShortcutsOpen(false)} />}
    </div>
  );
}
