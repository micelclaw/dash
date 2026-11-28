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

import { useEffect, useMemo, useState, useCallback } from 'react';
import { useLocation, useParams, useNavigate } from 'react-router';
import {
  Globe, Palette, Shield, Search as SearchIcon, HardDrive, Network,
  UserCircle, Brain, Terminal, Lock, AppWindow, Code, Menu,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useSettingsStore } from '@/stores/settings.store';
import { useSecurityStore } from '@/stores/security.store';
import { useAuthStore } from '@/stores/auth.store';
import { useUiPreferencesStore } from '@/stores/ui-preferences.store';
import { useIsMobile } from '@/hooks/use-media-query';
import { useConfigurationAvailability } from '@/hooks/use-configuration-availability';
import {
  SECTION_REGISTRY,
  KNOWN_SECTION_IDS,
  type SettingsGroupId,
} from '@/components/settings/sections';
import { NotFoundSection } from '@/components/settings/sections/NotFoundSection';
import { SECURITY_TABS, normalizeSecuritySettingsTarget, resolveSecurityDestination } from '@/components/settings/sections/SecuritySection';
import { SettingsSidebarGroup } from '@/components/settings/SettingsSidebarGroup';
import { SettingsSidebarSearch } from '@/components/settings/SettingsSidebarSearch';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { SettingsLanding, type LandingGroup } from './SettingsLanding';
import { searchSettings, validateSearchIndex } from './settings-search-index';

interface SidebarItem {
  id: string;
  sectionId: string;
  target: string;
  label: string;
  icon: LucideIcon;
}

interface SidebarGroup {
  id: string;
  label: string;
  icon: LucideIcon;
  description: string;
  /**
   * Distinct accent color for this group's icon. Used in BOTH the
   * sidebar group header and the landing card so the user gets a
   * consistent visual mapping (sky = Cuenta everywhere).
   */
  color: string;
  sections: SidebarItem[];
}

// Per-group accent palette. Picked to be distinct in dark mode and
// to leave the dash's main amber for active/dirty/save UI affordances.
const GROUP_COLORS = {
  account: '#38bdf8',       // sky-400
  appearance: '#f472b6',    // pink-400
  aiAgents: '#a78bfa',      // violet-400
  apps: '#34d399',          // emerald-400
  connectivity: '#22d3ee',  // cyan-400
  system: '#fb923c',        // orange-400
  security: '#f87171',      // red-400
  admin: '#facc15',         // yellow-400
  dev: '#94a3b8',           // slate-400 — muted, not a user-facing group
};

// Items del sidebar de un grupo, derivados del registro de secciones
// (el orden visible = orden de inserción en SECTION_REGISTRY).
function sectionsForGroup(groupId: SettingsGroupId): SidebarItem[] {
  return Object.entries(SECTION_REGISTRY)
    .filter(([, entry]) => entry.meta.group === groupId)
    .map(([id, entry]) => ({ id, sectionId: id, target: `/settings/${id}`, label: entry.meta.label, icon: entry.meta.icon ?? SearchIcon }));
}

const SECURITY_SIDEBAR_ITEMS: SidebarItem[] = SECURITY_TABS.map((tab) => ({
  id: `security:${tab.id}`,
  sectionId: 'security',
  target: tab.id === 'overview' ? '/settings/security' : `/settings/security?security_tab=${tab.id}`,
  label: tab.label,
  icon: tab.icon,
}));

