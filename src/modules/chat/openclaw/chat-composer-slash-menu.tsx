/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-composer-slash-menu, chat-composer-slash-menu-state and options.
 */
import { BookOpen, Brain, ChartNoAxesColumn, Folder, LoaderCircle, MessageCircle, Monitor, Plus, RotateCcw, Square, Terminal, Trash2, Zap } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { NativeChatCommand } from '@/services/openclaw-react-chat.service';
import { canSelectChatCommand, readChatCompanionCommand, readChatStopCommand, readLocalChatCommand } from './chat-command-executor';
import { editInlineSlash, findSlashCompletion, readDirectInlineArgument, type SlashRange } from './chat-composer-inline-slash';

const categories = { session: 'Sesión', model: 'Modelo', tools: 'Herramientas', agents: 'Agentes', skills: 'Apps' };
type Category = keyof typeof categories;
const categoryOrder = Object.keys(categories) as Category[];
const sessionOrder = ['stop', 'reset', 'new', 'compact', 'name', 'clear', 'session'];
const sessionRanks = new Map(sessionOrder.map((name, index) => [name, index]));
const icons: Readonly<Record<string, typeof Terminal>> = {
  stop: Square, reset: RotateCcw, new: Plus, compact: LoaderCircle, clear: Trash2,
  help: BookOpen, commands: BookOpen, status: ChartNoAxesColumn, usage: ChartNoAxesColumn,
  model: Brain, models: Brain, think: Brain, agents: Monitor, subagents: Folder, fast: Zap,
  btw: MessageCircle,
};

function category(command: NativeChatCommand): Category {
  if (command.source === 'skill') return 'skills';
  if (sessionRanks.has(command.name)) return 'session';
  if (command.name === 'agents' || command.name === 'subagents' || command.name === 'steer') return 'agents';
  if (command.name === 'usage') return 'tools';
  if (command.category === 'options' || command.category === 'model' || ['model', 'models', 'think', 'reasoning', 'fast', 'verbose'].includes(command.name)) return 'model';
  return command.category === 'session' ? 'session' : 'tools';
}

