/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-composer-emoji-engine.ts and chat-composer-emoji-state.ts.
 */
import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { EmojiTarget, EmojiTargetResolver } from './chat-composer-emoji-data';

type Catalog = typeof import('./chat-composer-emoji-data');
type Menu = { input: HTMLTextAreaElement; target: EmojiTarget; value: string; options: { name: string; emoji: string }[]; index: number };
let catalog: Catalog | undefined;
let loading: Promise<Catalog> | undefined;

function loadCatalog() {
  return loading ??= import('./chat-composer-emoji-data').then(module => catalog = module, error => {
    loading = undefined;
    throw error;
  });
}

function editable(target: HTMLTextAreaElement) {
  return target.isConnected && !target.closest('[hidden],[inert]') && target.ownerDocument.activeElement === target &&
    !target.disabled && !target.readOnly && target.selectionStart === target.selectionEnd;
}

export function useChatComposerEmoji(editor: RefObject<HTMLTextAreaElement | null>, composing: RefObject<boolean>, enabled: boolean) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const current = useRef<Menu | null>(null);
  const dismissed = useRef<{ value: string; caret: number }>(undefined);
  const resolver = useRef<EmojiTargetResolver>(undefined);
  const pending = useRef<symbol>(undefined);
  const inserting = useRef(false);
  const acceptedEnter = useRef(false);
  const publish = useCallback((next: Menu | null) => {
    if (current.current === next) return;
    current.current = next;
    setMenu(next);
  }, []);
  const close = useCallback(() => {
    pending.current = undefined;
    dismissed.current = undefined;
    acceptedEnter.current = false;
    resolver.current?.reset();
    publish(null);
  }, [publish]);
  const dismiss = useCallback((input: HTMLTextAreaElement) => {
    close();
    dismissed.current = { value: input.value, caret: input.selectionStart };
  }, [close]);

  const refresh = useCallback((input: HTMLTextAreaElement, data: Catalog) => {
    if (!editable(input) || (dismissed.current?.value === input.value && dismissed.current.caret === input.selectionStart)) return;
    const reader = resolver.current ??= new data.EmojiTargetResolver();
    const target = reader.find(input.value, input.selectionStart);
    if (!target) { publish(null); return; }
    const previous = current.current;
    if (previous?.value === input.value && previous.target.start === target.start &&
        previous.target.end === target.end && previous.target.query === target.query) return;
    const options = data.suggestEmoji(target.query).map(name => ({ name, emoji: data.emojiForShortcode(name)! }));
    publish(options.length ? { input, target, value: input.value, options, index: 0 } : null);
  }, [publish]);

  function update(input: HTMLTextAreaElement) {
    if (!enabled || inserting.current || !editable(input)) { publish(null); return; }
    if (dismissed.current?.value === input.value && dismissed.current.caret === input.selectionStart) return;
    dismissed.current = undefined;
    if (catalog) { refresh(input, catalog); return; }
    if (pending.current || !/:[a-z0-9_+-]+$/u.test(input.value.slice(Math.max(0, input.selectionStart - 64), input.selectionStart))) return;
    const request = Symbol('emoji-editor');
    pending.current = request;
    void loadCatalog().then(data => {
      if (pending.current !== request) return;
      pending.current = undefined;
      if (editor.current === input) refresh(input, data);
    }).catch(() => {
      if (pending.current === request) pending.current = undefined;
    });
  }

  const insert = useCallback((input: HTMLTextAreaElement, target: EmojiTarget, emoji: string) => {
    if (!editable(input) || inserting.current) return false;
    const { selectionStart, selectionEnd } = input;
    inserting.current = true;
    close();
    input.setSelectionRange(target.start, target.end);
    let success = false;
    try {
      // Match upstream. The browser records undo and dispatches input to the shared draft owner.
      success = input.ownerDocument.execCommand('insertText', false, emoji);
    } finally {
      inserting.current = false;
      if (!success) input.setSelectionRange(selectionStart, selectionEnd);
    }
    return success;
  }, [close]);

  useLayoutEffect(() => {
    const input = editor.current;
    if (!enabled || !input) { close(); return; }
    const complete = (event: InputEvent) => {
      if (!catalog || !editable(input) || inserting.current || composing.current || event.isComposing || event.inputType !== 'insertText' ||
          event.data !== ':' || !event.cancelable) return;
      const reader = resolver.current ??= new catalog.EmojiTargetResolver();
      const target = reader.find(input.value, input.selectionStart);
      const emoji = target && catalog.emojiForShortcode(target.query);
      if (target && emoji && insert(input, { ...target, end: input.selectionStart }, emoji)) event.preventDefault();
    };
    input.addEventListener('beforeinput', complete);
    return () => {
      input.removeEventListener('beforeinput', complete);
      pending.current = undefined;
      acceptedEnter.current = false;
      resolver.current?.reset();
    };
  }, [close, composing, editor, enabled, insert]);

  function select(index: number) {
    const input = editor.current;
    const open = current.current;
    if (!enabled || !input || !open) return;
    const token = resolver.current?.find(input.value, input.selectionStart);
    const choice = open.options[index];
    if (choice && token?.start === open.target.start && token.query === open.target.query) insert(input, token, choice.emoji);
  }

  function move(index: number) {
    const open = current.current;
    if (open && open.index !== index) publish({ ...open, index });
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && event.repeat && acceptedEnter.current) { event.preventDefault(); return; }
    if (event.key === 'Enter') acceptedEnter.current = false;
    const open = current.current;
    if (!enabled || !open || !editable(event.currentTarget) || event.shiftKey || event.altKey) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss(event.currentTarget); return; }
    if ((event.ctrlKey || event.metaKey) && event.key !== 'Enter') return;
    switch (event.key) {
      case 'ArrowDown': move((open.index + 1) % open.options.length); break;
      case 'ArrowUp': move((open.index + open.options.length - 1) % open.options.length); break;
      case 'Home': move(0); break;
      case 'End': move(open.options.length - 1); break;
      case 'Tab':
      case 'Enter':
        select(open.index);
        acceptedEnter.current = event.key === 'Enter';
        break;
      default: return;
    }
    event.preventDefault();
  }

  function keyUp(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter') acceptedEnter.current = false;
    if (event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End') update(event.currentTarget);
  }

  return { menu: enabled ? menu : null, update, dismiss, close, move, select, keyDown, keyUp };
}
