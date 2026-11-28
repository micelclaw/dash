import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, BookOpen, Bot, Braces, CircleX, Coins, Kanban, Monitor, Palette, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from '@/components/ui/dropdown-menu';
import { useI18n } from '@/i18n';
import {
  normalizeSessionColorValue, normalizeSessionIconValue, SESSION_COLOR_IDS, SESSION_ICON_EMOJI_CHOICES, SESSION_ICON_GLYPH_IDS,
  SESSION_ICON_SVG_DATA_URL_PREFIX,
} from '../lib/session-appearance';
import type { SessionPatch } from '../lib/personal-sessions';
import './sessions-presentation.css';

const glyphs = { braces: Braces, book: BookOpen, monitor: Monitor, bot: Bot, kanban: Kanban, coins: Coins };

function SessionAppearanceIcon({ icon }: { icon: string | null }) {
  const value = icon ? normalizeSessionIconValue(icon) : null;
  if (!value) return null;
  if (value.startsWith(SESSION_ICON_SVG_DATA_URL_PREFIX)) {
    return <img src={value} alt="" width={16} height={16} aria-hidden="true" />;
  }
  const id = SESSION_ICON_GLYPH_IDS.find(candidate => candidate === value);
  const Glyph = id ? glyphs[id] : undefined;
  return Glyph ? <Glyph size={16} aria-hidden="true" /> : <span aria-hidden="true">{value}</span>;
}

export function SessionAppearanceMark({ icon, color }: { icon: string | null; color: string | null }) {
  const palette = color ? normalizeSessionColorValue(color) : null;
  if (!icon && !palette) return null;
  return <span className="c01-session-appearance" data-color={palette ?? undefined} aria-hidden="true">
    {palette && <span className="c01-session-appearance-dot" />}
    <SessionAppearanceIcon icon={icon} />
  </span>;
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  const index = buttons.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -6, ArrowDown: 6 }[event.key];
  if (offset === undefined && !['Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
    : (index + (offset ?? 0) + buttons.length) % buttons.length;
  buttons[next]?.focus();
}

export function SessionAppearanceMenu({ icon, color, busy, onChange, onOpen, feedback }: {
  icon?: string; color?: string; busy: boolean; onChange: (patch: SessionPatch) => void;
  onOpen?: () => void; feedback?: ReactNode;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const normalized = editing ? normalizeSessionIconValue(value) : null;
  const custom = icon && !SESSION_ICON_EMOJI_CHOICES.some(choice => choice === icon) &&
    !SESSION_ICON_GLYPH_IDS.some(choice => choice === icon) ? normalizeSessionIconValue(icon) : null;
  const clearIcon = (key: string) => <button type="button" key={key} disabled={busy}
    aria-label={t('gateway.sessions.appearance.noIcon')} aria-pressed={!icon}
    onClick={() => onChange({ icon: null })}><CircleX size={16} /></button>;
  return <DropdownMenuSub onOpenChange={open => {
    if (open) onOpen?.();
    else { setEditing(false); setValue(''); }
  }}>
    <DropdownMenuSubTrigger disabled={busy && !onOpen}><Palette size={14} /> {t('gateway.sessions.appearance')}</DropdownMenuSubTrigger>
    <DropdownMenuSubContent className="c01-appearance" onFocusOutside={event => {
      // The parent menu takes focus as the pointer exits the trigger.
      // Let the pointer reach the button grid before treating focus as outside.
      if (event.target instanceof HTMLElement && event.target.getAttribute('role') === 'menu') event.preventDefault();
    }}>
      {feedback}
      <div className="c01-appearance-caption">{t('gateway.sessionEdit.color')}</div>
      <div className="c01-appearance-colors" role="group" aria-label={t('gateway.sessionEdit.color')} onKeyDown={moveFocus}>
        {[null, ...SESSION_COLOR_IDS].map(choice => {
          const label = t(choice ? `gateway.sessions.appearance.${choice}` : 'gateway.sessions.appearance.noColor');
          return <button key={choice ?? 'none'} type="button" data-color={choice ?? undefined}
            aria-label={label} title={label} aria-pressed={choice === (color ?? null)} disabled={busy}
            onClick={() => onChange({ color: choice })}>
            {choice ? <span aria-hidden="true" /> : <CircleX size={16} />}
          </button>;
        })}
      </div>
      {editing ? <div className="flex flex-col gap-2 p-1.5">
        <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
          <ArrowLeft size={14} /> {t('gateway.sessions.appearance.back')}
        </Button>
        <textarea autoFocus rows={2} maxLength={16_384 * 3 + 64} className="rounded border border-[var(--border)] bg-[var(--card)] p-2"
          aria-label={t('gateway.sessions.appearance.custom')} placeholder={t('gateway.sessions.appearance.customHint')}
          value={value} onChange={event => setValue(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === 'Escape' || event.key === 'Tab') return;
            event.stopPropagation();
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && normalized && !busy) {
              event.preventDefault();
              onChange({ icon: normalized });
            }
          }} />
        <Button type="button" size="sm" disabled={busy || normalized === null} onClick={() => {
          if (normalized) onChange({ icon: normalized });
        }}>{t('gateway.sessions.appearance.apply')}</Button>
      </div> : <>
        <div className="c01-appearance-caption">{t('gateway.sessions.appearance.emoji')}</div>
        <div className="c01-appearance-icons" role="group" aria-label={t('gateway.sessions.appearance.emoji')} onKeyDown={moveFocus}>
          {clearIcon('clear-emoji')}
          {SESSION_ICON_EMOJI_CHOICES.map(emoji => <button key={emoji} type="button" disabled={busy}
            aria-label={emoji} aria-pressed={icon === emoji} onClick={() => onChange({ icon: emoji })}>{emoji}</button>)}
          <button type="button" disabled={busy} aria-label={t('gateway.sessions.appearance.custom')} aria-pressed={custom !== null}
            onClick={() => { setValue(custom ?? ''); setEditing(true); }}>
            {custom?.startsWith(SESSION_ICON_SVG_DATA_URL_PREFIX)
              ? <img src={custom} alt="" width={16} height={16} />
              : custom || <Plus size={16} />}
          </button>
        </div>
        <div className="c01-appearance-caption">{t('gateway.sessionEdit.icon')}</div>
        <div className="c01-appearance-icons" role="group" aria-label={t('gateway.sessionEdit.icon')} onKeyDown={moveFocus}>
          {clearIcon('clear-glyph')}
          {SESSION_ICON_GLYPH_IDS.map(id => {
            const Glyph = glyphs[id];
            return <button key={id} type="button" disabled={busy} aria-label={id} aria-pressed={icon === id}
              onClick={() => onChange({ icon: id })}><Glyph size={16} /></button>;
          })}
        </div>
      </>}
      <Button type="button" variant="ghost" size="sm" className="mt-1 w-full" disabled={busy}
        onClick={() => onChange({ color: null, icon: null })}>{t('gateway.sessions.appearance.reset')}</Button>
    </DropdownMenuSubContent>
  </DropdownMenuSub>;
}
