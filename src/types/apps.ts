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

// ─── App system types — mirrors backend schemas ────────────────────

export type AppLevel = 1 | 2 | 3;
export type AppStatus = 'active' | 'available' | 'disabled' | 'archived' | 'error' | 'pending_migration';
export type AppSource = 'local' | 'micelhub' | 'adapted' | 'openclaw' | 'registry' | 'studio';

export interface AppManifest {
  name: string;
  version: string;
  app_level: AppLevel;
  min_core_version: string;
  skill: string;
  description?: string;
  author?: string;
  icon?: string;
  /** Display SSOT (Fase E): 'emoji' → `icon` crudo · 'lucide' → `icon` es nombre Lucide. */
  icon_kind?: 'emoji' | 'lucide';
  /** Display SSOT (Fase E): tinte opcional del icono (solo aplica a iconos Lucide). */
  color?: string;
  tier_required: 'free' | 'plus' | 'pro';
  permissions: string[];
  tags?: string[];
  ui?: {
    settings?: string;
    widget?: string;
    module?: {
      path: string;
      component: string;
      icon: string;
      label: string;
      color?: string;
      app_key?: string;
    };
  };
  hooks?: {
    on_install?: string;
    on_uninstall?: string;
    on_upgrade?: string;
  };
  api?: {
    schema?: string;
    routes_prefix?: string;
    tables?: string[];
    migration_version?: number;
  };
  docker?: {
    compose_file: string;
    required_version?: string;
  } | null;
  checksums?: Record<string, string>;
}

export interface InstalledApp {
  id: string;
  app_name: string;
  version: string;
  app_level: number;
  status: AppStatus;
  source: AppSource;
  install_path: string | null;
  manifest: AppManifest;
  forked_from: string | null;
  installed_by: string | null;
  installed_at: string;
  updated_at: string;
  /** Measured application files; excludes personal data and shared dependencies. */
  installation_size_bytes?: number | null;
  /** Older public catalogues may not supply a plan or publisher. */
  catalog_metadata_pending?: boolean;
  catalog_origin?: 'Micelclaw' | 'OpenClaw' | 'Tuya' | 'Community';
  catalog_keywords?: string[];
}

export interface AppRuntimeStatus {
  app_name: string;
  version: string;
  level: AppLevel;
  status: 'loaded' | 'error' | 'disabled' | 'pending_migration';
  routes_registered: number;
  tables_created: number;
  containers_running?: number;
  loaded_at: string;
  error?: string;
}

export interface ScanResult {
  passed: boolean;
  level: 'L1' | 'L2' | 'L3';
  errors: Array<{ code: string; message: string; detail?: string }>;
  warnings: Array<{ code: string; message: string; detail?: string }>;
  scanned_at: string;
}

export interface InstallPayload {
  source: 'local' | 'micelhub' | 'registry' | 'studio';
  name: string;
  package_path?: string;
  registry_id?: string;
  /** false = "Obtener": copia al sistema como Disponible (available) sin activar. */
  activate?: boolean;
  registry_confirmation?:{version:string;sha256:string;mode:'install'|'update';installed:{id:string;version:string;status:string;source:string;updated_at:string}|null};
}

export interface InstallResult {
  installed_app: InstalledApp;
  scan_result: ScanResult;
  requires_openclaw_restart: boolean;
  requires_core_restart: boolean;
  agent_notice?: string;
  projection?:{capabilities?:'applied'|'pending_activation'|'failed';instructions?:'applied'|'not_declared'|'pending_reconciliation'|'failed'};
}

export interface UninstallResult {
  name: string;
  status: string;
  requires_restart: boolean;
  purged: boolean;
  agent_notice?: string;
}

export interface AppsListResponse {
  data: InstalledApp[];
  meta: { total: number; by_level: { L1: number; L2: number; L3: number } };
  tier?: string;
}
