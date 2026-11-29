/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · target-controls-view.tsx, where-chip and project-chip.
 */
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronsUpDown, Folder, House } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { readNewChatDestinations, type DraftDestination, type DraftDestinationView } from '@/services/openclaw-react-chat.service';

const controls = {
  machines: { name: 'Máquina', initial: 'Máquina predeterminada', icon: House },
  projects: { name: 'Proyecto o carpeta', initial: 'Espacio del agente', icon: Folder },
};
const unknownDestination = 'Sin destino confirmado';

export function ChatDraftDestinations({ agent, disabled }: { agent: string; disabled: boolean }) {
  return <div className="chat-new-session__destinations" role="group" aria-label="Destino de ejecución">
    <DraftDestinationChip agent={agent} disabled={disabled} view="machines" />
    <DraftDestinationChip agent={agent} disabled={disabled} view="projects" />
  </div>;
}

function DraftDestinationChip({ agent, disabled, view }: { agent: string; disabled: boolean; view: DraftDestinationView }) {
  const [open, setOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ options?: DraftDestination[]; failed?: true }>({});
  const [confirmedLabel, setConfirmedLabel] = useState<string>();
  const picker = useRef<HTMLDivElement>(null);
  const defaultKind = view === 'machines' ? 'gateway' : 'workspace';
  useEffect(() => {
    if (!open || disabled) return;
    const request = new AbortController();
    void readNewChatDestinations(agent, view, request.signal).then(options => {
      if (request.signal.aborted) return;
      const confirmed = options.find(row => row.kind === defaultKind);
      setConfirmedLabel(confirmed
        ? confirmed.label + (confirmed.available === false ? ' · No disponible' : '')
        : unknownDestination);
      setState({ options });
    }).catch(() => {
      if (request.signal.aborted) return;
      setConfirmedLabel(unknownDestination);
      setState({ failed: true });
    });
    return () => request.abort();
  }, [agent, defaultKind, disabled, open, revision, view]);
  const { name, initial, icon: Icon } = controls[view];
  const defaultOption = state.options?.find(row => row.kind === defaultKind);
  const current = confirmedLabel ?? initial;
  const other = state.options?.filter(row => row.kind !== 'gateway' && row.kind !== 'workspace') ?? [];
  const unavailable = defaultOption?.available === false;
  const issue = state.failed ? 'No se pudieron consultar los destinos.'
    : unavailable ? (view === 'machines' ? 'La máquina predeterminada no está disponible.' : 'El espacio del agente no está disponible.')
    : state.options && !defaultOption ? (view === 'machines'
      ? 'El catálogo no confirmó la máquina predeterminada.' : 'El catálogo no confirmó el espacio del agente.') : undefined;
  return <Popover open={open && !disabled} onOpenChange={value => {
    setOpen(value);
    if (value) setState({});
  }}>
    <PopoverTrigger asChild><button type="button" className="btn btn--ghost chat-new-session__destination"
      aria-label={name} aria-description={current} title={current} disabled={disabled}>
      <Icon size={15} aria-hidden="true" /><span>{current}</span><ChevronsUpDown size={11} aria-hidden="true" />
    </button></PopoverTrigger>
    <PopoverContent ref={picker} aria-label={name} align="start" side="bottom" collisionPadding={12}
      className="chat-session-picker chat-new-session__destination-popover">
      {defaultOption && <button type="button" className="btn btn--ghost chat-new-session__destination-current"
        aria-pressed="true" disabled={unavailable} onClick={() => setOpen(false)}>
        <Check size={14} aria-hidden="true" />{defaultOption.label}
      </button>}
      {!state.options && !state.failed && <p role="status">Consultando destinos…</p>}
      {issue && <p role="alert">
        <span>{issue}</span>
        <button type="button" className="btn btn--ghost" onClick={() => {
          picker.current?.focus({ preventScroll: true });
          setState({});
          setRevision(value => value + 1);
        }}>Reintentar</button>
      </p>}
      {state.options && (other.length ? <>
        <p>Estos destinos están pendientes de habilitar para Nuevo chat.</p>
        <ul>{other.map(row => <li key={`${row.kind}:${row.id}`}><span>{row.label}</span>
          {row.available === false && <small>No disponible</small>}</li>)}</ul>
      </> : defaultOption && <p>{view === 'machines' ? 'El catálogo no ofrece otras máquinas.' : 'El catálogo no ofrece otros proyectos.'}</p>)}
    </PopoverContent>
  </Popover>;
}