function relevance(command: NativeChatCommand, query: string) {
  if (!query) return 0;
  const names = [command.name, ...(command.textAliases ?? [])].map(name => name.replace(/^\//u, '').toLowerCase());
  if (names.includes(query)) return 0;
  if (names.some(name => name.startsWith(query))) return 1;
  if (names.some(name => name.includes(query))) return 2;
  return command.description.toLowerCase().includes(query) ? 3 : 4;
}

function argumentOptions(command: NativeChatCommand, thinkingLevels: readonly { id: string }[] | undefined) {
  if (!canSelectChatCommand(command) || !readLocalChatCommand(`/${command.name}`, [command])) return [];
  if (command.name === 'subagents') return command.args?.[0]?.choices?.some(choice => choice.value === 'list') ? ['list'] : [];
  if (command.name === 'think') {
    const levels = thinkingLevels?.map(level => level.id.trim().toLowerCase()).filter(Boolean);
    return levels?.length ? [...new Set(['default', ...levels])] : [];
  }
  const choices = command.args?.length === 1 ? command.args[0]?.choices : undefined;
  return [...new Set(choices?.map(choice => choice.value) ?? [])];
}

export function useChatComposerSlashMenu({ commands, draft, setDraft, run, runInline, owner, enabled, thinkingLevels,
  canSelect = canSelectChatCommand, draftOnly = false }: {
  commands?: readonly NativeChatCommand[];
  draft: string;
  setDraft: (value: string) => void;
  run: () => void;
  runInline: (invocation: string, draft: string, onSuccess: () => void) => boolean;
  owner?: string;
  enabled: boolean;
  thinkingLevels?: readonly { id: string }[];
  canSelect?: (command: NativeChatCommand) => boolean;
  draftOnly?: boolean;
}) {
  const listId = useId();
  const scroll = useRef<HTMLDivElement>(null);
  const lastPointer = useRef<{ x: number; y: number }>(undefined);
  const enterSelection = useRef(false);
  const draftKey = JSON.stringify([owner, draft]);
  const [selection, setSelection] = useState<{ key: string; index: number; caret: number; collapsed: boolean;
    editor?: HTMLTextAreaElement }>({ key: '', index: 0, caret: 0, collapsed: true });
  const [inlineArguments, setInlineArguments] = useState<{ key: string; command: NativeChatCommand; range: SlashRange }>();
  const setIndex = (index: number) => setSelection({ ...selection, index });
  const hover = (event: PointerEvent, index: number) => {
    if (event.pointerType === 'touch') return;
    const { clientX: x, clientY: y } = event;
    if (lastPointer.current?.x === x && lastPointer.current.y === y) return;
    lastPointer.current = { x, y };
    setIndex(index);
  };
  const [dismissed, setDismissed] = useState<string>();
  const open = enabled && selection.key === draftKey && selection.collapsed && dismissed !== draftKey;
  const completion = open ? findSlashCompletion(draft, selection.caret) : undefined;
  const query = completion && !completion.skillOnly && !(draftOnly && completion.inline) ? completion.query : undefined;
  const inline = open && inlineArguments?.key === draftKey ? inlineArguments : undefined;
  const argMatch = open && !draftOnly ? /^\/([A-Za-z0-9_-]+)\s(.*)$/u.exec(draft) : null;
  const argumentCommand = inline?.command ?? (argMatch && commands?.find(command => command.name === argMatch[1]?.toLowerCase()));
  const argQuery = argMatch?.[2]?.toLowerCase() ?? '';
  const args = argumentCommand ? argumentOptions(argumentCommand, thinkingLevels)
    .filter(arg => arg.toLowerCase().startsWith(argQuery)) : [];
  const matches = open && query !== undefined
    ? (commands ?? []).map(command => ({ command, rank: relevance(command, query), category: category(command) }))
      .filter(item => item.rank < 4 && (!completion?.inline || canSelectChatCommand(item.command) &&
        (item.command.name === 'stop' || item.command.name === 'btw' || Boolean(readLocalChatCommand(`/${item.command.name}`, [item.command])))))
      .sort((a, b) => a.rank - b.rank || (draftOnly ? Number(canSelect(b.command)) - Number(canSelect(a.command)) : 0) ||
        categoryOrder.indexOf(a.category) - categoryOrder.indexOf(b.category) ||
        (a.category === 'session'
          ? (sessionRanks.get(a.command.name) ?? sessionOrder.length) - (sessionRanks.get(b.command.name) ?? sessionOrder.length)
          : 0))
    : [];
  const groups: { key: Category; start: number; commands: NativeChatCommand[] }[] = [];
  for (const [position, item] of matches.entries()) {
    const previous = groups.at(-1);
    if (previous?.key === item.category) previous.commands.push(item.command);
    else groups.push({ key: item.category, start: position, commands: [item.command] });
  }
  const items = matches.map(item => item.command);
  const count = argumentCommand ? args.length : items.length;
  const hasItems = count > 0;
  const activeIndex = Math.min(selection.index, Math.max(0, count - 1));
  const activeOption = `${listId}-${activeIndex}`;
  useLayoutEffect(() => {
    const popup = scroll.current?.parentElement;
    const input = popup?.parentElement;
    const boundary = input?.closest('[data-draft-menu-boundary]');
    if (!draftOnly || !hasItems || !popup || !input || !boundary) return;
    const visualViewport = window.visualViewport;
    const fit = () => {
      const inputRect = input.getBoundingClientRect();
      const bounds = boundary.getBoundingClientRect();
      const top = Math.max(bounds.top, visualViewport?.offsetTop ?? 0);
      const bottom = Math.min(bounds.bottom, visualViewport ? visualViewport.offsetTop + visualViewport.height : window.innerHeight);
      const above = inputRect.top - top - 10;
      const below = bottom - inputRect.bottom - 10;
      const placeBelow = above < 96 && below > above;
      popup.toggleAttribute('data-draft-menu-below', placeBelow);
      popup.style.setProperty('--draft-command-menu-max-height', `${Math.max(0, (placeBelow ? below : above) - 2)}px`);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(input);
    observer.observe(boundary);
    boundary.addEventListener('scroll', fit);
    visualViewport?.addEventListener('resize', fit);
    visualViewport?.addEventListener('scroll', fit);
    return () => {
      observer.disconnect();
      boundary.removeEventListener('scroll', fit);
      visualViewport?.removeEventListener('resize', fit);
      visualViewport?.removeEventListener('scroll', fit);
      popup.removeAttribute('data-draft-menu-below');
      popup.style.removeProperty('--draft-command-menu-max-height');
    };
  }, [draftOnly, hasItems]);
  useLayoutEffect(() => {
    const list = scroll.current;
    const option = document.getElementById(activeOption);
    if (!hasItems || !list || !option) return;
    const row = option.getBoundingClientRect();
    const viewport = list.getBoundingClientRect();
    if (row.top < viewport.top) list.scrollTop += row.top - viewport.top;
    else if (row.bottom > viewport.bottom) list.scrollTop += row.bottom - viewport.bottom;
  }, [activeOption, hasItems, draftKey]);
  const commit = (next: string, execute: boolean, close: boolean) => {
    const key = JSON.stringify([owner, next]);
    setInlineArguments(undefined);
    setSelection({ ...selection, key, index: 0, caret: next.length, collapsed: true });
    setDismissed(close ? key : undefined);
    setDraft(next);
    if (execute) run();
  };
  const commitInline = (range: SlashRange, replacement: string, separator = true) => {
    const next = editInlineSlash(draft, range, replacement, separator);
    commit(next.text, false, true);
    // Only move the selection in the editor that still owns this draft.
    const editor = selection.editor;
    queueMicrotask(() => {
      if (editor?.isConnected && document.activeElement === editor && editor.value === next.text) {
        editor.setSelectionRange(next.caret, next.caret);
      }
    });
  };
  const executeInline = (range: SlashRange, invocation: string) => {
    if (runInline(invocation, draft, () => commitInline(range, ''))) setDismissed(draftKey);
  };
  const select = (command: NativeChatCommand, completeOnly = false) => {
    if (!canSelect(command)) return;
    const prefix = `/${command.name}`;
    if (draftOnly) {
      commit(prefix, false, true);
      return;
    }
    const hasArguments = argumentOptions(command, thinkingLevels).length > 0;
    const freeform = Boolean(command.args?.length) && command.name !== 'goal';
    if (completion?.inline) {
      if (hasArguments) {
        setInlineArguments({ key: draftKey, command, range: completion });
        setIndex(0);
      } else if (freeform || completeOnly) {
        commitInline(completion, freeform ? `${prefix} ` : prefix, !freeform);
      } else {
        executeInline(completion, prefix);
      }
      return;
    }
    const execute = !completeOnly && !freeform && (readChatStopCommand(prefix, commands) || readChatCompanionCommand(prefix, commands) !== undefined ||
      Boolean(readLocalChatCommand(prefix, commands)) ||
      command.name === 'status' && draft === prefix);
    commit(hasArguments || freeform ? `${prefix} ` : prefix, execute, !hasArguments);
  };
  const selectArgument = (command: NativeChatCommand, value: string, completeOnly: boolean) => {
    const invocation = `/${command.name} ${value}`;
    if (!inline) commit(invocation, !completeOnly, true);
    else if (completeOnly) commitInline(inline.range, invocation);
    else executeInline(inline.range, invocation);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter') {
      if (!event.repeat) enterSelection.current = false;
      else if (enterSelection.current) {
        event.preventDefault();
        return;
      }
    }
    if (!hasItems) {
      if (draftOnly || !enabled || event.key !== 'Enter' || event.repeat || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey ||
          event.currentTarget.selectionStart !== event.currentTarget.selectionEnd) return;
      const args = readDirectInlineArgument(draft, event.currentTarget.selectionStart);
      const local = args && readLocalChatCommand(args.invocation, commands);
      if (!args || !local || !commands?.some(command => canSelectChatCommand(command) && command.name === local.name && command.args?.length)) return;
      event.preventDefault();
      enterSelection.current = true;
      executeInline(args, args.invocation);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setDismissed(draftKey);
      return;
    }
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setIndex(event.key === 'Home' ? 0 : count - 1);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setIndex((activeIndex + count + (event.key === 'ArrowDown' ? 1 : -1)) % count);
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      if (event.repeat) return;
      const completeOnly = event.key === 'Tab';
      enterSelection.current = !completeOnly;
      if (argumentCommand) selectArgument(argumentCommand, args[activeIndex]!, completeOnly);
      else select(items[activeIndex]!, completeOnly);
    }
  };
  const ArgumentIcon = argumentCommand && Object.hasOwn(icons, argumentCommand.name) ? icons[argumentCommand.name]! : Terminal;
  const onDraftChange = (value: string, editor: HTMLTextAreaElement) => {
    setInlineArguments(undefined);
    setSelection({ key: JSON.stringify([owner, value]), index: 0, editor, caret: editor.selectionStart,
      collapsed: editor.selectionStart === editor.selectionEnd });
    setDismissed(undefined);
    setDraft(value);
  };
  const onEditorSelect = (editor: HTMLTextAreaElement) => {
    if (selection.editor !== editor || selection.key !== draftKey || editor.value !== draft) return;
    const caret = editor.selectionStart;
    const collapsed = caret === editor.selectionEnd;
    if (caret !== selection.caret || collapsed !== selection.collapsed) {
      setInlineArguments(undefined);
      setSelection({ ...selection, index: 0, caret, collapsed });
    }
  };
  const dismissDraft = (value: string) => setDismissed(JSON.stringify([owner, value]));
  return { onKeyDown, onDraftChange, onEditorSelect, dismissDraft, menu: hasItems ? {
    id: listId, activeOption, announcement: argumentCommand ? `/${argumentCommand.name} ${args[activeIndex]}` : `${count} comandos`,
    content: <div role="listbox" aria-label={argumentCommand ? `Opciones de /${argumentCommand.name}` : 'Comandos'} id={listId}
      className="chat-composer-menu chat-composer-menu--slash">
      <div ref={scroll} className="slash-menu__scroll">{argumentCommand ? <div className="slash-menu-group">
        <div className="slash-menu-group__label">/{argumentCommand.name} {argumentCommand.description}</div>
        {args.map((arg, position) => <button type="button" role="option" aria-selected={activeIndex === position}
          tabIndex={-1} key={arg} id={`${listId}-${position}`} onPointerMove={event => hover(event, position)}
          onMouseDown={event => event.preventDefault()} onClick={() => selectArgument(argumentCommand, arg, false)}>
          <ArgumentIcon size={12} aria-hidden="true" /><span className="slash-menu-copy">
            <span className="slash-menu-name">{arg}</span><span className="slash-menu-desc">/{argumentCommand.name} {arg}</span>
          </span>
        </button>)}
      </div> : groups.map(group => <div key={group.start} role="group"
        aria-label={categories[group.key]} className="slash-menu-group">
        <div className="slash-menu-group__label" aria-hidden="true">{categories[group.key]}</div>
        {group.commands.map((command, offset) => {
          const position = group.start + offset;
          const available = canSelect(command);
          const Icon = command.source === 'skill' ? Zap : (Object.hasOwn(icons, command.name) && icons[command.name]) || Terminal;
          return <button type="button" role="option" aria-selected={activeIndex === position}
            aria-disabled={!available || undefined} tabIndex={-1} key={command.name} id={`${listId}-${position}`}
            title={!available ? (draftOnly ? 'Este comando no está disponible en Nuevo chat.'
              : 'Este comando aún no se puede ejecutar desde Micelclaw.') : undefined}
            onPointerMove={event => hover(event, position)} onMouseDown={event => event.preventDefault()} onClick={() => select(command)}>
            <Icon size={12} aria-hidden="true" /><span className="slash-menu-copy">
              <span className="slash-menu-name">/{command.name}{command.args?.length ? <span className="slash-menu-args">
                {' '}{command.args.map(arg => arg.required ? `<${arg.name}>` : `[${arg.name}]`).join(' ')}
              </span> : null}</span>
              <span className="slash-menu-desc">{command.description}</span>
            </span>
          </button>;
        })}
      </div>)}</div>
    </div>,
  } : undefined };
}
