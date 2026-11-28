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

/**
 * Static keyword index for the Settings sidebar search.
 *
 * Each entry maps a sectionId → searchable strings:
 *   - `label`:    the section's user-visible name
 *   - `tags`:     concept synonyms (Spanish + English + technical terms)
 *   - `settings`: concrete setting names exposed in that section, so a
 *                 user typing "WoL" or "PATH" finds the right section
 *                 even if those words aren't in the section title or
 *                 generic tags
 *
 * Maintained by hand because we want bilingual synonyms and because
 * field names alone aren't enough — users think in concepts.
 *
 * Drift protection: `validateSearchIndex(knownIds)` runs in dev mode
 * from SettingsPage and console-warns when registered sections are
 * missing from the index, or when the index references unknown IDs.
 */

export interface SettingsSearchEntry {
  sectionId: string;
  groupId: string;
  /** Optional canonical Settings URL for a subsection hosted by another route. */
  path?: string;
  label: string;
  tags: string[];
  /**
   * Concrete setting names visible in this section. Matching against
   * these surfaces the section AND tells the user *which* setting
   * matched — see `SettingsSearchResult.match.term`.
   */
  settings?: string[];
}

export type SettingsSearchMatchField = 'label' | 'tag' | 'setting';

export interface SettingsSearchMatch {
  /** Where the match came from, for the result-row hint. */
  field: SettingsSearchMatchField;
  /** The exact substring matched (the tag/setting/label text). */
  term: string;
}

export interface SettingsSearchResult {
  entry: SettingsSearchEntry;
  match: SettingsSearchMatch;
}

