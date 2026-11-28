/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-pane-header.tsx and chat-pane-mobile-header.tsx.
 */

import type { ReactNode, Ref } from 'react';
import { AlertTriangle, LayoutDashboard, ListChecks, MessageSquare, PanelRight, X } from 'lucide-react';
import { cn } from '@/lib/utils';

type Props = {
  title: string;
  presented: boolean;
  mergedChrome?: boolean;
  narrow?: boolean;
  agent?: ReactNode;
  agentName?: string;
  editing?: boolean;
  identityCrumbs: ReactNode;
  sessionObserved: boolean;
  connection?: { kind: 'offline' | 'reconnecting' | 'reload-required' | 'suspended' | 'suspending'; message: string; retry?: () => void };
  navDrawer?: { open: boolean; toggle: (trigger: HTMLButtonElement) => void };
  headerRef?: Ref<HTMLDivElement>;
  incognito?: ReactNode;
  publicAccessIndicator?: ReactNode;
  owner?: ReactNode;
  participants?: ReactNode;
  placement?: ReactNode;
  panelActions?: ReactNode;
  sessionMenu?: ReactNode;
  versionsMenu?: ReactNode;
  runningSubagents?: ReactNode;
  runAction?: ReactNode;
  presence?: ReactNode;
  sharing?: ReactNode;
  sharingPlaceholder?: ReactNode;
  details?: ReactNode;
  openDetails?: (trigger: HTMLButtonElement) => void;
  openDashboard?: (trigger: HTMLButtonElement) => void;
  layoutMenu?: ReactNode;
  panels?: { open: boolean; externalToggle?: boolean; toggle: () => void };
  panelTriggerRef?: Ref<HTMLButtonElement>;
  conversation?: { visible: boolean; toggle: () => void };
  closePane?: () => void;
};

function ChatPaneMobileHeader({ headerRef, panelTriggerRef, ...props }: Props) {
  const showMenu = props.connection?.kind !== 'offline' && props.connection?.kind !== 'reconnecting';
  return <div ref={headerRef} className="agent-chat__header--mobile" role="group" aria-label={props.title} tabIndex={-1}>
    {props.navDrawer && <button type="button" className="mobile-header__control mobile-header__navigation"
      aria-label={props.navDrawer.open ? 'Cerrar conversaciones' : 'Abrir conversaciones'} aria-expanded={props.navDrawer.open}
      onClick={event => props.navDrawer?.toggle(event.currentTarget)}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M4 8h16M4 16h10" />
      </svg>
    </button>}
    {props.incognito}
    <div className="mobile-header__identity">
      <div className="mobile-header__title-row">
        {props.openDetails
          ? <button type="button" className="mobile-header__title" aria-label={`${props.title} — Detalles`}
            onClick={event => props.openDetails?.(event.currentTarget)}>{props.identityCrumbs}</button>
          : <div className="mobile-header__title">{props.identityCrumbs}</div>}
        {props.publicAccessIndicator}
      </div>
    </div>
    {props.sharing && <div className="mobile-header__people">{props.sharing}</div>}
    <div className="mobile-header__capsule">
      {props.openDashboard && <button type="button" className="mobile-header__control mobile-header__dashboard" aria-label="Panel"
        onClick={event => props.openDashboard?.(event.currentTarget)}><LayoutDashboard aria-hidden="true" /></button>}
      {props.panels && !props.panels.externalToggle && <button ref={panelTriggerRef} type="button" className="mobile-header__control"
        aria-label="Paneles de sesión" aria-expanded={props.panels.open} onClick={props.panels.toggle}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="3" /><path d="M15 3v18" />
        </svg>
      </button>}
      {showMenu && props.sessionMenu}
      {props.panelActions}
      {props.closePane && <button type="button" className="mobile-header__control" aria-label="Cerrar división"
        onClick={props.closePane}><X aria-hidden="true" /></button>}
    </div>
    {props.connection && <div className="mobile-header__notices">
      <div className="mobile-header__notice" role="status">
        <AlertTriangle size={14} aria-hidden="true" />{props.connection.message}
        {props.connection.retry && <button type="button" className="chat-pane__connection-retry"
          onClick={props.connection.retry}>Volver a intentar</button>}
      </div>
    </div>}
  </div>;
}

export function ChatPaneHeader(props: Props) {
  return props.mergedChrome ? <ChatPaneMobileHeader {...props} /> : <ChatPaneDesktopHeader {...props} />;
}

function ChatPaneDesktopHeader({ headerRef, panelTriggerRef, ...props }: Props) {
  const showIdentityMenu = props.connection?.kind !== 'offline' && props.connection?.kind !== 'reconnecting';
  const showOwner = !props.details && !props.sharing && (props.narrow || !props.sharingPlaceholder);
  return <div ref={headerRef} className={cn('chat-pane__header', {
    'chat-pane__header--agent': Boolean(props.agent),
    'chat-pane__header--closable': Boolean(props.closePane),
    'chat-pane__header--stacked-status': props.narrow && !props.details && Boolean(props.runningSubagents),
  })} role="group" aria-label={props.agentName ?? props.title} tabIndex={-1}>
    <div className="chat-pane__header-leading">
      {props.incognito}
      {(!props.agent || props.editing) && props.identityCrumbs}
      <div className="chat-pane__identity-actions">
        {showIdentityMenu && <>{props.sessionMenu}{props.presented && props.versionsMenu}</>}
        {props.connection && <div className="chat-pane__connection" data-status={props.connection.kind}>
          <span role="status"><AlertTriangle size={14} aria-hidden="true" /> {props.connection.message}</span>
          {props.connection.retry && <button type="button" className="chat-pane__connection-retry" onClick={props.connection.retry}>Volver a intentar</button>}
        </div>}
      </div>
      {props.publicAccessIndicator}
      {showOwner && props.owner}
      {!props.details && props.participants}
      {props.placement}
    </div>
    {props.agent && <div className="chat-pane__header-agent">{props.agent}</div>}
    <div className="chat-pane__header-trailing">
      {props.panelActions}
      {props.conversation && <button type="button" className="btn btn--ghost chat-pane__chat-toggle"
        aria-pressed={props.conversation.visible} title={props.conversation.visible ? 'Ocultar conversación' : 'Mostrar conversación'}
        onClick={props.conversation.toggle}><MessageSquare size={16} /><span>Conversación</span></button>}
      <div className="chat-pane__actions">
        {!props.narrow && !props.details && props.runningSubagents}
        {props.runAction}
        {props.presence}
        {props.sharing ?? (!props.narrow && props.sharingPlaceholder)}
        {props.details}
        {!props.sessionObserved && !props.details && props.openDetails && <button type="button" className="chat-details-toggle"
          aria-label="Detalles" onClick={event => props.openDetails?.(event.currentTarget)}><ListChecks size={16} /></button>}
        {props.panels && !props.panels.open && !props.panels.externalToggle && <button ref={panelTriggerRef} type="button"
          className="btn btn--ghost btn--icon chat-icon-btn chat-pane__panels-toggle" title="Paneles de sesión"
          aria-label="Paneles de sesión" aria-expanded={props.panels.open} onClick={props.panels.toggle}><PanelRight size={16} /></button>}
      </div>
      {props.closePane && <button type="button" className="btn btn--ghost btn--icon chat-icon-btn chat-pane__close"
        title="Cerrar división" aria-label="Cerrar división" onClick={props.closePane}><X size={16} /></button>}
    </div>
  </div>;
}
