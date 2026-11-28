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

import { useState, useEffect, useCallback } from 'react';
import { useEscapeToClose } from '@/hooks/use-escape-to-close';
import { Check, Search } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/services/api';
import { AppIcon } from '@/components/shared/AppIcon';
import { useI18n } from '@/i18n';

interface AvailableSkill {
  id: string;
  name: string;
  icon: string;
  /** Display SSOT (Fase E): 'emoji' → `icon` crudo · 'lucide' → nombre Lucide. */
  icon_kind?: 'emoji' | 'lucide';
  /** Display SSOT (Fase E): tinte opcional del icono (solo Lucide). */
  color?: string;
  description: string;
}

interface AssignAppsModalProps {
  agentId: string;
  agentName: string;
  agentAvatar?: string;
  /** Current skill IDs assigned to the agent */
  currentSkillIds: string[];
  initialSkillId?:string;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function AssignAppsModal({
  agentId, agentName, agentAvatar, currentSkillIds, initialSkillId, open, onClose, onSaved,
}: AssignAppsModalProps) {
  const { t } = useI18n();
  const [available, setAvailable] = useState<AvailableSkill[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  useEscapeToClose(onClose, { enabled: open });
  const [loading, setLoading] = useState(false);

  // Load available skills when modal opens
  useEffect(() => {
    if (!open) return;
    setLoading(true);
    api.get<{ data: AvailableSkill[] }>('/managed-agents/available-skills')
      .then(res => {
        setAvailable(res.data);
        // Match current skills to available skill IDs
        const initialSelected = new Set<string>();
        for (const skillId of currentSkillIds) {
          const match = res.data.find(a =>
            a.id === skillId || a.id === `claw-${skillId}` || a.name === skillId
          );
          if (match) initialSelected.add(match.id);
          else initialSelected.add(skillId); // keep as-is if no match
        }
        const target=initialSkillId&&res.data.find(skill=>skill.id===initialSkillId);
        if(target){initialSelected.add(target.id);setSearch(target.name);}
        setSelected(initialSelected);
      })
      .catch(() => toast.error(t('shared.assign.loadError')))
      .finally(() => setLoading(false));
    setSearch('');
  }, [open, currentSkillIds, initialSkillId, t]);

  const toggleSkill = useCallback((id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const handleSave = useCallback(async () => {
    setSaving(true);
    try {
      await api.patch(`/managed-agents/${agentId}/skills`, { skills: [...selected] },{timeout:120_000});
      toast.success(t('shared.assign.updated'));
      onSaved();
      onClose();
    } catch {
      // Publication can fail after Core has committed the actor's selection.
      try {
        const {data}=await api.get<{data:{skills:Array<{id:string;skill_id?:string}>}}>(`/managed-agents/${agentId}`);
        const actual=new Set(data.skills.map(skill=>skill.skill_id??skill.id));
        if(actual.size===selected.size&&[...selected].every(id=>actual.has(id))){
          toast.warning(t('shared.assign.savedPending'));onSaved();onClose();return;
        }
      } catch { /* Keep the editor open when the writer cannot be confirmed. */ }
      toast.error(t('shared.assign.updateError'));
    } finally {
      setSaving(false);
    }
  }, [agentId, selected, onSaved, onClose, t]);

  if (!open) return null;

  const filtered = search
    ? available.filter(s => {
        const q = search.toLowerCase();
        return s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q) || s.id.toLowerCase().includes(q);
      })
    : available;

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 1000,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)',
    }} onClick={onClose}>
      <div
        onClick={e => e.stopPropagation()}
        style={{
          background: 'var(--card)', border: '1px solid var(--border)',
          borderRadius: 'var(--radius-md)', width: 520, maxHeight: '70vh',
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)' }}>
          <h3 style={{ margin: 0, fontSize: '0.9375rem', fontWeight: 600, color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 8 }}>
            {t('shared.assign.title')} — {agentAvatar && <span>{agentAvatar}</span>} {agentName}
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
            {t('shared.assign.description')}
          </p>
        </div>

        {/* Search */}
        <div style={{ padding: '8px 20px', borderBottom: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}>
            <Search size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('shared.assign.search')}
              aria-label={t('shared.assign.search')}
              autoFocus
              style={{
                flex: 1, background: 'none', border: 'none', outline: 'none',
                color: 'var(--text)', fontSize: '0.8125rem', fontFamily: 'var(--font-sans)',
              }}
            />
          </div>
        </div>

        {/* Grid */}
        <div style={{ padding: '12px 20px', overflow: 'auto', flex: 1 }}>
          {loading ? (
            <p role="status" style={{ color: 'var(--text-muted)', fontSize: '0.8125rem', textAlign: 'center', padding: 20 }}>{t('shared.assign.loading')}</p>
          ) : filtered.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.8125rem', textAlign: 'center', padding: 20 }}>
              {search ? t('shared.assign.noMatches') : t('shared.assign.none')}
            </p>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              {filtered.map(skill => {
                const isSelected = selected.has(skill.id);
                return (
                  <button
                    key={skill.id}
                    onClick={() => toggleSkill(skill.id)}
                    aria-pressed={isSelected}
                    style={{
                      display: 'flex', flexDirection: 'column', alignItems: 'center',
                      justifyContent: 'center', gap: 4, height: 72, position: 'relative',
                      background: isSelected ? 'rgba(212,160,23,0.08)' : 'var(--surface)',
                      border: `1px solid ${isSelected ? 'var(--amber)' : 'var(--border)'}`,
                      borderRadius: 'var(--radius-sm)', cursor: 'pointer',
                      transition: 'var(--transition-fast)', color: 'var(--text)',
                      fontFamily: 'var(--font-sans)',
                    }}
                  >
                    {isSelected && (
                      <Check size={12} style={{ position: 'absolute', top: 4, right: 4, color: 'var(--amber)' }} />
                    )}
                    <AppIcon icon={skill.icon} icon_kind={skill.icon_kind} color={skill.color} size={20} />
                    <span style={{ fontSize: '0.6875rem', color: 'var(--text-dim)' }}>{skill.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={{
          padding: '12px 20px', borderTop: '1px solid var(--border)',
          display: 'flex', justifyContent: 'flex-end', gap: 8,
        }}>
          <button
            onClick={onClose}
            style={{
              padding: '6px 14px', borderRadius: 'var(--radius-sm)',
              background: 'var(--surface)', border: '1px solid var(--border)',
              color: 'var(--text)', fontSize: '0.8125rem', cursor: 'pointer',
              fontFamily: 'var(--font-sans)',
            }}
          >
            {t('shared.action.cancel')}
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            style={{
              padding: '6px 14px', borderRadius: 'var(--radius-sm)',
              background: 'var(--amber)', border: 'none',
              color: '#000', fontSize: '0.8125rem', fontWeight: 600,
              cursor: saving ? 'wait' : 'pointer', fontFamily: 'var(--font-sans)',
              opacity: saving ? 0.7 : 1,
            }}
          >
            {saving ? t('shared.action.saving') : t('shared.assign.saveCount', { count: selected.size })}
          </button>
        </div>
      </div>
    </div>
  );
}