export const SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
  // ── Cuenta ──
  { sectionId: 'account', groupId: 'account', label: 'Account',
    tags: ['cuenta', 'profile', 'perfil', 'email', 'password', 'contraseña'],
    settings: ['display name', 'email', 'password', 'avatar', 'language'] },
  { sectionId: 'agent-tokens', groupId: 'dev', label: 'Agent Tokens',
    tags: ['tokens', 'agentes', 'session', 'api', 'keys', 'developer'],
    settings: ['session token', 'static token', 'revoke', 'rotate'] },
  { sectionId: 'license', groupId: 'account', label: 'License',
    tags: ['licencia', 'plan', 'subscription', 'tier'],
    settings: ['plan', 'tier', 'upgrade', 'billing'] },

  // ── Apariencia ──
  { sectionId: 'dash', groupId: 'appearance', label: 'Dash',
    tags: ['tema', 'theme', 'colors', 'colores', 'accent', 'modules', 'branding', 'asistente', 'assistant'],
    settings: ['accent color', 'seam color', 'module colors', 'assistant identity migration', 'openclaw branding'] },
  { sectionId: 'general', groupId: 'appearance', label: 'General',
    tags: ['idioma', 'language', 'timezone', 'fecha', 'date', 'time', 'hora'],
    settings: ['language', 'timezone', 'date format', 'time format', 'first day of week'] },
  { sectionId: 'shortcuts', groupId: 'appearance', label: 'Shortcuts',
    tags: ['atajos', 'keyboard', 'teclado', 'hotkey'],
    settings: ['keyboard shortcuts', 'command palette', 'global hotkeys'] },
  { sectionId: 'notifications', groupId: 'appearance', label: 'Notifications',
    tags: ['notificaciones', 'alerts', 'sound'],
    settings: ['desktop notifications', 'notification sound', 'badge counts'] },

  // ── Inteligencia y agentes ──
  { sectionId: 'ai', groupId: 'ai-agents', label: 'AI & Intelligence',
    tags: ['ai', 'modelos', 'models', 'embeddings', 'ollama', 'tokens', 'thinking', 'multimodal', 'graph', 'entity'],
    settings: ['default model', 'fallback model', 'embedding provider', 'thinking level', 'reasoning', 'entity extraction'] },
  { sectionId: 'gpu-vram', groupId: 'ai-agents', label: 'GPU & VRAM',
    tags: ['gpu', 'vram', 'memoria', 'memory', 'models', 'modelos', 'ollama', 'vision', 'visión', 'coordinacion', 'arbitro', 'prioridad', 'priority', 'pausar', 'pause', 'liberar'],
    settings: ['modelos cargados', 'loaded models', 'vram libre', 'free vram', 'pausar gpu', 'liberar vram', 'free models', 'prioridad modelo', 'model priority', 'ventana inactividad', 'fijar modelo', 'pin model'] },
  { sectionId: 'voice', groupId: 'ai-agents', label: 'Voice',
    tags: ['voz', 'stt', 'tts', 'speech', 'whisper'],
    settings: ['stt engine', 'tts provider', 'voice', 'whisper', 'wake word', 'wave5'] },
  { sectionId: 'memory-search', groupId: 'ai-agents', label: 'Memory',
    tags: ['memory', 'memoria', 'search', 'busqueda', 'embeddings', 'hybrid', 'mmr'],
    settings: ['embedding provider', 'max results', 'mmr', 'hybrid search', 'citations'] },
  { sectionId: 'sessions', groupId: 'ai-agents', label: 'Sessions',
    tags: ['sessions', 'sesiones', 'compaction', 'context'],
    settings: ['dm scope', 'reset mode', 'idle minutes', 'thread bindings', 'prune after', 'max disk', 'agent to agent'] },
  { sectionId: 'channel-bindings', groupId: 'ai-agents', label: 'Channel Bindings',
    tags: ['channels', 'canales', 'queue', 'streaming', 'tts', 'reactions'],
    settings: ['queue mode', 'collect', 'steer', 'follow-up', 'interrupt', 'typing mode', 'human delay', 'bot tts', 'ack reaction'] },

  // ── Aplicaciones ──
  { sectionId: 'mail', groupId: 'apps', label: 'Mail',
    tags: ['mail', 'email', 'imap', 'smtp', 'gmail'],
    settings: ['imap', 'smtp', 'sync interval', 'signatures', 'aliases'] },
  { sectionId: 'calendar', groupId: 'apps', label: 'Calendar',
    tags: ['calendar', 'calendario', 'caldav', 'events'],
    settings: ['caldav', 'sync interval', 'default calendar', 'event reminders'] },
  { sectionId: 'photos', groupId: 'apps', label: 'Photos',
    tags: ['photos', 'fotos', 'pipeline', 'faces', 'insightface', 'gallery sync', 'sincronizar galería', 'camera', 'álbumes del teléfono', 'device sync', 'backup móvil'],
    settings: ['ai worker', 'face recognition', 'face match threshold', 'visual similarity', 'concept similarity', 'guest upload limit', 'gallery sync', 'wifi only'] },
  { sectionId: 'feeds', groupId: 'apps', label: 'Feeds',
    tags: ['feeds', 'rss', 'atom'],
    settings: ['rss', 'atom', 'sync interval', 'feed list'] },
  { sectionId: 'search', groupId: 'apps', label: 'Search',
    tags: ['search', 'busqueda', 'fulltext', 'semantic'],
    settings: ['search mode', 'fulltext', 'semantic search', 'pro tier'] },
  { sectionId: 'digest', groupId: 'apps', label: 'Digest',
    tags: ['digest', 'resumen', 'daily'],
    settings: ['digest schedule', 'channels', 'sections'] },
  { sectionId: 'duplicates', groupId: 'apps', label: 'Duplicates',
    tags: ['duplicates', 'duplicados', 'dedupe'],
    settings: ['scan duplicates', 'merge', 'threshold'] },
  { sectionId: 'preferences', groupId: 'ai-agents', label: 'Learned Preferences',
    tags: ['preferencias', 'aprendidas', 'learned', 'agent', 'preferences'],
    settings: ['learned preferences', 'agent preferences', 'context'] },

  // ── Conectividad ──
  { sectionId: 'sync', groupId: 'connectivity', label: 'Sync',
    tags: ['sync', 'sincronizacion', 'connectors', 'observers', 'channel'],
    settings: ['integrations', 'connectors', 'sync interval', 'channel observers', 'rss observer', 'slack observer'] },
  { sectionId: 'network', groupId: 'connectivity', label: 'Network',
    tags: ['network', 'red', 'wifi', 'internet'],
    settings: ['interfaces', 'firewall', 'open ports', 'vpn', 'wireguard', 'proxy', 'ssh exposure'] },
  { sectionId: 'domains', groupId: 'connectivity', label: 'Domains',
    tags: ['domain', 'dominio', 'subdomain', 'subdominio', 'claw', 'url', 'hostname', 'reverse proxy', 'caddy'],
    settings: ['system domain', 'local domain', 'service subdomains', 'ca certificate', 'expose services'] },
  { sectionId: 'gateway-auth', groupId: 'connectivity', label: 'Gateway',
    tags: ['gateway', 'auth', 'token', 'tls', 'mdns', 'discovery', 'tailscale', 'bind'],
    settings: ['auth mode', 'bind address', 'tls', 'tailscale', 'reload mode', 'mdns', 'discovery'] },
  { sectionId: 'devices', groupId: 'connectivity', path: '/gateway?tab=devices', label: 'Dispositivos de Gateway',
    tags: ['aprobaciones de ejecución', 'exec', 'nodos', 'emparejamiento', 'paired devices', 'device tokens'],
    settings: ['asignación de nodo', 'política de ejecución', 'credenciales de Gateway'] },
  { sectionId: 'mcp-connections', groupId: 'connectivity', label: 'MCP Connections',
    tags: ['mcp', 'connections', 'conexiones', 'servers', 'servidores', 'tools', 'model context protocol', 'integrations'],
    settings: ['mcp servers', 'add server', 'test connection', 'tool filter', 'claw-os'] },
  { sectionId: 'companions', groupId: 'connectivity', label: 'Apps acompañantes',
    tags: ['companions', 'acompañantes', 'devices', 'dispositivos', 'extension', 'desktop', 'mobile', 'movil', 'pairing', 'emparejar', 'crawlmicel', 'minimicel'],
    settings: ['device pairing', 'paired devices', 'browser extension', 'desktop app', 'mobile app', 'revoke device'] },
  { sectionId: 'studio-engines', groupId: 'ai-agents', label: 'Studio Engines',
    tags: ['studio', 'engines', 'motores', 'opencode', 'acp', 'claude code', 'codex', 'byo', 'build', 'programacion'],
    settings: ['engine', 'opencode', 'acp claude', 'acp codex', 'bring your own', 'model'] },

  // ── Sistema ──
  { sectionId: 'configuration-migration', groupId: 'system', label: 'Configuración y migración',
    tags: ['configuration', 'configuración', 'migración', 'migration', 'exportar', 'importar', 'export', 'import', 'cifrado'],
    settings: ['bloques', 'previsualización', 'archivo cifrado', 'contraseña del archivo', 'preferencias sincronizadas', 'restaurar configuración'] },
  { sectionId: 'storage', groupId: 'system', label: 'Storage',
    tags: ['storage', 'almacenamiento', 'disk', 'snapshots', 'canvas', 'paths'],
    settings: ['data path', 'files path', 'backup path', 'file snapshots', 'rotation policy', 'excluded patterns', 'canvas host', 'canvas port'] },
  { sectionId: 'drive', groupId: 'system', label: 'Drive',
    tags: ['drive', 'versioning', 'snapshots', 'versiones', 'team folders', 'carpetas del equipo', 'connected clients', 'clientes conectados', 'sesiones'],
    settings: ['versioning', 'snapshot retention', 'max versions per file', 'rotation policy', 'excluded patterns', 'team folders', 'host folders', 'read only', 'connected clients', 'sessions', 'devices'] },
  { sectionId: 'database', groupId: 'system', label: 'Database',
    tags: ['database', 'base', 'datos', 'postgres', 'backup'],
    settings: ['postgresql credentials', 'mariadb credentials', 'reveal credentials'] },
  { sectionId: 'energy', groupId: 'system', label: 'Energy',
    tags: ['energy', 'energia', 'power', 'battery'],
    settings: ['power status', 'ups', 'suspend', 'hibernate', 'reboot', 'shutdown', 'wake-on-lan', 'wol', 'mac address', 'schedule mode'] },
  { sectionId: 'services', groupId: 'system', label: 'Services',
    tags: ['services', 'servicios', 'lifecycle', 'mailu', 'vision'],
    settings: ['service lifecycle', 'mailu', 'vision', 'restart service', 'stop service'] },
  { sectionId: 'automation', groupId: 'system', label: 'Automation',
    tags: ['automation', 'automatizacion', 'cron', 'hooks', 'webhooks', 'jobs', 'schedule'],
    settings: ['cron jobs', 'max concurrent runs', 'retry attempts', 'backoff', 'failure alerts', 'webhook mappings', 'internal hooks', 'webhook token'] },

  // ── Seguridad ──
  { sectionId: 'security', groupId: 'security', label: 'Security · General',
    tags: ['security', 'seguridad', 'general', 'overview', 'reconciliation', 'reconciliación'],
    settings: ['global limits', 'límites globales', 'default command mode', 'estado de seguridad'] },
  { sectionId: 'security', groupId: 'security', path: '/settings/security?security_tab=agent-execution', label: 'Security · Agent security',
    tags: ['agent security', 'agent execution', 'seguridad de agentes', 'ejecución', 'deny', 'allow', 'allowlist', 'ask', 'auto', 'sandbox del agente'],
    settings: ['command supervision', 'supervisión de comandos', 'local rules', 'reglas locales', 'temporary access', 'acceso temporal', 'agent isolation', 'aislamiento del agente', 'diagnóstico'] },
  { sectionId: 'security', groupId: 'security', path: '/settings/security?security_tab=command-profiles', label: 'Security · Shared command profiles',
    tags: ['command profiles', 'perfiles de comandos', 'perfiles compartidos', 'published profiles', 'versioned rules'],
    settings: ['publish command profile', 'publicar perfil', 'restore version', 'reglas compartidas'] },
  { sectionId: 'security', groupId: 'security', path: '/settings/security?security_tab=tool-policy', label: 'Security · Tools & permissions',
    tags: ['tools', 'tools & approvals', 'herramientas', 'permisos', 'preset', 'minimal', 'coding', 'approval', 'aprobación'],
    settings: ['tool access', 'acceso a herramientas', 'messaging', 'full', 'chat tools display', 'mostrar en chat'] },
  { sectionId: 'security', groupId: 'security', path: '/settings/security?security_tab=protected-actions', label: 'Security · Protections',
    tags: ['protected actions', 'protections', 'protecciones', 'pin', 'security pin'],
    settings: ['required confirmations', 'confirmaciones obligatorias', 'protected categories', 'action confirmation levels'] },
  { sectionId: 'security', groupId: 'security', path: '/settings/security?security_tab=isolation', label: 'Security · Global isolation',
    tags: ['isolation', 'aislamiento', 'sandbox', 'container', 'contenedor'],
    settings: ['sandbox mode', 'workspace access', 'global isolation', 'aislamiento global', 'container defaults'] },
  { sectionId: 'security', groupId: 'security', path: '/settings/security?security_tab=action-approvals', label: 'Security · Approvals',
    tags: ['action approvals', 'approvals', 'aprobaciones', 'solicitudes', 'inbox'],
    settings: ['pending approvals', 'solicitudes pendientes', 'approval history', 'historial de solicitudes', 'approve', 'reject'] },
  { sectionId: 'security', groupId: 'security', path: '/settings/security?security_tab=approval-delivery', label: 'Security · Reminders & delivery',
    tags: ['approval delivery', 'forwarding', 'reenvio', 'reenvío', 'avisos', 'destinos'],
    settings: ['reminders', 'recordatorios', 'approval expiry', 'caducidad de aprobaciones', 'delivery channels', 'session idle'] },
  { sectionId: 'security', groupId: 'security', path: '/settings/security?security_tab=browser-safety', label: 'Security · Browser safety',
    tags: ['browser safety', 'browser', 'navegador', 'navegación web', 'network', 'red local'],
    settings: ['blocked domains', 'dominios bloqueados', 'web authentication', 'persistent sessions'] },
  { sectionId: 'security', groupId: 'security', path: '/settings/security?security_tab=audit-log', label: 'Security · Security changes',
    tags: ['historial', 'audit', 'audit log', 'security changes', 'registro de cambios'],
    settings: ['policy changes', 'configuration changes', 'cambios de políticas', 'cambios de configuración'] },
  { sectionId: 'commands', groupId: 'ai-agents', label: 'Channel commands',
    tags: ['channel commands', 'comandos de canal', 'slash commands', 'bash shortcut', 'telegram', 'discord'],
    settings: ['native slash commands', 'native skill commands', 'shell shortcut', '/config', '/debug', '/restart'] },

  // ── Administración (admin only) ──
  { sectionId: 'users-groups', groupId: 'admin', label: 'Usuarios y grupos',
    tags: ['users', 'usuarios', 'groups', 'grupos', 'admin', 'roles', 'members', 'miembros', 'cuota', 'quota', 'velocidad', 'speed', 'permisos', 'permissions'],
    settings: ['create user', 'edit user', 'change role', 'delete user', 'reset password', 'create group', 'group members', 'app access', 'folder access', 'quota', 'speed limit'] },
  { sectionId: 'observability', groupId: 'admin', label: 'Observability',
    tags: ['observability', 'observabilidad', 'logging', 'logs', 'telemetry', 'telemetria', 'otel', 'env', 'environment', 'variables', 'redact'],
    settings: ['log level', 'console style', 'redact patterns', 'otel endpoint', 'otel headers', 'sample rate', 'env vars', 'shell env'] },
  { sectionId: 'secrets', groupId: 'admin', label: 'Secrets',
    tags: ['secrets', 'secretos', 'env', 'file', 'exec', 'providers'],
    settings: ['env provider', 'file provider', 'exec provider', 'allowlist', 'json only', 'test secret'] },
  { sectionId: 'raw', groupId: 'admin', label: 'Raw JSON',
    tags: ['raw', 'json', 'config', 'openclaw', 'editor'],
    settings: ['openclaw.json', 'raw editor', 'config schema', 'backups'] },

  // ── Secciones registradas que faltaban en el índice (drift fix) ──
  // Alias y sub-secciones presentes en SECTION_REGISTRY pero sin entrada de
  // búsqueda: sin esto, escribir su nombre en el buscador no las encontraba.
  { sectionId: 'users', groupId: 'admin', label: 'Users',
    tags: ['users', 'usuarios', 'accounts', 'cuentas', 'admin', 'roles'],
    settings: ['create user', 'edit user', 'change role', 'reset password', 'disable user', 'quota'] },
  { sectionId: 'groups', groupId: 'admin', label: 'Groups',
    tags: ['groups', 'grupos', 'roles', 'permisos', 'permissions', 'members', 'miembros'],
    settings: ['create group', 'group members', 'app access', 'folder access', 'group permissions'] },
  { sectionId: 'shared-folders', groupId: 'admin', label: 'Shared Folders',
    tags: ['shared folders', 'carpetas compartidas', 'shared', 'folders', 'smb', 'nfs'],
    settings: ['create share', 'share permissions', 'quota', 'smb', 'nfs', 'guest access'] },
  { sectionId: 'file-services', groupId: 'admin', label: 'File Services',
    tags: ['file services', 'servicios de archivos', 'smb', 'nfs', 'ftp', 'afp', 'samba'],
    settings: ['enable smb', 'enable nfs', 'enable ftp', 'workgroup', 'protocol'] },
  { sectionId: 'observers', groupId: 'connectivity', label: 'Channel Observers',
    tags: ['observers', 'observadores', 'channels', 'canales', 'messaging', 'mensajeria', 'whatsapp', 'telegram', 'signal', 'discord', 'slack', 'matrix', 'wechat', 'pairing', 'vincular', 'connect'],
    settings: ['observer', 'channel', 'connect channel', 'pair', 'messaging platform'] },
  { sectionId: 'devices', groupId: 'connectivity', label: 'Devices',
    tags: ['devices', 'dispositivos', 'pairing', 'emparejar', 'gateway', 'pair'],
    settings: ['pair device', 'paired devices', 'pending devices', 'revoke device'] },
  { sectionId: 'active-memory', groupId: 'ai-agents', label: 'Memoria Activa',
    tags: ['active memory', 'memoria activa', 'memory', 'recall', 'inject', 'contexto'],
    settings: ['active memory', 'recall', 'inject memory', 'salience'] },
  { sectionId: 'cron-config', groupId: 'system', label: 'Cron',
    tags: ['cron', 'scheduled', 'programado', 'jobs', 'tareas', 'schedule', 'horario'],
    settings: ['cron jobs', 'schedule', 'timezone', 'enable cron'] },
  { sectionId: 'hooks', groupId: 'system', label: 'Hooks & Webhooks',
    tags: ['hooks', 'webhooks', 'ganchos', 'events', 'eventos', 'callbacks'],
    settings: ['hooks', 'webhooks', 'event triggers', 'endpoint', 'secret'] },
  { sectionId: 'logging', groupId: 'system', label: 'Logging',
    tags: ['logging', 'logs', 'registro', 'debug', 'redact', 'nivel', 'level'],
    settings: ['log level', 'quiet', 'normal', 'debug', 'redact patterns', 'console style'] },
  { sectionId: 'telemetry', groupId: 'system', label: 'Telemetry',
    tags: ['telemetry', 'telemetria', 'otel', 'opentelemetry', 'metrics', 'metricas', 'traces', 'trazas'],
    settings: ['otel endpoint', 'otel headers', 'sample rate', 'traces', 'metrics'] },
  { sectionId: 'env', groupId: 'system', label: 'Environment',
    tags: ['env', 'environment', 'entorno', 'variables', 'vars', 'shell'],
    settings: ['environment variables', 'env vars', 'key value', 'shell env'] },
  { sectionId: 'my-api-keys', groupId: 'dev', label: 'My API Keys',
    tags: ['api', 'keys', 'claves', 'tokens', 'personal', 'developer'],
    settings: ['api key', 'create key', 'revoke key', 'scopes'] },
];

