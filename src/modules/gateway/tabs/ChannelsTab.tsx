/**
 * Copyright (c) 2026 Micelclaw (Víctor García Valdunciel)
 * All rights reserved. See LICENSE in the root of this repository.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, Grid2X2, RefreshCw, X } from 'lucide-react';
import { useBlocker, useSearchParams } from 'react-router';
import { useAuthStore } from '@/stores/auth.store';
import { ChannelDiagnostics, ChannelDocs, ChannelIcon, ChannelState, channelIsActive, channelStatusIssues, resolveChannelAccount } from './channels/ChannelPresentation';
import { ChannelSetup, WhatsAppLink } from './channels/ChannelSetup';
import { WhatsAppAgent } from './channels/WhatsAppAgent';
import { ChannelEditor, type EditorControl } from './channels/ChannelEditor';
import { DmRequests, type PairingFilter } from './channels/DmRequests';
import { mergeChannelCheck, readChannels, readDmRequests, type ChannelEntry } from './channels/channel-api';
import { useChannelSnapshot } from './channels/use-channel-snapshot';
import './channels/channels.css';

// React port of ChannelsView and ChannelCapability from OpenClaw 2026.11.7, e31bbf0.
// Native protocol results own catalogue, runtime state, accounts and DM requests.
const recommendations = [
  ['whatsapp', 'WhatsApp'], ['telegram', 'Telegram'], ['discord', 'Discord'],
  ['googlechat', 'Google Chat'], ['slack', 'Slack'], ['signal', 'Signal'],
  ['imessage', 'iMessage'], ['nostr', 'Nostr'],
] as const;
const supportsRemoval = new Set(['telegram', 'discord', 'slack', 'line', 'signal', 'imessage', 'mattermost', 'googlechat', 'irc']);
const channelStatusFreshForMs = 120_000;
type ChannelDetailPanel = { kind: 'detail'; channel: string; account?: string };
type Panel = ChannelDetailPanel | { kind: 'setup'; channel?: string; returnTo?: ChannelDetailPanel };

export function ChannelsTab() {
  const user = useAuthStore(state => state.user);
  const generation = useAuthStore(state => state.sessionGeneration);
  const logout = useAuthStore(state => state.logoutState);
  if (logout !== 'idle' || (user?.role !== 'owner' && user?.role !== 'admin')) return null;
  const owner = `${user.id}:${generation}:${user.role}`;
  return <ChannelsWorkspace key={owner} owner={owner} />;
}

function ChannelsWorkspace({ owner }: { owner: string }) {
  const [searchParams] = useSearchParams();
  const status = useChannelSnapshot(owner, readChannels, undefined, mergeChannelCheck);
  const pairing = useChannelSnapshot(owner, readDmRequests, 30_000);
  const { refresh } = status;
  const [panel, setPanel] = useState<Panel | undefined>(() => {
    const channel = searchParams.get('channel');
    const account = searchParams.get('account');
    if (channel && account && /^[a-z][a-z0-9_-]{0,63}$/u.test(channel) && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/u.test(account)) {
      return { kind: 'detail', channel, account };
    }
  });
  const [filter, setFilter] = useState<PairingFilter>({ channel: '' });
  const [moving, setMoving] = useState(false);
  const transition = useRef(false);
  const editor = useRef<EditorControl | undefined>(undefined);
  const lastTrigger = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const focusSetupOnReturn = useRef(false);
  const setupTrigger = useRef<HTMLButtonElement>(null);
  const available: ChannelEntry[] = status.snapshot?.channels ?? [];
  const catalogue: ChannelEntry[] = status.snapshot ? [
    ...available,
    ...recommendations.filter(([id]) => !available.some(entry => entry.id === id)).map(([id, label]) => ({
      id, label, detail_label: 'Configuración guiada paso a paso', accounts: [], status: {},
    })),
  ] : [];
  const connected = catalogue.filter(channelIsActive);
  const notConnected = catalogue.filter(entry => !channelIsActive(entry));
  const selected = panel?.kind === 'detail' ? catalogue.find(entry => entry.id === panel.channel) : undefined;
  const account = selected && panel?.kind === 'detail' ? resolveChannelAccount(selected, panel.account) : undefined;
  const selectedOffline = !!status.error && (!status.errorChannel || status.errorChannel === selected?.id);
  const selectedPartial = selected?.diagnostics_partial ?? status.snapshot?.partial ?? false;
  const selectedObservedAt = selected?.observed_at ?? status.snapshot?.observed_at;
  const [, markStatusAged] = useState(0);
  const expiresAt = selectedObservedAt ? Date.parse(selectedObservedAt) + channelStatusFreshForMs : undefined;
  const selectedStale = selectedOffline || expiresAt !== undefined && Date.now() >= expiresAt;
  useEffect(() => {
    if (expiresAt === undefined || expiresAt <= Date.now() || !Number.isFinite(expiresAt)) return;
    const timer = window.setTimeout(() => markStatusAged(generation => generation + 1), expiresAt - Date.now() + 1);
    return () => window.clearTimeout(timer);
  }, [expiresAt]);
  const register = useCallback((value: EditorControl | undefined) => { editor.current = value; }, []);
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    !!editor.current?.hasPending() && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));
  const blockedNavigation = useRef<object | undefined>(undefined);
  useEffect(() => {
    if (blocker.state !== 'blocked' || blockedNavigation.current === blocker.location) return;
    blockedNavigation.current = blocker.location;
    const control = editor.current;
    void (async () => {
      try {
        if (!control || await control.leave()) blocker.proceed();
        else blocker.reset();
      } finally { blockedNavigation.current = undefined; }
    })();
  }, [blocker]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!editor.current?.hasPending()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  async function go(next?: Panel, trigger?: HTMLElement) {
    if (transition.current) return false;
    transition.current = true;
    try {
      if (editor.current) {
        setMoving(true);
        if (!await editor.current.leave()) return false;
      }
      if (trigger && !panel) lastTrigger.current = trigger;
      setPanel(next);
      if (!next) requestAnimationFrame(() => lastTrigger.current?.focus());
      return true;
    } finally { transition.current = false; setMoving(false); }
  }

  useEffect(() => {
    if (!panel) return;
    const target = panel.kind === 'detail' && focusSetupOnReturn.current ? setupTrigger.current : panelRef.current;
    focusSetupOnReturn.current = false;
    target?.focus({ preventScroll: true });
  }, [panel]);

  const editorChanged = useCallback((removed: boolean) => {
    void refresh({ invalidate: true });
    if (!removed) return;
    setPanel(undefined);
    requestAnimationFrame(() => lastTrigger.current?.focus());
  }, [refresh]);
  const finishSetup = (target?: { channel: string; accountId: string }) => {
    void refresh({ invalidate: true }).then(() => {
      if (target) setPanel(current => current === panel
        ? { kind: 'detail', channel: target.channel, account: target.accountId } : current);
    });
  };

  const openDetail = (channel: ChannelEntry, trigger: HTMLElement) => {
    const entry = resolveChannelAccount(channel);
    void go({ kind: 'detail', channel: channel.id, account: entry?.account_id }, trigger);
  };
  const openSetup = (channel: string | undefined, trigger: HTMLElement) => { void go({ kind: 'setup', channel }, trigger); };
  const label = selected?.label ?? 'Canales';
  const close = () => { void go(); };
  const closeSetup = () => {
    const detail = panel?.kind === 'setup' ? panel.returnTo : undefined;
    focusSetupOnReturn.current = !!detail;
    void go(detail).then(moved => { if (!moved) focusSetupOnReturn.current = false; });
  };

  return <div className="channels-shell"><div className={`channels-workspace ${panel ? 'split' : ''}`}>
    <section className="channels-list" aria-label="Listado de Canales">
      <div className="channels-list-content">
        <header className="channels-page-head"><h1>Canales</h1><p>Canales y ajustes.{' '}
          <a href="https://docs.openclaw.ai/channels" target="_blank" rel="noreferrer">Más información</a></p></header>
        {status.error && <p className="channel-notice warn" role="status">{status.error}{status.snapshot && ' Se conserva la última lectura.'}</p>}
        {status.snapshot?.partial && <p className="channel-notice warn" role="status">Gateway sólo pudo comprobar parte de los canales.</p>}
        <section className="channel-section">
          <header className="channel-section-head"><h2>Canales conectados {status.snapshot && <span className="channel-count">{connected.length}</span>}</h2>
            <button className="channel-button icon" type="button" aria-label="Actualizar canales" disabled={status.loading}
              onClick={() => void status.refresh({ invalidate: true })}><RefreshCw size={15} /></button>
          </header>
          <div className="channel-card">
            {connected.map(entry => <div className="channel-row" key={entry.id}>
              <button type="button" className="channel-item" aria-pressed={selected?.id === entry.id}
                onClick={event => openDetail(entry, event.currentTarget)} disabled={moving}>
                <ChannelIcon id={entry.id} />
                <span className="channel-row-copy"><strong>{entry.label}</strong>
                  <small>{entry.detail_label !== entry.label ? entry.detail_label : undefined}
                    {entry.accounts.length > 1 && ` · ${entry.accounts.length} cuentas`}</small>
                </span>
                <ChannelState account={entry.status} />
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>)}
            {!connected.length && <p className="channel-empty">{status.loading ? 'Consultando canales…'
              : status.snapshot ? 'Todavía no hay canales configurados.' : 'Inventario de canales no disponible.'}</p>}
          </div>
          {status.snapshot && <p className="channel-muted">Última lectura {new Date(status.snapshot.observed_at).toLocaleTimeString('es-ES')}</p>}
        </section>
        <section className="channel-section">
          <header className="channel-section-head"><h2>Añadir un canal</h2></header>
          <p className="channel-muted">Elige un servicio y sigue la configuración guiada.</p>
          <div className="channel-card">
            {notConnected.map(entry => <div key={entry.id} className="channel-row">
              <button type="button" className="channel-item" onClick={event => openDetail(entry, event.currentTarget)} disabled={moving}>
                <ChannelIcon id={entry.id} /><span className="channel-row-copy"><strong>{entry.label}</strong>
                  <small>{entry.detail_label !== entry.label ? entry.detail_label : undefined}</small></span>
              </button>
              <button className="channel-button" type="button" aria-label={`Configurar ${entry.label}`}
                disabled={!!status.error || moving} onClick={event => openSetup(entry.id, event.currentTarget)}>Configurar</button>
            </div>)}
            <div className="channel-row">
              <button type="button" className="channel-item" disabled={!status.snapshot || !!status.error || moving}
                onClick={event => openSetup(undefined, event.currentTarget)}>
                <span className="channel-icon" aria-hidden="true"><Grid2X2 size={17} /></span>
                <span className="channel-row-copy"><strong>Explorar todos los canales</strong><small>Más servicios y plugins disponibles</small></span>
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>
        <DmRequests owner={owner} snapshot={pairing.snapshot} loading={pairing.loading} error={pairing.error}
          refresh={pairing.refresh} filter={filter} onFilter={setFilter} />
      </div>
    </section>
    {panel && <aside className="channels-panel" ref={panelRef} tabIndex={-1} aria-label="Configuración de canal">
      {panel.kind === 'setup' ? <ChannelSetup key={panel.channel ?? 'catalogue'} initialChannel={panel.channel}
        catalogue={catalogue} onClose={closeSetup} onFinished={finishSetup} register={register} /> : <>
        <header className="channels-panel-head">
          <button className="channel-button icon back" type="button" onClick={close} disabled={moving}
            aria-label="Volver al listado"><ArrowLeft size={18} /></button>
          <h2>Configuración del canal</h2>
          <button className="channel-button icon" type="button" onClick={close} disabled={moving}
            aria-label="Cerrar detalle"><X size={18} /></button>
        </header>
        <div className="channels-panel-body">
          {selected ? <>
            <div className="channel-hero"><ChannelIcon id={selected.id} cover />
              <div><h3>{label}</h3><p>{selected.detail_label !== label ? selected.detail_label : undefined}</p></div>
              <ChannelState account={account ?? selected.status} stale={selectedStale}
                hasIssues={channelStatusIssues(selected, account?.account_id ?? selected.default_account_id).current.size > 0} />
            </div>
            {!!selected.accounts.length && <div className="channel-account-selector">
              <label htmlFor="channel-current-account">Cuenta</label>
              <select id="channel-current-account" value={account?.account_id ?? panel.account ?? ''} disabled={moving}
                onChange={event => void go({ kind: 'detail', channel: selected.id, account: event.target.value })}>
                {!account && <option value={panel.account ?? ''}>Cuenta no disponible</option>}
                {selected.accounts.map(entry => <option value={entry.account_id} key={entry.account_id}>{entry.name ?? entry.account_id}
                  {entry.account_id === selected.default_account_id ? ' · Predeterminada' : ''}</option>)}
              </select>
            </div>}
            {panel.account && !account ? <div className="channel-notice warn">
              <p role="status">{selectedPartial || selectedOffline ? 'Gateway no pudo confirmar el estado de esta cuenta.' : 'La cuenta seleccionada ya no está disponible.'}</p>
              {(selectedPartial || selectedOffline) && <button type="button" className="channel-button" disabled={status.loading}
                onClick={() => void status.refresh({ probe: true, channel: selected.id })}>Comprobar canal</button>}
            </div> : <>
              <section className="channel-section">
                <header className="channel-section-head"><h3>Estado</h3>
                  <button type="button" className="channel-button" disabled={status.loading}
                    onClick={() => void status.refresh({ probe: true, channel: selected.id })}>
                    Comprobar canal
                  </button>
                </header>
                <ChannelDiagnostics entry={selected} account={account} stale={selectedStale}
                  partial={selectedPartial}
                  observedAt={selectedObservedAt} />
                {account && pairing.snapshot?.accounts.some(item => item.channel === selected.id && item.account_id === account.account_id)
                  && <button className="channel-button" type="button" onClick={() => {
                    void go().then(closed => {
                      if (!closed) return;
                      setFilter({ channel: selected.id, accountId: account.account_id });
                      requestAnimationFrame(() => document.getElementById('channel-dm-requests')?.scrollIntoView({ block: 'start' }));
                    });
                  }}>Revisar solicitudes de esta cuenta</button>}
              </section>
              {selected.id === 'whatsapp' && account?.configured === true &&
                <WhatsAppAgent accountId={account.account_id} key={account.account_id} />}
              {(channelIsActive(selected) || account?.enabled === false || selected.status.enabled === false) &&
                <ChannelEditor key={JSON.stringify([selected.id, account?.account_id])} owner={owner}
                channel={selected.id} account={account?.account_id} canRemove={supportsRemoval.has(selected.id) && account?.enabled !== false}
                offline={selectedOffline} register={register} onChanged={editorChanged} />}
              {selected.id === 'whatsapp' && account?.configured === true && account.enabled === true &&
                account.linked === false && !selectedOffline && <WhatsAppLink key={account.account_id}
                  accountId={account.account_id} onLinked={() => void refresh({ invalidate: true })} />}
            </>}
          </> : <p className="channel-muted" role="status">Gateway no ofrece el detalle de este canal.</p>}
        </div>
        {selected && <footer className="channels-panel-footer">
          <ChannelDocs id={selected.id} />
          <button ref={setupTrigger} type="button" className="channel-button primary" disabled={moving || selectedOffline}
            onClick={() => void go({ kind: 'setup', channel: selected.id, returnTo: panel })}>Ejecutar configuración</button>
        </footer>}
      </>}
    </aside>}
  </div></div>;
}
