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

// Chips de entidad independientes de la visualización de tools. El backend
// marca el tool_call con `entity_refs: [{ type, id, title }]` y ChatMessage las
// deduplica y coloca fuera de la burbuja técnica. Settings → Tool display puede
// ocultar la actividad, pero nunca estos enlaces funcionales. Sin flecha: toda
// la pill es cliqueable y el hover (fondo más claro) lo indica.

import { useState } from 'react';
import { useNavigate } from 'react-router';
import { resolveEntityReference } from '@/config/entity-refs';
import { MODULES } from '@/config/modules';
import { DEFAULT_APP_KEYS } from '@/config/app-catalog';
import { useVisibleModules } from '@/hooks/use-visible-modules';
import { useEntityTypesStore } from '@/stores/entity-types.store';
import { useAppAccessStore } from '@/stores/app-access.store';
import { useAuthStore } from '@/stores/auth.store';
import { handleSpaAnchorClick } from '@/lib/nav';

export type EntityRef = { type: string; id: string; title: string | null };

const MAX_VISIBLE = 8;

export function EntityChip({ refItem }: { refItem: EntityRef }) {
  const navigate = useNavigate();
  const { all } = useVisibleModules();
  const principal = useAuthStore(state => state.user ? `${state.user.id}:${state.sessionGeneration}` : undefined);
  const accessConfirmed = useAppAccessStore(state => Boolean(principal && principal === state.confirmedFor));
  const [hover, setHover] = useState(false);
  const def = resolveEntityReference(refItem.type, refItem.id);
  const title = refItem.title?.trim() || '(sin título)';

  // Tipo no mapeado → texto plano sin navegación (no romper).
  if (!def) {
    return (
      <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)', padding: '2px 4px' }}>
        {title}
      </span>
    );
  }

  const Icon = def.Icon;
  const route = def.href;
  const path = route.split(/[?#]/u, 1)[0] ?? '';
  const module = MODULES.reduce<typeof MODULES[number] | undefined>((matched, candidate) =>
    candidate.path && (path === candidate.path || path.startsWith(candidate.path + '/')) &&
    candidate.path.length > (matched?.path?.length ?? 0) ? candidate : matched, undefined);
  const pending = module && !module.adminOnly && !DEFAULT_APP_KEYS.includes(module.id) && !accessConfirmed;
  if (pending || module && !all.some(visible => visible.id === module.id)) {
    const status = pending ? 'Acceso al módulo pendiente de confirmar' : 'Este módulo no está disponible con tu acceso';
    return <span title={status}
      className="inline-flex items-center gap-1.5 text-xs text-[var(--text-dim)]">
      <Icon size={12} aria-hidden="true" /> <span>{title}</span>
      <span className="sr-only"> ({status})</span>
    </span>;
  }
  return (
    <a
      href={route}
      title={title}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={(e) => {
        e.stopPropagation();
        // Click izquierdo simple → navega en la SPA; rueda/ctrl/cmd → el
        // navegador abre la ruta en nueva pestaña (href real).
        handleSpaAnchorClick(e, () => navigate(route));
      }}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        maxWidth: 260,
        padding: '2px 9px',
        background: hover
          ? `color-mix(in srgb, ${def.color} 28%, transparent)`
          : `color-mix(in srgb, ${def.color} 15%, transparent)`,
        border: `1px solid color-mix(in srgb, ${def.color} 35%, transparent)`,
        borderRadius: 'var(--radius-full)',
        fontSize: '0.75rem',
        lineHeight: 1.6,
        color: 'var(--text)',
        cursor: 'pointer',
        fontFamily: 'var(--font-sans)',
        textDecoration: 'none',
        transition: 'background var(--transition-fast)',
      }}
    >
      <Icon size={12} style={{ color: def.color, flexShrink: 0 }} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
    </a>
  );
}

export function EntityRefChips({ refs }: { refs: EntityRef[] }) {
  const [expanded, setExpanded] = useState(false);
  // Fuerza un re-render cuando los tipos de entidad de apps L3 terminan de
  // mergearse en ENTITY_REF_MAP (boot async) — sin esto una chip renderizada
  // antes de que el merge llegue se queda pillada en el fallback "sin mapear".
  useEntityTypesStore((s) => s.revision);
  if (!Array.isArray(refs) || refs.length === 0) return null;

  const shown = expanded ? refs : refs.slice(0, MAX_VISIBLE);
  const hidden = refs.length - shown.length;

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
      {shown.map((r, i) => (
        <EntityChip key={`${r.type}-${r.id}-${i}`} refItem={r} />
      ))}
      {hidden > 0 && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setExpanded(true); }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            padding: '2px 9px',
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-full)',
            fontSize: '0.75rem',
            color: 'var(--text-dim)',
            cursor: 'pointer',
            fontFamily: 'var(--font-sans)',
          }}
        >
          +{hidden} más
        </button>
      )}
    </div>
  );
}
