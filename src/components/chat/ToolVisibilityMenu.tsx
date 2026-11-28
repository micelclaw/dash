import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToolVisibility } from '@/hooks/use-tool-visibility';
import type { Preset } from '@/config/tool-rendering';

export function ToolVisibilityOptions() {
  const { visibility, visibilityProfiles, activeVisibilityProfileId, selectVisibilityProfile, setPreset, clearToolOverride } = useToolVisibility();
  const overrides = [
    ...(visibility.disabledOverrides ?? []).map(name => ({ name, shown: false })),
    ...(visibility.enabledOverrides ?? []).map(name => ({ name, shown: true })),
  ];
  return <div className="grid gap-3 text-sm">
      <label className="grid gap-2">Perfil de visibilidad
        <select className="rounded-md border border-[var(--border)] bg-[var(--card)] p-2 text-[var(--text)]" value={activeVisibilityProfileId ?? `preset:${visibility.preset}`} onChange={event => {
          const value = event.target.value;
          if (value.startsWith('preset:')) setPreset(value.slice(7) as Preset);
          else selectVisibilityProfile(value);
        }}>
          <option value="preset:default">Predeterminada</option>
          <option value="preset:minimal">Mínima</option>
          <option value="preset:verbose">Detallada</option>
          <option value="preset:custom">Personalizada</option>
          {visibilityProfiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
        </select>
      </label>
      {overrides.length > 0 && <ul aria-label="Excepciones de actividad" className="max-h-48 space-y-1 overflow-auto">
        {overrides.map(({ name, shown }) => <li key={name} className="flex items-center justify-between gap-2 border-t border-[var(--border)] py-1">
          <span className="min-w-0 break-all text-xs">{name} · {shown ? 'Visible' : 'Oculta'}</span>
          <Button type="button" variant="ghost" size="icon" aria-label={`Quitar excepción de ${name}`} onClick={() => clearToolOverride(name)}><X size={14} /></Button>
        </li>)}
      </ul>}
  </div>;
}