/**
 * Search the index for entries matching `query` (case-insensitive
 * substring). Returns at most 30 results, ordered by match field
 * priority: label > setting > tag — so the section name match always
 * floats above keyword matches.
 *
 * Each result carries the matched field and term so the consumer can
 * render a "matched setting: WoL MAC" hint under the section name.
 */
export function searchSettings(query: string): SettingsSearchResult[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  // Score lower = better, so we sort ascending. Label hits beat
  // setting hits beat tag hits; within the same field, hits where
  // the matched term *starts with* the query rank above mid-string
  // hits (so typing "ene" surfaces "Energy" before "Performance" if
  // both contained those letters).
  const FIELD_RANK: Record<SettingsSearchMatchField, number> = {
    label: 0,
    setting: 1,
    tag: 2,
  };

  const matched: Array<{
    entry: SettingsSearchEntry;
    match: SettingsSearchMatch;
    score: number;
  }> = [];

  for (const entry of SETTINGS_SEARCH_INDEX) {
    const m = findFirstMatch(entry, q);
    if (!m) continue;
    const fieldRank = FIELD_RANK[m.field] * 10;
    const startBonus = m.term.toLowerCase().startsWith(q) ? 0 : 5;
    matched.push({ entry, match: m, score: fieldRank + startBonus });
  }

  matched.sort((a, b) => a.score - b.score);
  return matched.slice(0, 30).map(({ entry, match }) => ({ entry, match }));
}