function buildGroups(isAdmin: boolean, configurationAvailable: boolean): SidebarGroup[] {
  const groups: SidebarGroup[] = [
    {
      id: 'account',
      label: 'Account',
      icon: UserCircle,
      color: GROUP_COLORS.account,
      description: 'Your profile, permissions, license and approvals history.',
      sections: sectionsForGroup('account'),
    },
    {
      id: 'appearance',
      label: 'Appearance',
      icon: Palette,
      color: GROUP_COLORS.appearance,
      description: 'Theme, colors, language, keyboard shortcuts and dash notifications.',
      sections: sectionsForGroup('appearance'),
    },
    {
      id: 'ai-agents',
      label: 'AI & Agents',
      icon: Brain,
      color: GROUP_COLORS.aiAgents,
      description: 'AI models, voice, tools, memory, sessions, learned preferences and channel behavior.',
      sections: sectionsForGroup('ai-agents'),
    },
    {
      id: 'apps',
      label: 'Apps',
      icon: AppWindow,
      color: GROUP_COLORS.apps,
      description: 'Mail, calendar, photos, feeds, search, digest and duplicates.',
      sections: sectionsForGroup('apps'),
    },
    {
      id: 'connectivity',
      label: 'Connectivity',
      icon: Network,
      color: GROUP_COLORS.connectivity,
      description: 'Sync with external services, local network and OpenClaw Gateway configuration.',
      sections: sectionsForGroup('connectivity'),
    },
    {
      id: 'system',
      label: 'System',
      icon: HardDrive,
      color: GROUP_COLORS.system,
      description: 'Storage, database, energy, services, sensors and automation.',
      sections: sectionsForGroup('system'),
    },
    {
      id: 'security',
      label: 'Security',
      icon: Shield,
      color: GROUP_COLORS.security,
      description: 'Unified execution policy, approvals, isolation, runtime state and audit.',
      sections: [
        ...SECURITY_SIDEBAR_ITEMS,
        ...sectionsForGroup('security').filter((item) => item.sectionId !== 'security'),
      ],
    },
  ];
  if (isAdmin) {
    groups.push({
      id: 'admin',
      label: 'Administration',
      icon: Lock,
      color: GROUP_COLORS.admin,
      description: 'Users, observability (logs/telemetry/env), secrets and raw JSON editor.',
      sections: [
        ...sectionsForGroup('admin'),
        // 'raw' es la página standalone /settings/raw (no vive en el
        // registro de secciones) — su item de sidebar se añade aquí.
        { id: 'raw', sectionId: 'raw', target: '/settings/raw', label: 'Raw JSON', icon: Terminal },
      ],
    });
  }
  // Dev group — only visible in development builds (not shipped in
  // production). Contains internal/debugging tools that would confuse
  // end-users. Gated by Vite's import.meta.env.DEV (true when running
  // `pnpm dev`, false after `pnpm build`).
  if (import.meta.env.DEV) {
    groups.push({
      id: 'dev',
      label: 'Dev',
      icon: Code,
      color: GROUP_COLORS.dev,
      description: 'Developer tools. Not visible in production builds.',
      sections: sectionsForGroup('dev'),
    });
  }
  return configurationAvailable ? groups : groups.map(group => ({ ...group, sections: group.sections.filter(item => item.sectionId !== 'configuration-migration') }));
}

// ── Section ID redirects (back-compat for bookmarks) ─────────────
//
// Security control-plane URLs redirect only when the unified destination
// exposes the same control. Standalone surfaces with different semantics —
// notably Channel commands versus host command profiles — remain registered
// and visible so bookmarks never land on an unrelated policy editor.
const SECTION_REDIRECTS: Record<string, string> = {
  sandbox: 'security?security_tab=isolation',
  'browser-config': 'security?security_tab=browser-safety',
  'approvals-forwarding': 'security?security_tab=approval-delivery',
  'approvals-history': 'security?security_tab=audit-log',
  'tool-access-defaults': 'security?security_tab=tool-policy',
  'chat-tools': 'security?security_tab=tool-policy',
};

// La fuente de verdad de los IDs de sección y sus componentes es el
// registro `SECTION_REGISTRY` en components/settings/sections/index.ts —
// añadir una sección = una entrada allí (component + meta).

function renderSection(section: string) {
  const Entry = SECTION_REGISTRY[section]?.component;
  if (Entry) return <Entry />;
  // Unknown ID → explicit NotFound with suggestions, instead of
  // silently rendering General (which used to mask URL typos).
  return <NotFoundSection requestedId={section} knownIds={KNOWN_SECTION_IDS} />;
}

function findGroupForSection(groups: SidebarGroup[], sectionId: string): string | null {
  for (const g of groups) {
    if (g.sections.some((s) => s.sectionId === sectionId)) return g.id;
  }
  return null;
}

