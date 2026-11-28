import type { InstalledApp } from '@/types/apps';
import type { CatalogEntry, CatalogOrigin, CatalogPresentation, CatalogComponentKind } from '@/types/catalog';
import { computeSkillMissing, isSkillAvailable, type NativeSkillStatus } from './native-skill-status';
import type { RegistryPackage, PublicRegistryPackage } from '@/services/public-registry.service';

export type AppOrigin = CatalogOrigin;
export const ORIGIN_FILTERS = ['Micelclaw', 'OpenClaw', 'ClawHub'] as const;
export interface CatalogFilters {
  origins: Set<string>; levels: Set<string>; tiers: Set<string>; distinctions: Set<string>;
}
const identity = (...parts: string[]) => parts.map(encodeURIComponent).join(':');
const levelOf = (value: unknown): 1 | 2 | 3 | undefined => {
  const level = typeof value === 'string' ? Number(value.replace(/^L/i, '')) : value;
  return level === 1 || level === 2 || level === 3 ? level : undefined;
};

/** Complete local manifests and incomplete remote summaries are distinct inputs. */
export function catalogComponents(manifest: CatalogPresentation, complete: boolean): CatalogEntry['components'] {
  const unknown = () => ({ state: 'unknown' as const, items: [] });
  const components: CatalogEntry['components'] = {
    capabilities: unknown(), ui_extensions: unknown(), skills: unknown(), tools: unknown(), mcp_servers: unknown(),
  };
  if (complete) {
    for (const key of Object.keys(components) as CatalogComponentKind[]) components[key] = { state: 'known', items: [] };
  }
  if (manifest.skill) components.skills = { state: 'known', items: [{ id: manifest.skill }] };
  if (Array.isArray(manifest.capabilities)) components.tools = {
    state: 'known', items: manifest.capabilities.flatMap(tool => { const id = tool.action ?? tool.name; return id ? [{ id, description: tool.description }] : []; }),
  };
  if (manifest.ui) components.ui_extensions = {
    state: 'known', items: [
      ...(manifest.ui.module ? [{ id: manifest.ui.module.label || manifest.ui.module.path }] : []),
      ...(manifest.ui.settings ? [{ id: manifest.ui.settings }] : []),
      ...(manifest.ui.widget ? [{ id: manifest.ui.widget }] : []),
    ],
  };
  // Micelclaw capabilities are tools. Using the Core facade adds no MCP server.
  return components;
}

export function appOrigin(app: CatalogEntry): AppOrigin | undefined { return app.origin; }

export function catalogOfficial(app: CatalogEntry): CatalogEntry['official'] {
  const artifact = app.resource.kind === 'registry-package' ? app.resource.remote?.package.sha256 : app.security.artifact_id;
  return artifact && app.official?.artifact_id === artifact ? app.official : undefined;
}

export function installedCatalogEntry(app: InstalledApp): CatalogEntry {
  const origin = app.catalog_origin ?? (app.source === 'adapted' || app.source === 'studio' ? 'Tuya'
    : app.source === 'openclaw' ? 'OpenClaw' : undefined);
  return {
    entry_id: identity('micelclaw', 'installed', app.id), family: 'micelclaw-app',
    app_name: app.app_name, version: app.version, app_level: levelOf(app.app_level), source: app.source,
    source_refs: [{ source: 'micelclaw', id: app.id }], presentation: app.manifest,
    origin, components: catalogComponents(app.manifest, true),
    compatibility: { state: 'unknown', reasons: [] },
    local_state: { status: app.status, visibility: 'known' }, security: { state: 'unknown' },
    installation_size_bytes: app.installation_size_bytes, keywords: app.catalog_keywords ?? [],
    resource: { kind: 'installed-app', app },
  };
}