function findFirstMatch(
  entry: SettingsSearchEntry,
  q: string,
): SettingsSearchMatch | null {
  if (entry.label.toLowerCase().includes(q)) {
    return { field: 'label', term: entry.label };
  }
  for (const setting of entry.settings ?? []) {
    if (setting.toLowerCase().includes(q)) {
      return { field: 'setting', term: setting };
    }
  }
  for (const tag of entry.tags) {
    if (tag.toLowerCase().includes(q)) {
      return { field: 'tag', term: tag };
    }
  }
  return null;
}

/**
 * Dev-time consistency check. Compares the search index against the
 * authoritative list of registered section IDs and console-warns when
 * they drift apart. Designed to be called once at SettingsPage mount
 * in `import.meta.env.DEV` mode — does nothing in production builds.
 *
 * Two failure modes detected:
 *   1. Sections registered in `SECTION_REGISTRY` but missing here →
 *      a user typing the section's name into search wouldn't find it.
 *   2. Entries here pointing at IDs that don't exist (typo, removed
 *      section that wasn't cleaned up) → "ghost" results that 404.
 */
export function validateSearchIndex(knownIds: readonly string[]): void {
  const indexed = new Set(SETTINGS_SEARCH_INDEX.map((e) => e.sectionId));
  const known = new Set(knownIds);

  const missing: string[] = [];
  for (const id of knownIds) {
    if (!indexed.has(id)) missing.push(id);
  }

  const ghost: string[] = [];
  for (const entry of SETTINGS_SEARCH_INDEX) {
    if (!known.has(entry.sectionId)) ghost.push(entry.sectionId);
  }

  if (missing.length > 0) {
    console.warn(
      `[settings-search-index] ${missing.length} registered section(s) missing from search index — search won't surface them: ${missing.join(', ')}`,
    );
  }
  if (ghost.length > 0) {
    console.warn(
      `[settings-search-index] ${ghost.length} index entr${ghost.length === 1 ? 'y points' : 'ies point'} at unknown section ID(s): ${ghost.join(', ')}`,
    );
  }
}
