/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · components/browser/browser-panel-render.tsx and browser-panel-toolbar.tsx.
 * The private browser view publishes an allowlist of controls for the existing tab.
 */
import { useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, Copy, Globe, LoaderCircle, MousePointer2, Plug, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { BrowserCaptureHistory } from '../components/BrowserCaptureHistory';
import { BrowserControl, useWorkspaceBrowserLive, type BrowserLiveObservation } from '../WorkspaceBrowserLive';
import './chat-browser-panel.css';

export default function ChatBrowserPanel({ conversationId, presented, readOnly, narrow }: {
  conversationId: string; presented: boolean; readOnly?: boolean; narrow: boolean;
}) {
  const [mode, setMode] = useState<'live' | 'history'>('history');
  const [observation, setObservation] = useState<BrowserLiveObservation>();
  const unavailable = observation === 'unavailable';
  return <div className="chat-browser-panel" data-mobile={narrow || undefined}>
    <div className="chat-browser-panel__rail" role="group" aria-label="Vista del navegador">
      <Button size="sm" variant="ghost" aria-pressed={mode === 'live'} onClick={() => setMode('live')}>En directo</Button>
      <Button size="sm" variant="ghost" aria-pressed={mode === 'history'} onClick={() => setMode('history')}>Capturas guardadas</Button>
      {unavailable && <span className="chat-browser-panel__availability" role="status">Directo no disponible</span>}
    </div>
    {mode === 'live' ? <LiveViewport chat={conversationId} presented={presented} readOnly={readOnly}
      unavailable={unavailable} onObservation={setObservation} />
      : presented ? <BrowserCaptureHistory chat={conversationId} readOnly={readOnly} /> : null}
  </div>;
}

function LiveViewport({ chat, presented, readOnly, unavailable, onObservation }: { chat: string; presented: boolean;
  readOnly?: boolean; unavailable: boolean; onObservation: (result: BrowserLiveObservation) => void }) {
  const { host, visible, status, notice, image, url, controls, capabilities, busy, connect, disconnect, perform } =
    useWorkspaceBrowserLive({ chat, resourceId: `browser:${chat}`, paneVisible: presented, onObservation });
  const [address, setAddress] = useState<string>();
  const ready = visible && status === 'connected' && Boolean(image);
  const canNavigate = ready && !readOnly && capabilities.includes('navigate');
  const canPress = ready && !readOnly && capabilities.includes('press');
  // A typed address belongs to the authorized viewer that could submit it.
  if (!canNavigate && address !== undefined) setAddress(undefined);
  const connectLabel = status === 'connected' ? 'Desconectar' : status === 'connecting' ? 'Cancelar conexión'
    : unavailable ? 'Volver a comprobar' : 'Conectar';
  const ConnectIcon = status === 'connected' ? Unplug : status === 'connecting' ? LoaderCircle : Plug;

  return <section className="chat-browser-panel__live" aria-label="Navegador en directo" ref={host}>
    <div className="chat-browser-panel__toolbar" role="group" aria-label="Navegación de la página">
      {canPress && <>
        <Button type="button" size="icon" variant="ghost" disabled={busy} aria-label="Subir en la página" title="Subir en la página"
          onClick={() => void perform({ kind: 'press', key: 'ArrowUp' })}><ArrowUp aria-hidden="true" /></Button>
        <Button type="button" size="icon" variant="ghost" disabled={busy} aria-label="Bajar en la página" title="Bajar en la página"
          onClick={() => void perform({ kind: 'press', key: 'ArrowDown' })}><ArrowDown aria-hidden="true" /></Button>
      </>}
      <form className="chat-browser-panel__location" onSubmit={event => {
        event.preventDefault();
        if (!canNavigate || busy || !address?.trim() || address.trim() === url) return;
        const target = address.trim();
        setAddress(undefined);
        void perform({ kind: 'navigate', url: target });
      }}>
        <Globe size={14} aria-hidden="true" />
        <input type="url" aria-label="Dirección web" spellCheck={false} autoComplete="off"
          placeholder="Dirección de la página" title={ready ? url : undefined} readOnly={!canNavigate}
          value={canNavigate ? address ?? url : ready ? url : ''}
          onChange={event => setAddress(event.currentTarget.value)}
          onBlur={event => { if (!event.currentTarget.form?.contains(event.relatedTarget)) setAddress(undefined); }}
          onKeyDown={event => {
            if (event.key === 'Escape' && address !== undefined) { event.stopPropagation(); setAddress(undefined); }
          }} />
        {canNavigate && <Button type="submit" size="icon" variant="ghost" disabled={busy || !address?.trim() || address.trim() === url}
          title="Ir a la dirección" aria-label="Ir a la dirección"><ArrowRight aria-hidden="true" /></Button>}
      </form>
      {ready && <Button type="button" size="icon" variant="ghost" aria-label="Copiar dirección" title="Copiar dirección"
        onClick={async () => {
          try { await navigator.clipboard.writeText(url); toast.success('Dirección copiada'); }
          catch { toast.error('No se pudo copiar la dirección'); }
        }}>
        <Copy aria-hidden="true" />
      </Button>}
    </div>
    <div className={ready ? 'chat-browser-panel__status' : 'chat-browser-panel__empty'} aria-busy={status === 'connecting'}>
      {!ready && <Globe aria-hidden="true" size={24} />}
      {!ready && <h3>Navegador</h3>}
      <span role="status">{notice}</span>
      {ready && capabilities.includes('snapshot') && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void perform()}>
        <MousePointer2 aria-hidden="true" /> Ver controles de la página
      </Button>}
      <Button type="button" variant={ready ? 'ghost' : 'outline'} size="sm" disabled={!visible}
        onClick={() => status === 'idle' ? void connect() : disconnect()}><ConnectIcon aria-hidden="true" /> {connectLabel}</Button>
    </div>
    {ready && <div className="chat-browser-panel__stage"><img src={image} alt="Página del agente en directo" /></div>}
    {ready && controls && <div className="chat-browser-panel__controls" aria-label="Controles de la página" role="group">
      {controls.controls.filter(control => !readOnly && capabilities.includes(control.kind)).map(control =>
        <BrowserControl key={`${controls.snapshot_id}:${control.id}`} label={control.label} type={control.kind} disabled={busy}
          onAction={text => void perform({ kind: control.kind, snapshot_id: controls.snapshot_id, control_id: control.id,
            ...(control.kind === 'type' && { text }) })} />)}
      {(readOnly || !controls.controls.some(control => capabilities.includes(control.kind))) && <p role="status">No hay controles disponibles.</p>}
    </div>}
  </section>;
}
