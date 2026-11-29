/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ChatHost.getWorkContext in chat-send-contract.ts, adapted to Dash.
 */
import { useCallback } from 'react';
import { useModuleContext } from '@/hooks/use-module-context';
import { useAuthStore } from '@/stores/auth.store';
import { useLocation } from 'react-router';
import type { ChatWorkContext } from './chat-work-context';

let visibleNote: { owner: string; id: string; title: string } | undefined;
type OfficePublication = { fileId: string; provider: string; context: ChatWorkContext | (() => ChatWorkContext) };
let visibleOffice: (OfficePublication & { owner: string }) | undefined;
/** Only a mounted Notes editor with an authorized record can publish this context. */
export function publishNoteChatContext(note: { id: string; title: string | null }) {
  const { user, sessionGeneration } = useAuthStore.getState();
  if (!user) return () => {};
  const published = { owner: `${user.id}:${sessionGeneration}`, id: note.id, title: note.title ?? 'Nota' };
  visibleNote = published;
  return () => { if (visibleNote === published) visibleNote = undefined; };
}

/** Active Office identity is supplied by the authorized host, not URL text alone. */
export function publishOfficeChatContext(input: OfficePublication) {
  const { user, sessionGeneration } = useAuthStore.getState();
  if (!user) return () => {};
  const published = { ...input, owner: `${user.id}:${sessionGeneration}` };
  visibleOffice = published;
  return () => { if (visibleOffice === published) visibleOffice = undefined; };
}

export function useChatWorkContext() {
  const context = useModuleContext();
  const location = useLocation();
  return useCallback((): ChatWorkContext | undefined => {
    const { user, sessionGeneration } = useAuthStore.getState();
    const active = user && `${user.id}:${sessionGeneration}`;
    // Publishers report editor changes outside React. Read the current
    // publication at confirmation, even before another composer render.
    const office = visibleOffice;
    const note = visibleNote;
    const current = window.location;
    const search = new URLSearchParams(current.search);
    if (office && active === office.owner && current.pathname === `/app/${office.provider}` &&
        search.get('file') === office.fileId) return typeof office.context === 'function' ? office.context() : office.context;
    if (current.pathname === '/notes' && note && note.owner === active && search.get('id') === note.id) {
      return { page: 'notes', title: note.title, file: note.id, detail: { itemType: 'note' } };
    }
    // The browser location can change before the router commits a new
    // render. The previous module's context must not cross that boundary.
    if (current.pathname !== location.pathname || current.search !== location.search) return undefined;
    if (!context.moduleId) return undefined;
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
  }, [context, location.pathname, location.search]);
}
