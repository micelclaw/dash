/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-transcript-search-state.ts and chat-transcript-search-content.tsx.
 */
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Search, X } from 'lucide-react';

function SearchBar({ query, update, close }: { query: string; update: (value: string) => void; close: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  return <div className="agent-chat__search-bar" role="search" aria-label="Buscar en la conversación"
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    }}>
    <Search size={16} aria-hidden="true" />
    <input type="text" ref={input} aria-label="Buscar en la conversación" placeholder="Buscar en la conversación…"
      value={query} onChange={event => update(event.currentTarget.value)} />
    <button type="button" className="btn btn--ghost" aria-label="Cerrar búsqueda" title="Cerrar búsqueda" onClick={close}>
      <X size={16} aria-hidden="true" />
    </button>
  </div>;
}

export function useChatTranscriptSearch(scope: string | undefined, presented: boolean, focusComposer: () => void) {
  const [value, setValue] = useState<{ scope: string; query: string }>();
  const returnFocus = useRef<HTMLElement | null>(null);
  const currentScope = useRef(scope);
  useLayoutEffect(() => { currentScope.current = scope; }, [scope]);
  const active = value?.scope === scope ? value : undefined;
  if (value && !active) setValue(undefined);
  const close = () => {
    const trigger = returnFocus.current;
    returnFocus.current = null;
    setValue(undefined);
    queueMicrotask(() => {
      if (!scope || currentScope.current !== scope) return;
      if (trigger?.isConnected && !trigger.closest('[hidden], [inert]')) trigger.focus({ preventScroll: true });
      else focusComposer();
    });
  };
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!scope || !presented || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 ||
        event.repeat || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'f') return;
    const apple = /Mac|iPhone|iPad|iPod/u.test(navigator.platform);
    if (apple ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (active) close();
    else {
      returnFocus.current = event.target instanceof HTMLElement ? event.target : null;
      setValue({ scope, query: '' });
    }
  }
  return { query: active?.query, onKeyDown,
    bar: presented && active ? <SearchBar key={active.scope} query={active.query} close={close}
      update={query => setValue({ scope: active.scope, query })} /> : undefined };
}
