/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-effort-picker.tsx · draft reasoning selection.
 */
import { ChevronDown, Gauge, RotateCcw } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

export function ChatDraftEffortPicker({ levels, initial, value, disabled, onChoose }: {
  levels: { id: string; label: string }[]; initial?: string; value?: string; disabled: boolean;
  onChoose: (level?: string) => void;
}) {
  const index = levels.findIndex(level => level.id === (value ?? initial));
  const label = levels[index]?.label ?? 'Predeterminado';
  return <Popover>
    <PopoverTrigger asChild><button type="button" className="btn btn--ghost" data-chat-picker="thinking"
      aria-label="Razonamiento" title={`Razonamiento · ${label}`} disabled={disabled}>
      <Gauge size={16} aria-hidden="true" /><span className="chat-composer-picker-label">{label}</span><ChevronDown size={12} aria-hidden="true" />
    </button></PopoverTrigger>
    <PopoverContent aria-label="Razonamiento" className="chat-session-picker" data-kind="thinking" side="top" align="end"
      sideOffset={6} collisionPadding={12} style={{ width: 'min(330px, calc(100vw - 24px))', padding: 8 }}>
      <header className="chat-session-picker__effort-header"><span>Esfuerzo</span>
        <span><strong>{label}</strong>{value && <button type="button" className="btn btn--ghost btn--icon"
          aria-label="Restaurar el nivel predeterminado del modelo" onClick={() => onChoose()}>
          <RotateCcw size={13} aria-hidden="true" />
        </button>}</span>
      </header>
      {levels.length > 1 ? <div className="chat-session-picker__effort">
        <div className="chat-session-picker__effort-track" aria-hidden="true" style={{
          '--effort-fill': `${100 * Math.max(0, index) / (levels.length - 1)}%`,
        } as CSSProperties}>{levels.map(level => <i key={level.id} />)}</div>
        <input type="range" min={0} max={levels.length - 1} step={1} value={Math.max(0, index)}
          aria-label="Nivel de razonamiento" aria-valuetext={label}
          onChange={event => onChoose(levels[event.currentTarget.valueAsNumber]?.id)} />
      </div> : levels.map(level => <button type="button" className="chat-session-picker__option" key={level.id}
        aria-pressed={level.id === value} onClick={() => onChoose(level.id)}>{level.label}</button>)}
    </PopoverContent>
  </Popover>;
}
