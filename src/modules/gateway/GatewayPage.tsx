/**
 * Copyright (c) 2026 Micelclaw (Víctor García Valdunciel)
 * All rights reserved.
 *
 * This file is part of Micelclaw OS and is proprietary software.
 * Unauthorized copying, modification, distribution, or use of this
 * file, via any medium, is strictly prohibited.
 *
 * See LICENSE in the root of this repository for full terms.
 * https://micelclaw.com
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { useIsMobile } from '@/hooks/use-media-query';
import { handleSpaAnchorClick } from '@/lib/nav';
import { useAuthStore } from '@/stores/auth.store';
import { useGatewayStore } from '@/stores/gateway.store';
import { OverviewTab } from './tabs/OverviewTab';
import { ChannelsTab } from './tabs/ChannelsTab';
import { ModelsTab } from './tabs/ModelsTab';
import { DevicesTab } from './tabs/DevicesTab';
import { NativeGatewayManagement, NativeSessionPreview } from './tabs/NativeGatewayManagement';
import { SessionsTab } from './tabs/SessionsTab';
import { NativeSessionDetails } from './tabs/NativeSessionDetails';
import { PersonalAutomationsTab } from './tabs/PersonalAutomationsTab';
import { nativeAutomationSelection } from './tabs/native-gateway-navigation';
import { ConfigHealthBanner } from './components/ConfigHealthBanner';
import type { GatewayTab } from './types';
import { openOpenclawControlUi } from '@/services/openclaw-control-ui.service';

const TABS: { key: GatewayTab; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'channels', label: 'Channels' },
  { key: 'models', label: 'Models' },
  { key: 'sessions', label: 'Sesiones' },
  { key: 'cron', label: 'Automatizaciones' },
  { key: 'devices', label: 'Devices' },
];

export function Component() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const role = useAuthStore((state) => state.user?.role);
  const admin = role === 'owner' || role === 'admin';
  const tabs = admin ? TABS : TABS.filter(tab => tab.key === 'sessions' || tab.key === 'cron');
  const requestedTab = searchParams.get('tab');
  const oldAutomationTab = requestedTab === 'heartbeat' || requestedTab === 'automations';
  const requested = oldAutomationTab ? 'cron' : requestedTab;
  const initialTab = tabs.find((tab) => tab.key === requested)?.key ?? (admin ? 'overview' : 'sessions');
  const activeTab = initialTab;
  const [hoveredTab, setHoveredTab] = useState<GatewayTab | null>(null);
  const [openingControlUi, setOpeningControlUi] = useState(false);
  const controlUiOpening = useRef(false);

  const fetchSnapshot = useGatewayStore(state => state.fetchSnapshot);
  const statusLoading = useGatewayStore(state => state.statusLoading);
  const hasStatus = useGatewayStore(state => Boolean(state.status));
  const nativeTab = initialTab === 'sessions' || initialTab === 'cron' ? initialTab : null;
  const selectedKey = nativeTab === 'sessions' ? searchParams.get('session_key') : null;
  const selectedId = nativeTab === 'sessions' ? searchParams.get('session_id') : null;
  const selectedRunJob = selectedKey ? searchParams.get('job_id') ?? undefined : undefined;
  const selectedRunId = selectedKey ? searchParams.get('run_id') ?? undefined : undefined;
  const selectedAutomation = nativeTab === 'cron' ? nativeAutomationSelection(searchParams) : undefined;
  const preview = searchParams.get('preview') === '1';
  const hostOwner = useAuthStore((state) => state.logoutState === 'idle' && state.user
    ? `${state.user.id}:${state.sessionGeneration}` : null);
  const [retainedAutomationOwner, setRetainedAutomationOwner] = useState<string>();
  const showAutomation = nativeTab === 'cron' || (nativeTab === null && retainedAutomationOwner === hostOwner);
  const personalView = nativeTab !== null;
  const needsLegacyAvailability = !personalView && activeTab !== 'overview' && activeTab !== 'channels' && activeTab !== 'devices';

  function navigateFromManagement(href: string) {
    if (nativeTab === 'cron' && hostOwner) setRetainedAutomationOwner(hostOwner);
    void navigate(href);
  }

  // Logs tab moved to Activity Center — preserve old bookmarks.
  useEffect(() => {
    if (searchParams.get('tab') === 'logs') {
      navigate('/activity?tab=gateway', { replace: true });
    } else if (oldAutomationTab) {
      const next = new URLSearchParams(searchParams);
      next.set('tab', 'cron');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, navigate, oldAutomationTab, setSearchParams]);

  useEffect(() => {
    if (needsLegacyAvailability) void fetchSnapshot();
  }, [fetchSnapshot, needsLegacyAvailability]);

  // Sync tab to URL
  const tabQuery = (tab: GatewayTab) => {
    const query = new URLSearchParams();
    if (tab !== 'overview') query.set('tab', tab);
    return query;
  };
  const handleTabChange = (tab: GatewayTab) => {
    setSearchParams(tabQuery(tab));
  };
  const handleOpenControlUi = useCallback(async () => {
    if (controlUiOpening.current) return;
    controlUiOpening.current = true;
    setOpeningControlUi(true);
    try { await openOpenclawControlUi(); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'No se pudo abrir la Control UI'); }
    finally {
      controlUiOpening.current = false;
      setOpeningControlUi(false);
    }
  }, []);

  if (needsLegacyAvailability && statusLoading && !hasStatus) {
    return (
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        color: 'var(--text-dim)',
        fontSize: '0.875rem',
      }}>
        Loading gateway...
      </div>
    );
  }

  // Devices grows with its disclosures. The Shell scrolls its route outlet.
  const devicesInFlow = admin && activeTab === 'devices';
  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      ...(devicesInFlow ? { flexShrink: 0 } : { height: '100%', overflow: 'hidden' }),
    }}>
      {/* Header */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: isMobile ? '10px 12px' : '12px 16px',
        borderBottom: '1px solid var(--border)',
        flexShrink: 0,
        ...(isMobile ? { flexWrap: 'wrap' as const, gap: 8 } : {}),
      }}>
        {/* Tabs (the page-level title is rendered by Shell.tsx — no need
            to duplicate it here) */}
        <div style={{
          display: 'flex',
          gap: isMobile ? 2 : 4,
          ...(isMobile ? {
            width: '100%',
            overflowX: 'auto' as const,
            WebkitOverflowScrolling: 'touch' as const,
          } : {}),
        }}>
          {tabs.map(tab => {
            const isActive = activeTab === tab.key;
            const isHovered = hoveredTab === tab.key;
            const query = tabQuery(tab.key).toString();
            return (
              <a
                key={tab.key}
                href={query ? `/gateway?${query}` : '/gateway'}
                aria-current={isActive ? 'page' : undefined}
                onClick={(e) => handleSpaAnchorClick(e, () => handleTabChange(tab.key))}
                onMouseEnter={() => setHoveredTab(tab.key)}
                onMouseLeave={() => setHoveredTab(null)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  textDecoration: 'none',
                  background: isActive
                    ? 'var(--amber-dim)'
                    : isHovered
                      ? 'var(--surface-hover)'
                      : 'transparent',
                  color: isActive
                    ? 'var(--amber)'
                    : 'var(--text-dim)',
                  border: 'none',
                  borderRadius: 'var(--radius-sm)',
                  padding: isMobile ? '5px 10px' : '5px 12px',
                  fontSize: isMobile ? '0.75rem' : '0.8125rem',
                  fontWeight: isActive ? 600 : 400,
                  cursor: 'pointer',
                  transition: 'var(--transition-fast)',
                  fontFamily: 'var(--font-sans)',
                  whiteSpace: 'nowrap',
                  flex: isMobile ? 1 : undefined,
                  justifyContent: isMobile ? 'center' : undefined,
                }}
              >
                {tab.label}
              </a>
            );
          })}
        </div>
      </div>

      {/* Config-health banner — solo aparece si hay orphans en openclaw.json */}
      {admin && needsLegacyAvailability && <ConfigHealthBanner />}

      {/* Tab content */}
      <div style={devicesInFlow ? undefined : { flex: 1, overflow: 'hidden' }}>
        {admin && activeTab === 'overview' &&
          <OverviewTab openingControlUi={openingControlUi} onOpenControlUi={() => void handleOpenControlUi()} />}
        {admin && activeTab === 'channels' && <ChannelsTab />}
        {admin && activeTab === 'models' && <ModelsTab />}
        {selectedAutomation === null && <section className="space-y-3 p-6">
          <p role="status">El enlace no identifica un trabajo y una ejecución válidos.</p>
          <button type="button" className="text-primary underline" onClick={() => handleTabChange('cron')}>Ver Automatizaciones</button>
        </section>}
        {!admin && nativeTab === 'cron' && hostOwner && selectedAutomation !== null &&
          <PersonalAutomationsTab key={hostOwner} selection={selectedAutomation} />}
        {admin && showAutomation && selectedAutomation !== null && <div hidden={nativeTab !== 'cron'} className="h-full">
          <NativeGatewayManagement key={JSON.stringify(['cron', selectedAutomation?.jobId, selectedAutomation?.runId])}
            surface="automations" selectedAutomation={selectedAutomation} visible={nativeTab === 'cron'}
            onGatewayNavigate={navigateFromManagement} />
        </div>}
        {nativeTab === 'sessions' && !(selectedKey && selectedId) && hostOwner &&
          <SessionsTab key={hostOwner} identity={hostOwner} />}
        {selectedKey && selectedId && hostOwner && (preview ? <NativeSessionPreview sessionKey={selectedKey} sessionId={selectedId} />
          : <NativeSessionDetails key={JSON.stringify([hostOwner, selectedKey, selectedId, selectedRunJob, selectedRunId])}
            sessionKey={selectedKey} sessionId={selectedId} identity={hostOwner} jobId={selectedRunJob} runId={selectedRunId} />)}
        {devicesInFlow && <DevicesTab />}
      </div>
    </div>
  );
}
