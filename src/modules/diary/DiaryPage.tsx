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

import { useState, useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { useIsMobile } from '@/hooks/use-media-query';
import { useBackGuard } from '@/hooks/use-back-guard';
import { SplitPane } from '@/components/shared/SplitPane';
import { DiaryTimeline } from './DiaryTimeline';
import { DiaryEditor } from './DiaryEditor';
import { useDiary } from './hooks/use-diary';
import { BookOpen } from 'lucide-react';
import { EmptyState } from '@/components/shared/EmptyState';
import { useI18n } from '@/i18n';

import { api } from '@/services/api';
import { useAuthStore } from '@/stores/auth.store';
import { toast } from 'sonner';
import type { DiaryEntry } from './types';

export function Component() {
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [linkedEntry, setLinkedEntry] = useState<DiaryEntry | null>(null);
  const isMobile = useIsMobile();

  const { entries, loading, error, fetchEntries, updateEntry, openToday } = useDiary({ search: search || undefined });

  // Mobile back button closes the entry editor overlay instead of exiting the module
  useBackGuard(!!selectedId, () => setSelectedId(null), isMobile);

  // Handle ?id=diaryId or ?date=YYYY-MM-DD from URL (e.g. from search deep-links)
  useEffect(() => {
    const targetId = searchParams.get('id');
    const targetDate = searchParams.get('date');
    if (!targetId && targetDate) {
      const entry = entries.find(e => e.entry_date === targetDate);
      if (entry) setSelectedId(entry.id);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams, entries]);

  const linkedEntryId = searchParams.get('id');
  const generation = useAuthStore(state => state.sessionGeneration);
  useEffect(() => {
    if (!linkedEntryId) return;
    const request = new AbortController();
    const current = () => !request.signal.aborted && useAuthStore.getState().sessionGeneration === generation;
    const clearEntryLink = () => setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      next.delete('id');
      next.delete('date');
      return next;
    }, { replace: true });
    void Promise.resolve().then(async () => {
      if (!current()) return;
      setSelectedId(null);
      setLinkedEntry(null);
      const { data } = await api.get<{ data: DiaryEntry }>(
        `/diary/${encodeURIComponent(linkedEntryId)}`, undefined, { signal: request.signal },
      );
      if (!current()) return;
      if (data?.id !== linkedEntryId) throw new Error('La lectura devolvió otra entrada de Diario.');
      // Commit the list URL before the mobile editor adds its back entry.
      clearEntryLink();
      setLinkedEntry(data);
      setSelectedId(data.id);
    }).catch(() => {
      if (!current()) return;
      toast.error('La entrada del diario ya no está disponible.');
      clearEntryLink();
    });
    return () => request.abort();
  }, [generation, linkedEntryId, setSearchParams]);

  const selectedEntry = entries.find(e => e.id === selectedId)
    ?? (linkedEntry?.id === selectedId ? linkedEntry : null);
  const saveEntry = async (id: string, changes: Partial<DiaryEntry>) => {
    const updated = await updateEntry(id, changes);
    if (linkedEntry?.id === updated.id) setLinkedEntry(updated);
    return updated;
  };

  const handleCreateToday = useCallback(async () => {
    const entry = await openToday();
    setSelectedId(entry.id);
  }, [openToday]);

  const handleSelect = (id: string) => {
    setSelectedId(id);
  };

  // Mobile: push navigation
  if (isMobile) {
    if (selectedEntry) {
      return (
        <div style={{ height: '100%' }}>
          <DiaryEditor
            entry={selectedEntry}
            onUpdate={saveEntry}
            onBack={() => setSelectedId(null)}
          />
        </div>
      );
    }
    return (
      <div style={{ height: '100%' }}>
        <DiaryTimeline
          entries={entries}
          loading={loading}
          error={error}
          selectedId={selectedId}
          onSelect={handleSelect}
          onCreateToday={handleCreateToday}
          search={search}
          onSearchChange={setSearch}
          onRetry={fetchEntries}
        />
      </div>
    );
  }

  // Desktop: SplitPane
  return (
    <SplitPane defaultSizes={[25, 75]} minSizes={[200, 400]} id="diary-split">
      <DiaryTimeline
        entries={entries}
        loading={loading}
        error={error}
        selectedId={selectedId}
        onSelect={handleSelect}
        onCreateToday={handleCreateToday}
        search={search}
        onSearchChange={setSearch}
        onRetry={fetchEntries}
      />
      {selectedEntry ? (
        <DiaryEditor
          entry={selectedEntry}
          onUpdate={saveEntry}
        />
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', background: 'var(--bg)' }}>
          <EmptyState
            icon={BookOpen}
            title={t('diary.selectEntry')}
            description={t('diary.emptyDescription')}
            actions={[{ label: `+ ${t('diary.writeToday')}`, onClick: handleCreateToday, variant: 'primary' }]}
          />
        </div>
      )}
    </SplitPane>
  );
}
