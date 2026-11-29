/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/pages/chat/{chat-pane-layout-view,chat-pane-sidebar-view}.tsx
 */

import { useId, useLayoutEffect, useState, type CSSProperties, type KeyboardEventHandler, type ReactNode, type Ref } from 'react';
import { PanelRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ResizableDivider } from './resizable-divider';
import './chat-pane-layout.css';

type SidebarRegionProps = {
  dock: 'left' | 'right' | 'bottom';
  presented: boolean;
  conversationVisible: boolean;
  open: boolean;
  expanded?: boolean;
  expandedSide?: boolean;
  resourceMain?: boolean;
  narrow?: boolean;
  desktop?: boolean;
  sideWidth?: number;
  sideHeight?: number;
  header: ReactNode;
  primary: ReactNode;
  background?: ReactNode;
  side?: ReactNode;
  sideHeader?: ReactNode;
  regionRef?: Ref<HTMLDivElement>;
  headerRef?: Ref<HTMLDivElement>;
  onTogglePanels?: (open: boolean) => void;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  resize?: { ratio: number; measureRatio: () => number | undefined; measureSize: () => number; change: (ratio: number) => void; commit: () => void };
  mobile?: {
    mode: 'dock' | 'expanded';
    visible: boolean;
    area: 'details' | 'panels';
    details?: ReactNode;
    detailsFooter?: ReactNode;
    chrome?: ReactNode;
    backdrop?: ReactNode;
    height?: number;
    close: () => void;
  };
};

function SidebarRegion({ dock, presented, conversationVisible, open, expanded, expandedSide, resourceMain, narrow, desktop, sideWidth = 480, sideHeight = 360,
  header, primary, background, side, sideHeader, regionRef, headerRef, onTogglePanels, onKeyDown, resize, mobile }: SidebarRegionProps) {
  const id = useId();
  const sideVisible = presented && open && (!expanded || expandedSide);
  const mobileExpanded = mobile?.visible && mobile.mode === 'expanded';
  const sideStyle = {
    '--side-panel-width': `${sideWidth}px`, '--side-panel-height': `${sideHeight}px`,
    ...(mobile?.height && { [mobile.mode === 'expanded' ? '--mobile-expanded-height' : '--mobile-dock-height']: `${mobile.height}px` }),
  } as CSSProperties;
  const [mounted, setMounted] = useState(presented && conversationVisible);
  // Keep transcript and editor elements alive through subsequent tool-only layouts.
  const mountConversation = mounted || presented && conversationVisible;
  useLayoutEffect(() => {
    if (mounted || !presented || !conversationVisible) return;
    queueMicrotask(() => setMounted(true));
  }, [conversationVisible, mounted, presented]);

  return <div ref={regionRef} data-mobile-open={mobile?.visible ? mobile.mode : undefined} style={sideStyle} onKeyDown={onKeyDown}
    className={cn('sidebar-region', `sidebar-region--${dock}`, {
      'sidebar-region--background': Boolean(background),
      'sidebar-region--narrow': narrow,
      'sidebar-region--expanded': expanded,
      'sidebar-region--expanded-side': expanded && expandedSide,
      'sidebar-region--resource-main': resourceMain,
      'sidebar-region--open': open,
      'sidebar-region--mobile-host': Boolean(mobile),
      'sidebar-region--desktop': desktop,
      'sidebar-region--external-toggle': Boolean(onTogglePanels),
      'sidebar-region--side-visible': sideVisible,
      'sidebar-region--integrated-side-header': !sideHeader,
    })}>
    {background && <div className="sidebar-region__background" hidden={!conversationVisible}
      style={{ gridArea: 'main-header / main-header / main / main' }}>{background}</div>}
    <div className="sidebar-region__header" tabIndex={-1} ref={headerRef}
      inert={!!mobileExpanded || !mobile && !!expanded && !!expandedSide}>{header}</div>
    {onTogglePanels && <div className="sidebar-region__panels-toggle">
      <button type="button" className="btn btn--ghost btn--icon chat-icon-btn chat-pane__panels-toggle"
        title="Paneles de sesión" aria-label="Paneles de sesión" aria-expanded={sideVisible} onClick={() => onTogglePanels(!sideVisible)}><PanelRight size={16} /></button>
    </div>}
    <div id={`${id}-conversation`} className="sidebar-region__primary" role="region" aria-label="Conversación"
      data-region="main" hidden={!conversationVisible} inert={!presented || !conversationVisible || !!mobileExpanded}>
      {mountConversation && <div className="chat-pane-primary-column">{primary}</div>}
    </div>
    {mobile?.visible && mobile.backdrop}
    <section className="chat-mobile-host" data-mode={mobile?.mode} hidden={Boolean(mobile && !mobile.visible)}
      inert={!presented || Boolean(mobile && !mobile.visible)} aria-label={mobile ? 'Vistas de la sesión' : undefined}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing && event.keyCode !== 229 && mobile) {
          event.preventDefault();
          mobile.close();
        }
      }}>
      {mobile?.chrome}
      <div className="chat-mobile-host__details" hidden={mobile?.area !== 'details'}>{mobile?.details}</div>
      {mobile?.area === 'details' && mobile.detailsFooter}
      <div className="chat-mobile-host__panels" hidden={Boolean(mobile && mobile.area !== 'panels')}
        inert={Boolean(mobile && mobile.area !== 'panels')}>
        <div className="sidebar-region__right-runtime">
          {sideHeader && <div data-region-header="side" hidden={!sideVisible}>{sideHeader}</div>}
          <div className="side-panel__panel" data-region="side" hidden={!sideVisible} inert={!sideVisible}>{side}</div>
        </div>
      </div>
    </section>
    {sideVisible && !mobile && !expanded && resize && <ResizableDivider className="sidebar-column__divider"
      label="Cambiar tamaño del panel" minRatio={.05} maxRatio={.95} measureRatio={resize.measureRatio}
      orientation={dock === 'bottom' || narrow ? 'horizontal' : 'vertical'} splitRatio={resize.ratio} measureSize={resize.measureSize}
      onResize={resize.change} onResizeEnd={resize.commit} />}
  </div>;
}

export function PaneLayout({ layout, subagentHeader, imageLightbox, resetConfirmation }: {
  layout: SidebarRegionProps | null;
  subagentHeader?: ReactNode;
  imageLightbox?: ReactNode;
  resetConfirmation?: ReactNode;
}) {
  if (!layout) return <main className="app-shell app-shell--booting" aria-busy="true" />;
  const content = <><SidebarRegion {...layout} header={subagentHeader ?? layout.header} />
    {layout.presented && <>{imageLightbox}{resetConfirmation}</>}
  </>;
  return subagentHeader ? <section className="chat-subagent-detail">{content}</section> : content;
}
