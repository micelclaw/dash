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

import { useState, useEffect, useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import { useSettingsStore } from '@/stores/settings.store';
import { applyTheme, applyAccentColor, applyBackground, isLightThemeId } from '@/hooks/use-theme';
import { SettingSection } from '../SettingSection';
import { SettingSelect } from '../SettingSelect';
import { SettingToggle } from '../SettingToggle';
import { SaveBar } from '../SaveBar';
import { SettingsBlock } from '../shared/SettingsBlock';
import * as gwService from '@/services/gateway.service';
import type { UiConfig } from '@/services/gateway.service';
import { MODULES } from '@/config/modules';
import { BACKGROUND_TEXTURES } from '@/config/backgrounds';

// Settings module excluded — selecting it as default would create a
// circular UX (you'd land where you're configuring it).
const DEFAULT_MODULE_BLACKLIST = new Set(['settings']);

/**
 * Build the Default Module dropdown options dynamically from the
 * registry so adding a new module to config/modules.ts doesn't
 * require a separate edit here. Sorted alphabetically within each
 * group, with ungrouped (top-level) modules first.
 */
function buildModuleOptions(): { value: string; label: string }[] {
  const opts: { value: string; label: string }[] = [];
  const grouped = new Map<string, typeof MODULES>();
  const ungrouped: typeof MODULES = [];
  for (const m of MODULES) {
    if (DEFAULT_MODULE_BLACKLIST.has(m.id)) continue;
    if (m.group === null || m.group === undefined) {
      ungrouped.push(m);
    } else {
      const arr = grouped.get(m.group) ?? [];
      arr.push(m);
      grouped.set(m.group, arr);
    }
  }
  // Top-level first (preserve declaration order, that's the expected nav order)
  for (const m of ungrouped) opts.push({ value: m.id, label: m.label });
  // Then groups, alphabetical inside each
  for (const [group, mods] of grouped) {
    const sorted = [...mods].sort((a, b) => a.label.localeCompare(b.label));
    for (const m of sorted) opts.push({ value: m.id, label: `${group}: ${m.label}` });
  }
  return opts;
}

const ACCENT_PRESETS = [
  { color: '#d4a017', label: 'Amber' },
  { color: '#22c55e', label: 'Green' },
  { color: '#3b82f6', label: 'Blue' },
  { color: '#a855f7', label: 'Purple' },
  { color: '#ef4444', label: 'Red' },
  { color: '#f97316', label: 'Orange' },
  { color: '#14b8a6', label: 'Teal' },
  { color: '#ec4899', label: 'Pink' },
  { color: '#06b6d4', label: 'Cyan' },
];

const BACKGROUND_COLOR_PRESETS = [
  '#06060a', '#0a0e1a', '#100c0a', '#080c0a', '#0c0a10', '#11131c',
];

export function DashSection() {
  const settings = useSettingsStore((s) => s.settings);
  const dirty = useSettingsStore((s) => s.dirty);
  const setLocalValue = useSettingsStore((s) => s.setLocalValue);
  const updateSection = useSettingsStore((s) => s.updateSection);
  const resetSection = useSettingsStore((s) => s.resetSection);
  const [saving, setSaving] = useState(false);

  const moduleOptions = useMemo(buildModuleOptions, []);

  if (!settings) return null;
  const d = settings.dash;

  const handleSave = async () => {
    setSaving(true);
    try {
      await updateSection('dash', settings.dash as unknown as Record<string, unknown>);
      toast.success('Dash saved');
    } catch {
      toast.error('Failed to save settings');
    }
    setSaving(false);
  };

  return (
    <>
      <SettingSection title="Dashboard" description="Appearance and layout preferences.">
        {/* Theme pills */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', borderBottom: '1px solid var(--border)' }}>
          <div>
            <div style={{ fontSize: '0.875rem', fontWeight: 500, color: 'var(--text)', fontFamily: 'var(--font-sans)' }}>Theme</div>
          </div>
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {([
              { id: 'dark', label: 'Dark', dot: '#0c0c12' },
              { id: 'light', label: 'Light', dot: '#e0ded8' },
              { id: 'midnight', label: 'Midnight', dot: '#101828' },
              { id: 'ember', label: 'Ember', dot: '#1a1410' },
              { id: 'moss', label: 'Moss', dot: '#0e1410' },
              { id: 'lucid', label: 'Lucid', dot: '#12101a' },
              { id: 'blush', label: 'Blush', dot: '#e7c5cf' },
            ] as const).map(({ id, label, dot }) => {
              const isActive = d.theme === id;
              return (
                <button
                  key={id}
                  onClick={() => setLocalValue('dash.theme', id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                    height: 30,
                    padding: '0 10px',
                    background: isActive ? 'var(--amber)' : 'var(--surface)',
                    color: isActive ? '#06060a' : 'var(--text-dim)',
                    border: isActive ? 'none' : '1px solid var(--border)',
                    borderRadius: 'var(--radius-md)',
                    fontSize: '0.75rem',
                    fontFamily: 'var(--font-sans)',
                    cursor: 'pointer',
                    fontWeight: isActive ? 600 : 400,
                  }}
                >
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: dot, border: '1px solid rgba(128,128,128,0.3)', flexShrink: 0 }} />
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Accent Color */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', borderBottom: '1px solid var(--border)' }}>
          <div>
            <div style={{ fontSize: '0.875rem', fontWeight: 500, color: 'var(--text)', fontFamily: 'var(--font-sans)' }}>Accent Color</div>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {ACCENT_PRESETS.map((p) => (
              <button
                key={p.color}
                title={p.label}
                onClick={() => setLocalValue('dash.accent_color', p.color)}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: '50%',
                  background: p.color,
                  border: d.accent_color === p.color ? '2px solid var(--text)' : '2px solid transparent',
                  cursor: 'pointer',
                  padding: 0,
                }}
              />
            ))}
            <input
              type="color"
              value={d.accent_color}
              onChange={(e) => setLocalValue('dash.accent_color', e.target.value)}
              style={{
                width: 24,
                height: 24,
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                padding: 0,
              }}
              title="Custom color"
            />
          </div>
        </div>

        {/* Background: none / custom color / bundled texture */}
        <div style={{ padding: '12px 0', borderBottom: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: '0.875rem', fontWeight: 500, color: 'var(--text)', fontFamily: 'var(--font-sans)' }}>Background</div>
              <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', marginTop: 2 }}>
                Solid color or a bundled texture behind the whole dash
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <button
                onClick={() => setLocalValue('dash.background', { type: 'none', value: '' })}
                style={{
                  height: 26, padding: '0 10px',
                  background: (!d.background || d.background.type === 'none') ? 'var(--amber)' : 'var(--surface)',
                  color: (!d.background || d.background.type === 'none') ? '#06060a' : 'var(--text-dim)',
                  border: '1px solid var(--border)', borderRadius: 'var(--radius-md)',
                  fontSize: '0.75rem', fontFamily: 'var(--font-sans)', cursor: 'pointer',
                }}
              >
                None
              </button>
              {BACKGROUND_COLOR_PRESETS.map((c) => (
                <button
                  key={c}
                  title={c}
                  onClick={() => setLocalValue('dash.background', { type: 'color', value: c })}
                  style={{
                    width: 24, height: 24, borderRadius: '50%', background: c,
                    border: d.background?.type === 'color' && d.background.value === c
                      ? '2px solid var(--text)'
                      : '1px solid var(--border)',
                    cursor: 'pointer', padding: 0,
                  }}
                />
              ))}
              <input
                type="color"
                value={d.background?.type === 'color' ? d.background.value : '#06060a'}
                onChange={(e) => setLocalValue('dash.background', { type: 'color', value: e.target.value })}
                title="Custom background color"
                style={{ width: 24, height: 24, border: 'none', background: 'transparent', cursor: 'pointer', padding: 0 }}
              />
            </div>
          </div>

          {/* Texture gallery */}
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            {BACKGROUND_TEXTURES
              .filter((t) => t.theme === (isLightThemeId(d.theme) ? 'light' : 'dark'))
              .map((t) => {
              const isActive = d.background?.type === 'texture' && d.background.value === t.file;
              return (
                <button
                  key={t.id}
                  onClick={() => setLocalValue('dash.background', { type: 'texture', value: t.file, overlay: d.background?.overlay })}
                  title={t.label}
                  style={{
                    width: 76, height: 48, padding: 0, overflow: 'hidden',
                    border: isActive ? '2px solid var(--amber)' : '1px solid var(--border)',
                    borderRadius: 'var(--radius-md)', cursor: 'pointer',
                    background: 'var(--surface)', position: 'relative',
                  }}
                >
                  <img
                    src={`/backgrounds/${t.file}`}
                    alt={t.label}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                  <span style={{
                    position: 'absolute', bottom: 2, left: 4,
                    fontSize: '0.5625rem', color: '#cbd5e1',
                    textShadow: '0 1px 2px rgba(0,0,0,0.8)',
                    fontFamily: 'var(--font-sans)',
                  }}>
                    {t.label}
                  </span>
                </button>
              );
            })}
          </div>
          {d.background?.type === 'texture' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12 }}>
              <span style={{ fontSize: '0.8125rem', color: 'var(--text-dim)', minWidth: 110 }}>Texture overlay</span>
              <input
                type="range" min={0} max={0.95} step={0.05}
                value={d.background.overlay ?? 0.6}
                onChange={(e) => setLocalValue('dash.background', { ...d.background, overlay: parseFloat(e.target.value) })}
                style={{ flex: 1, accentColor: 'var(--amber)', cursor: 'pointer' }}
                title="Opacidad del velo del tema sobre la textura (preview en vivo)"
              />
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', minWidth: 38, textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
                {Math.round((d.background.overlay ?? 0.6) * 100)}%
              </span>
            </div>
          )}
        </div>

        <SettingToggle
          label="Start with sidebar collapsed"
          checked={d.sidebar_collapsed}
          onChange={(v) => setLocalValue('dash.sidebar_collapsed', v)}
        />

        <SettingSelect
          label="Default Module"
          description="Module to show when you open Claw Dash"
          value={d.default_module === 'firefly' || d.default_module === 'solidinvoice' ? 'finance' : d.default_module}
          options={moduleOptions}
          onChange={(v) => setLocalValue('dash.default_module', v)}
        />
      </SettingSection>

      <SaveBar visible={!!dirty.dash} saving={saving} onSave={handleSave} onDiscard={() => {
        resetSection('dash');
        const restored = useSettingsStore.getState().settings;
        if (restored?.dash) {
          applyTheme(restored.dash.theme);
          applyAccentColor(restored.dash.accent_color);
          applyBackground(restored.dash.background, restored.dash.theme);
        }
      }} />

      {/* Ola 7 (oc7-3) — OpenClaw branding (advanced) */}
      <OpenclawBrandingBlock />
    </>
  );
}

