/** Micelhub presentation. A catalogue entry is never an InstalledApp. */
import type { AppManifest, AppSource, AppStatus, InstalledApp } from './apps';
import type { RegistryPackage, PublicRegistryPackage } from '@/services/public-registry.service';
import type { SkillStatus } from '@/services/gateway.service';

export type CatalogOrigin = 'Micelclaw' | 'OpenClaw' | 'Tuya' | 'Community';
export type CatalogComponentKind = 'capabilities' | 'ui_extensions' | 'skills' | 'tools' | 'mcp_servers';
export interface CatalogComponent { id: string; description?: string }
export interface CatalogComponentGroup { state: 'known' | 'partial' | 'unknown'; items: CatalogComponent[] }
export type CatalogPresentation = Partial<AppManifest> & {
  capabilities?: Array<{ name?: string; action?: string; description?: string }>;
};
interface CatalogEntryBase {
  entry_id: string;
  app_name: string;
  version?: string;
  app_level?: 1 | 2 | 3;
  source: AppSource;
  source_refs: Array<{ source: string; id: string; url?: string }>;
  presentation: CatalogPresentation;
  origin?: CatalogOrigin;
  featured?: { source: string };
  /** Only a trusted adapter may supply evidence bound to this release/artifact. */
  official?: { publisher: string; evidence_url: string; artifact_id: string };
  components: Record<CatalogComponentKind, CatalogComponentGroup>;
  compatibility: { state: 'compatible' | 'incompatible' | 'requirements_missing' | 'unknown'; reasons: string[] };
  local_state: { status?: AppStatus; visibility: 'known' | 'unknown'; loaded?: boolean; included?: boolean; assignable?: boolean };
  security: { state: 'unknown' | 'absent'; artifact_id?: string };
  installation_size_bytes?: number | null;
  keywords: string[];
}
export type CatalogEntry = CatalogEntryBase & (
  | { family: 'micelclaw-app'; resource:
      | { kind: 'installed-app'; app: InstalledApp }
      | { kind: 'registry-package'; local?: RegistryPackage; remote?: PublicRegistryPackage } }
  | { family: 'native-skill'; resource: { kind: 'native-skill'; skill: SkillStatus } }
);