/** Exact release lookup; neither a public nor a downloaded entry is an installation. */
export function registryApp(local: RegistryPackage | undefined, entry?: PublicRegistryPackage): CatalogEntry {
  if (!local && !entry) throw new Error('A registry package is required.');
  // A matching name/version does not attest that local bytes equal a public artifact.
  // Public cards use only the public descriptor; local contents belong to Available.
  const name = local?.name ?? entry!.name;
  const version = local?.version ?? entry!.version;
  const exact = entry?.name === name && entry.version === version ? entry : undefined;
  const manifest = (exact ? {} : local?.manifest ?? {}) as CatalogPresentation;
  const presentation: CatalogPresentation = {
    ...manifest,
    name: exact?.display_name ?? manifest.name ?? name,
    description: (exact ? undefined : local?.description) ?? manifest.description ?? exact?.description,
    author: manifest.author ?? exact?.author,
    tier_required: manifest.tier_required ?? exact?.tier_required,
    icon: manifest.icon ?? exact?.icon, icon_kind: manifest.icon_kind ?? exact?.icon_kind,
    color: manifest.color ?? exact?.color,
    tags: [...new Set([...(manifest.tags ?? []), ...(exact?.tags ?? [])])],
  };
  return {
    entry_id: identity('micelclaw', 'registry', name, version, exact?.package.sha256 ?? 'local'),
    family: 'micelclaw-app', app_name: name, version,
    app_level: levelOf(exact?.app_level ?? local?.level ?? manifest.app_level), source: 'registry',
    presentation, origin: exact?.origin,
    ...(exact?.tags?.includes('featured') ? { featured: { source: 'Micelclaw' } } : {}),
    source_refs: [{ source: 'micelclaw', id: name, url: exact?.repository.url }],
    components: catalogComponents(presentation, !exact && !!local?.manifest),
    compatibility: { state: 'unknown', reasons: [] },
    local_state: { ...(!exact && local?.claw_file ? { status: 'available' as const } : {}), visibility: !exact && local ? 'known' : 'unknown' },
    security: { state: 'unknown', artifact_id: exact?.package.sha256 }, keywords: exact?.keywords ?? [],
    resource: { kind: 'registry-package', local: exact ? undefined : local, remote: exact },
  };
}

/** L1 is a skill, including skills with tools or runtime requirements. */
export function skillCatalogEntry(skill: NativeSkillStatus, disabled = false): CatalogEntry {
  const origin = skill.source === 'openclaw-bundled' ? 'OpenClaw' : undefined;
  const osIssue = (skill.missing?.os?.length ?? 0) > 0;
  const reasons = computeSkillMissing(skill);
  const presentation: CatalogPresentation = {
    name: skill.display?.name ?? skill.name, description: skill.description,
    icon: skill.display?.icon ?? skill.emoji, icon_kind: skill.display?.icon_kind ?? 'emoji',
    color: skill.display?.color,
  };
  const components = catalogComponents({}, false);
  components.skills = { state: 'known', items: [{ id: skill.name, description: skill.description }] };
  return {
    entry_id: identity('native-skill', skill.source, skill.skill_key, skill.name),
    family: 'native-skill', app_name: skill.name, app_level: 1,
    source: origin ? 'openclaw' : 'local', source_refs: [{ source: skill.source, id: skill.skill_key }],
    presentation, origin, components,
    compatibility: { state: osIssue ? 'incompatible' : reasons.length ? 'requirements_missing' : isSkillAvailable(skill) ? 'compatible' : 'unknown', reasons },
    local_state: { visibility: 'known', included: true, assignable: !disabled, status: disabled || skill.disabled || !isSkillAvailable(skill) ? 'available' : 'active' },
    security: { state: 'unknown' }, keywords: [], resource: { kind: 'native-skill', skill },
  };
}

export function matchesCatalog(app: CatalogEntry, query: string, filters: CatalogFilters, exact?: { name: string; version: string } | null): boolean {
  if (!filters.origins.size)return false;
  if (exact) return app.app_name === exact.name && app.version === exact.version;
  const q = query.trim().toLocaleLowerCase();
  if (q && ![app.app_name, app.presentation.name, app.presentation.description, ...app.keywords].some(value => value?.toLocaleLowerCase().includes(q))) return false;
  const origin=app.resource.kind==='native-skill'?(app.origin==='OpenClaw'?'OpenClaw':undefined):'Micelclaw';
  if (origin ? filters.origins.size && !filters.origins.has(origin) : filters.origins.size > 0 && filters.origins.size < ORIGIN_FILTERS.length) return false;
  if (filters.levels.size && (app.app_level ? !filters.levels.has(`L${app.app_level}`) : filters.levels.size < 3)) return false;
  const tier = app.presentation.tier_required;
  if (tier ? filters.tiers.size && !filters.tiers.has(tier.charAt(0).toUpperCase() + tier.slice(1)) : filters.tiers.size > 0) return false;
  if(filters.distinctions.size&&!(filters.distinctions.has('Official')&&catalogOfficial(app)||filters.distinctions.has('Featured')&&app.featured))return false;
  return true;
}