// ─── OpenClaw Branding (Ola 7, oc7-3) ───────────────────────────────
//
// Collapsible block for the remaining global OpenClaw UI option. OpenClaw
// 2026.9.4 removed `ui.assistant`; identity is now an agent-level concern and
// its product design is intentionally deferred. Saves are independent from
// the Dash theme above (different endpoint and store).

function OpenclawBrandingBlock() {
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [seamColor, setSeamColor] = useState('#d4a017');

  const fetchConfig = useCallback(async () => {
    setLoading(true);
    try {
      const data = await gwService.getUiConfig();
      setSeamColor(data.seam_color ?? '#d4a017');
      setDirty(false);
    } catch {
      // Silent — section may be hidden
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (expanded && !loading && !dirty) fetchConfig();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const config: UiConfig = {
        seam_color: seamColor,
      };
      await gwService.updateUiConfig(config);
      toast.success('OpenClaw branding updated');
      setDirty(false);
    } catch {
      toast.error('Failed to update OpenClaw branding');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsBlock
      title="OpenClaw Branding (advanced)"
      description="Visible to ACP / native OpenClaw clients"
      expanded={expanded}
      onToggle={() => setExpanded((e) => !e)}
      dirty={dirty}
      saving={saving}
      onSave={handleSave}
      saveLabel="Save branding"
    >
      <p
        style={{
          margin: '12px 0',
          fontSize: '0.6875rem',
          color: 'var(--text-muted)',
          lineHeight: 1.5,
        }}
      >
        Seam color is part of OpenClaw&apos;s native config (<code>ui.*</code>). It is NOT used by the Dash
        (which has its own theming above). It appears when someone connects directly to OpenClaw via ACP
        (Claude Code, Codex, Zed) or visits OpenClaw&apos;s own UI on its Gateway port.
      </p>

      {/* seamColor */}
      <FieldRow label="Seam color" desc="Hex color (RRGGBB) for OpenClaw's native UI accent.">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            type="color"
            value={seamColor}
            onChange={(e) => {
              setSeamColor(e.target.value);
              setDirty(true);
            }}
            style={{
              width: 32,
              height: 24,
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-sm)',
              background: 'transparent',
              padding: 0,
              cursor: 'pointer',
            }}
          />
          <input
            type="text"
            value={seamColor}
            onChange={(e) => {
              setSeamColor(e.target.value);
              setDirty(true);
            }}
            placeholder="#d4a017"
            maxLength={7}
            style={{
              ...inputStyle(),
              width: 100,
              fontFamily: 'var(--font-mono)',
            }}
          />
        </div>
      </FieldRow>

      <div
        style={{
          padding: '12px 14px',
          marginTop: 12,
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-md)',
        }}
      >
        <div style={{ fontSize: '0.8125rem', color: 'var(--text)', fontWeight: 600 }}>
          Assistant identity
        </div>
        <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', marginTop: 4, lineHeight: 1.5 }}>
          OpenClaw 2026.9.4 removed the global assistant name and avatar. Agent-level identity will be designed
          separately; this upgrade does not infer or overwrite it.
        </div>
      </div>
    </SettingsBlock>
  );
}

function FieldRow({ label, desc, children }: { label: string; desc: string; children: React.ReactNode }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        padding: '10px 0',
        borderBottom: '1px solid var(--border)',
      }}
    >
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: '0.8125rem', color: 'var(--text)' }}>{label}</div>
        <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', marginTop: 2 }}>{desc}</div>
      </div>
      {children}
    </div>
  );
}

function inputStyle() {
  return {
    padding: '6px 10px',
    fontSize: '0.75rem',
    background: 'var(--surface)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--text)',
    fontFamily: 'var(--font-sans)',
    outline: 'none',
  };
}