export function Component() {
  const { section } = useParams<{ section?: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const isMobile = useIsMobile();
  const configurationAvailability = useConfigurationAvailability();

  const fetchSettings = useSettingsStore((s) => s.fetchSettings);
  const fetchConfig = useSecurityStore((s) => s.fetchConfig);
  const loading = useSettingsStore((s) => s.loading);
  const settings = useSettingsStore((s) => s.settings);
  const remoteConflicts = useSettingsStore((s) => s.remoteConflicts);
  const userRole = useAuthStore((s) => s.user?.role);
  const syncedExpandedGroups = useUiPreferencesStore((s) => s.preferences.settings_groups);
  const saveExpandedState = useUiPreferencesStore((s) => s.setSettingsGroups);
  const isAdmin = userRole === 'owner' || userRole === 'admin';

  const GROUPS = useMemo(() => buildGroups(isAdmin, configurationAvailability.available), [isAdmin, configurationAvailability.available]);

  // Effective active section: undefined → landing. Apply redirects only for
  // legacy controls that have a semantics-preserving destination.
  const rawSection = section;
  const redirectTarget = rawSection ? SECTION_REDIRECTS[rawSection] : undefined;
  const redirectedSection = redirectTarget?.split('?')[0] ?? rawSection;

  useEffect(() => {
    if (redirectTarget) {
      navigate(`/settings/${redirectTarget}`, { replace: true });
    }
  }, [redirectTarget, navigate]);

  // Raw editor lives at /settings/raw and renders a standalone page —
  // when someone navigates to it from the sidebar we just route there.
  useEffect(() => {
    if (redirectedSection === 'raw') {
      navigate('/settings/raw', { replace: false });
    }
  }, [redirectedSection, navigate]);

  const activeSection = redirectedSection;
  const conflictNotice = activeSection && remoteConflicts[activeSection] ? <div role="status" data-testid="settings-remote-conflict" className="mb-4 rounded border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-[var(--text)]">
    <p>Esta sección cambió en el servidor. Tu borrador se ha conservado.</p>
    <p className="mt-1 text-xs text-[var(--text-muted)]">Guardar puede reemplazar los cambios de esa sección en el servidor. Descarta el borrador para cargar su versión actual.</p>
  </div> : null;
  const activeTarget = normalizeSecuritySettingsTarget(`${location.pathname}${location.search}`);

  // Sidebar group expanded state — accordion: at most one open.
  // The per-user server preference is a record; keep only the first
  // expanded group for the current accordion layout.
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const g of GROUPS) init[g.id] = false;
    return init;
  });

  useEffect(() => {
    const firstOpen = Object.entries(syncedExpandedGroups).find(([, open]) => open)?.[0];
    setExpandedGroups(Object.fromEntries(GROUPS.map(group => [group.id, group.id === firstOpen])));
  }, [syncedExpandedGroups, GROUPS]);

  // Helper: produce a record with only `groupId` open (or all closed
  // if `groupId` is null). Accordion behavior.
  const singleExpanded = useCallback(
    (groupId: string | null): Record<string, boolean> => {
      const next: Record<string, boolean> = {};
      for (const g of GROUPS) next[g.id] = g.id === groupId;
      return next;
    },
    [GROUPS],
  );

  // Auto-expand the group containing the active section whenever it
  // changes (e.g. on initial mount or after a redirect). Closes any
  // previously open group.
  useEffect(() => {
    if (!activeSection) return;
    const groupId = findGroupForSection(GROUPS, activeSection);
    if (!groupId) return;
    setExpandedGroups((prev) => {
      if (prev[groupId]) return prev;
      const next = singleExpanded(groupId);
      saveExpandedState(next);
      return next;
    });
  }, [activeSection, GROUPS, singleExpanded, saveExpandedState]);

  const toggleGroup = useCallback(
    (groupId: string) => {
      setExpandedGroups((prev) => {
        // If clicking the already-open group, close it. Otherwise
        // open this one and close every other.
        const next = prev[groupId] ? singleExpanded(null) : singleExpanded(groupId);
        saveExpandedState(next);
        return next;
      });
    },
    [singleExpanded, saveExpandedState],
  );

  // Search state.
  const [searchQuery, setSearchQuery] = useState('');
  // Móvil: drawer lateral con la misma nav que escritorio (sustituye al <select> feo).
  const [navOpen, setNavOpen] = useState(false);
  const [drawerNavigationTarget, setDrawerNavigationTarget] = useState<string | null>(null);
  const selectFromDrawer = useCallback((target: string) => {
    setDrawerNavigationTarget(target);
    setNavOpen(false);
  }, []);
  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const results = searchSettings(searchQuery).filter(result => result.entry.sectionId !== 'configuration-migration' || configurationAvailability.available);
    // Filter out admin-only results when not admin.
    return isAdmin ? results : results.filter((r) => r.entry.groupId !== 'admin' && r.entry.sectionId !== 'devices');
  }, [searchQuery, isAdmin, configurationAvailability.available]);

  useEffect(() => {
    fetchSettings();
    fetchConfig();
  }, [fetchSettings, fetchConfig]);

  // Dev-only: warn on console if the search index has drifted from the
  // section registry. Keeps drift detectable without a test runner.
  useEffect(() => {
    // 'raw' no está en SECTION_REGISTRY (es una página standalone a la que se
    // redirige, ver useEffect de redirectedSection), pero SÍ es un destino de
    // búsqueda válido; lo incluimos para que el checker no lo marque fantasma.
    if (import.meta.env.DEV) validateSearchIndex([...KNOWN_SECTION_IDS, 'raw', 'devices']);
  }, []);

  if (loading && !settings) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          color: 'var(--text-dim)',
          fontFamily: 'var(--font-sans)',
          fontSize: '0.875rem',
        }}
      >
        Loading settings...
      </div>
    );
  }

  // Build the LandingGroup[] for the cards view.
  const landingGroups: LandingGroup[] = GROUPS.map((g) => ({
    id: g.id,
    label: g.label,
    icon: g.icon,
    description: g.description,
    firstSectionPath: g.sections[0]?.target ?? '/settings/general',
    sectionCount: g.sections.length,
    color: g.color,
  }));

  // Nav lateral compartida (escritorio + drawer móvil). `onPick` cierra el drawer al
  // elegir sección; en escritorio no se pasa. Es EXACTAMENTE la misma nav (búsqueda +
  // árbol de grupos) para que móvil se vea igual que el side panel, no un <select>.
  const renderNavTree = (onPick?: (target: string) => void) => (
    <>
      <SettingsSidebarSearch query={searchQuery} onQueryChange={setSearchQuery} />

      {searchQuery.trim() ? (
        /* ── Flat search results view ── */
        <div>
          {searchResults.length === 0 ? (
            <div style={{ padding: '12px 8px', color: 'var(--text-muted)', fontSize: '0.75rem' }}>
              No results for «{searchQuery}»
            </div>
          ) : (
            searchResults.map((r) => {
              const group = GROUPS.find((g) => g.id === r.entry.groupId);
              const item = group?.sections.find((s) => s.target === normalizeSecuritySettingsTarget(r.entry.path ?? `/settings/${r.entry.sectionId}`))
                ?? group?.sections.find((s) => s.sectionId === r.entry.sectionId);
              const Icon = item?.icon ?? SearchIcon;
              const target = r.entry.path ?? `/settings/${r.entry.sectionId}`;
              const pageTarget = normalizeSecuritySettingsTarget(target);
              const isActive = activeTarget === pageTarget;
              const targetLabel = r.entry.path && target !== pageTarget ? r.entry.label : item?.label ?? r.entry.label;
              const matchHint =
                r.match.field === 'label'
                  ? group?.label
                  : `${group?.label ?? ''} · matches: ${r.match.term}`;
              return (
                <button
                  key={r.entry.path ?? r.entry.sectionId}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => {
                    navigate(target, { replace: r.entry.sectionId !== 'devices' });
                    setSearchQuery('');
                    onPick?.(target);
                  }}
                  style={{
                    display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2,
                    width: '100%', padding: '8px 12px',
                    background: isActive ? 'var(--surface-hover)' : 'transparent',
                    border: 'none', borderRadius: 'var(--radius-md)',
                    color: isActive ? 'var(--amber)' : 'var(--text-dim)',
                    fontSize: '0.8125rem', fontFamily: 'var(--font-sans)',
                    cursor: 'pointer', textAlign: 'left', marginBottom: 2,
                  }}
                  onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.background = 'var(--surface)'; }}
                  onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.background = 'transparent'; }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Icon size={14} />
                    <span>{targetLabel}</span>
                  </span>
                  {matchHint && (
                    <span style={{
                      fontSize: '0.625rem',
                      color: r.match.field === 'label' ? 'var(--text-muted)' : 'var(--amber)',
                      marginLeft: 22,
                    }}>
                      {matchHint}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      ) : (
        /* ── Grouped tree view ── */
        <>
          <button
            type="button"
            onClick={() => { navigate('/settings', { replace: true }); onPick?.('/settings'); }}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, width: '100%',
              padding: '8px 12px', marginBottom: 6,
              background: !activeSection ? 'var(--surface-hover)' : 'transparent',
              border: 'none', borderRadius: 'var(--radius-md)',
              color: !activeSection ? 'var(--amber)' : 'var(--text-dim)',
              fontSize: '0.8125rem', fontFamily: 'var(--font-sans)',
              cursor: 'pointer', textAlign: 'left',
            }}
            onMouseEnter={(e) => { if (activeSection) e.currentTarget.style.background = 'var(--surface)'; }}
            onMouseLeave={(e) => { if (activeSection) e.currentTarget.style.background = 'transparent'; }}
          >
            <Globe size={14} />
            <span>Home</span>
          </button>

          {GROUPS.map((group) => (
            <SettingsSidebarGroup
              key={group.id}
              id={group.id}
              label={group.label}
              icon={group.icon}
              color={group.color}
              expanded={!!expandedGroups[group.id]}
              onToggle={() => toggleGroup(group.id)}
              count={group.sections.length}
            >
              {group.sections.map((item) => {
                const Icon = item.icon;
                const isActive = activeTarget === item.target;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => { navigate(item.target, { replace: true }); onPick?.(item.target); }}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 8, width: '100%',
                      padding: '6px 10px',
                      background: isActive ? 'var(--surface-hover)' : 'transparent',
                      border: 'none', borderRadius: 'var(--radius-sm)',
                      color: isActive ? 'var(--amber)' : 'var(--text-dim)',
                      fontSize: '0.75rem', fontFamily: 'var(--font-sans)',
                      cursor: 'pointer', textAlign: 'left', marginBottom: 1,
                    }}
                    onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.background = 'var(--surface)'; }}
                    onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.background = 'transparent'; }}
                  >
                    <Icon size={13} />
                    <span style={{ flex: 1 }}>{item.label}</span>
                  </button>
                );
              })}
            </SettingsSidebarGroup>
          ))}
        </>
      )}
    </>
  );

  // Etiqueta de la sección activa (para la cabecera móvil junto a la hamburguesa).
  const activeSectionLabel = activeSection
    ? GROUPS.flatMap((g) => g.sections).find((s) => s.target === activeTarget)?.label
      ?? GROUPS.flatMap((g) => g.sections).find((s) => s.sectionId === activeSection)?.label
      ?? 'Settings'
    : 'Settings';

  // Mobile: hamburguesa que abre el mismo side panel (drawer) que en escritorio.
  if (isMobile) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden', fontFamily: 'var(--font-sans)' }}>
        {/* Cabecera móvil: hamburguesa que despliega el side panel + título de la sección. */}
        <div
          style={{
            position: 'sticky', top: 0, zIndex: 5,
            background: 'var(--card)', borderBottom: '1px solid var(--border)',
            padding: '8px 12px', display: 'flex', alignItems: 'center', gap: 10,
          }}
        >
          <button
            type="button"
            onClick={() => setNavOpen(true)}
            aria-label="Open settings menu"
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              width: 36, height: 36, flexShrink: 0,
              background: 'transparent', border: '1px solid var(--border)',
              borderRadius: 'var(--radius-md)', color: 'var(--text)', cursor: 'pointer',
            }}
          >
            <Menu size={18} />
          </button>
          <span style={{ fontSize: '0.9375rem', fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {activeSectionLabel}
          </span>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>
          {conflictNotice}
          {activeSection ? renderSection(activeSection) : <SettingsLanding groups={landingGroups} />}
        </div>

        {/* Drawer lateral: MISMA nav que escritorio (búsqueda + árbol de grupos). El
            paddingTop deja hueco para la X de cierre que aporta SheetContent. */}
        <Sheet open={navOpen} onOpenChange={setNavOpen}>
          <SheetContent side="left" style={{ width: 280, padding: '8px 8px 14px', paddingTop: 'calc(44px + env(safe-area-inset-top, 0px))', overflowY: 'auto' }} aria-describedby={undefined} onCloseAutoFocus={event => {
            const picked = drawerNavigationTarget;
            setDrawerNavigationTarget(null);
            if (!picked) return;
            const [pathname, query = ''] = picked.split('?');
            if (pathname !== '/settings/security') return;
            const { target } = resolveSecurityDestination(new URLSearchParams(query).get('security_tab'));
            const heading = target ? document.getElementById(target) : null;
            if (heading) {
              event.preventDefault();
              const focused = document.activeElement;
              if (!focused || !heading.closest('main')?.contains(focused)) heading.focus({ preventScroll: true });
            }
          }}>
            <div style={{ width: '100%' }}>
              {renderNavTree(selectFromDrawer)}
            </div>
          </SheetContent>
        </Sheet>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', height: '100%', overflow: 'hidden', fontFamily: 'var(--font-sans)' }}>
      <nav
        aria-label="Settings navigation"
        style={{
          width: 220,
          flexShrink: 0,
          borderRight: '1px solid var(--border)',
          padding: '14px 8px',
          overflowY: 'auto',
        }}
      >
        {renderNavTree()}
      </nav>

      {/* Content */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '24px 32px',
          position: 'relative',
        }}
      >
        {conflictNotice}
        {activeSection ? renderSection(activeSection) : <SettingsLanding groups={landingGroups} />}
      </div>
    </div>
  );
}
