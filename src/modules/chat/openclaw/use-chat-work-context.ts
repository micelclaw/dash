/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ChatHost.getWorkContext in chat-send-contract.ts, adapted to Dash.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { useModuleContext } from '@/hooks/use-module-context';
import { useAuthStore } from '@/stores/auth.store';
import { useLocation } from 'react-router';
import type { ChatWorkContext } from './chat-work-context';

let visibleNote: { owner: string; id: string; title: string } | undefined;
let visibleOffice: { owner: string; fileId: string; provider: string; context: ChatWorkContext } | undefined;
const listeners = new Set<() => void>();
const subscribeNote = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshotNote = () => visibleNote;
const snapshotOffice = () => visibleOffice;
function updateNote(value: typeof visibleNote) {
  visibleNote = value;
  for (const listener of listeners) listener();
}

/** Only a mounted Notes editor with an authorized record can publish this context. */
export function publishNoteChatContext(note: { id: string; title: string | null }) {
  const { user, sessionGeneration } = useAuthStore.getState();
  if (!user) return () => {};
  const published = { owner: `${user.id}:${sessionGeneration}`, id: note.id, title: note.title ?? 'Nota' };
  updateNote(published);
  return () => { if (visibleNote === published) updateNote(undefined); };
}

/** Active Office identity is supplied by the authorized host, not URL text alone. */
export function publishOfficeChatContext(input: { fileId: string; provider: string; context: ChatWorkContext }) {
  const { user, sessionGeneration } = useAuthStore.getState();
  if (!user) return () => {};
  const published = { ...input, owner: `${user.id}:${sessionGeneration}` };
  visibleOffice = published;
  for (const listener of listeners) listener();
  return () => {
    if (visibleOffice !== published) return;
    visibleOffice = undefined;
    for (const listener of listeners) listener();
  };
}

export function useChatWorkContext() {
  const context = useModuleContext();
  const location = useLocation();
  const note = useSyncExternalStore(subscribeNote, snapshotNote);
  const office = useSyncExternalStore(subscribeNote, snapshotOffice);
  return useCallback((): ChatWorkContext | undefined => {
    const { user, sessionGeneration } = useAuthStore.getState();
    const active = user && `${user.id}:${sessionGeneration}`;
    const search = new URLSearchParams(location.search);
    if (office && office === visibleOffice && active === office.owner && location.pathname === `/app/${office.provider}` &&
        search.get('file') === office.fileId) return office.context;
    if (!context.moduleId) return undefined;
    if (context.moduleId === 'notes') {
      if (note && note === visibleNote && note.owner === active && search.get('id') === note.id) {
        return { page: 'notes', title: note.title, file: note.id, detail: { itemType: 'note' } };
      }
    }
    const item = context.activeItem;
    const officeType = context.moduleId === 'office' && typeof context.editorContext?.documentType === 'string'
      ? context.editorContext.documentType : undefined;
    return {
      page: context.moduleId,
      ...(item && { title: item.title, file: item.id }),
      ...(item || officeType ? { detail: {
        ...(item ? { itemType: item.type } : {}),
        ...(officeType ? { documentType: officeType } : {}),
      } } : {}),
    };
  }, [context, location.pathname, location.search, note, office]);
}
