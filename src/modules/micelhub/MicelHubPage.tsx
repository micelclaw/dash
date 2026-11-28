/**
 * Copyright (c) 2026 Micelclaw (Victor Garcia Valdunciel)
 * All rights reserved.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useStore } from 'zustand';
import { AlertTriangle, X, Puzzle, Plus, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { useAppsStore } from '@/stores/apps.store';
import { AppCard } from './AppCard';
import { catalogGridColumns } from './CatalogCard';
import { AppListRow } from './AppListRow';
import { AppDetail, ForkNameDialog } from './AppDetail';
import type { AppPrimaryAction, CatalogView } from './AppCatalogPresentation';
import { appOrigin, registryApp, installedCatalogEntry, skillCatalogEntry, matchesCatalog, ORIGIN_FILTERS } from './catalog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { removeRegistryDownload, importRegistryPackage, registryInstallConfirmation, type PublicRegistryPackage, type RegistryPackage } from '@/services/public-registry.service';
import {ClawInstallReview} from './ClawInstallReview';
import { officeColor } from '@/config/office-colors';
import { AppEditor } from './AppEditor';
import { AssignAppsModal as SharedAssignAppsModal } from '@/components/shared/AssignAppsModal';
import { AppIcon } from '@/components/shared/AppIcon';
import { ScrollArea } from '@/components/ui/scroll-area';
import { CommonCatalogExplorer, CommonCatalogBar, CatalogCategories } from './CommonCatalogExplorer';
import { CatalogSearch, CatalogFilterBar, type CatalogHeaderFilters } from './CatalogHeaderControls';
import { commonCatalogController } from './common-catalog.store';
import { useRegistryStore } from '@/stores/registry.store';
import { PluginsBrowser } from './PluginsBrowser';
import { WorkshopTab } from './WorkshopTab';
import { useAuthStore } from '@/stores/auth.store';
import { useSearchParams } from 'react-router';
import { api } from '@/services/api';
import * as gwService from '@/services/gateway.service';
import { getInstalledApps, getAppStorage, suggestForkName, forkApp, updateAppStatus } from '@/services/apps.service';
import type { InstalledApp } from '@/types/apps';
import type { CatalogEntry } from '@/types/catalog';
import { useI18n } from '@/i18n';

// Claves internas (se conservan por compat). Etiquetas: 'available'→"Instaladas"
// (apps activas), 'disponibles'→"Disponibles" (en el sistema, no activas), 'installed'
// →"Asignadas" (a agentes), 'registry'→"Registro". Adaptadas se editan en Taller.
type Tab = 'available' | 'disponibles' | 'installed' | 'registry' | 'plugins' | 'workshop';

export function Component() {
  const { t: tr } = useI18n();
  const {
    error, restartRequired, clearRestart,
  } = useAppsStore();

  const [requestedTab, setRequestedTab] = useState<Tab>('registry');
  const [pendingClaw,setPendingClaw]=useState<RegistryPackage|null>(null);
  const setTab=useCallback((value:Tab)=>{setPendingClaw(null);setRequestedTab(value);},[]);
  const userRole = useAuthStore((s) => s.user?.role);
  const isAdmin = userRole === 'admin' || userRole === 'owner';
  const tab = requestedTab === 'plugins' && !isAdmin ? 'registry' : requestedTab;
  const principal = useAuthStore((s) => `${s.user?.id??''}:${s.sessionGeneration}:${s.user?.role??''}`);
  const commonState = useStore(commonCatalogController.store);
  const commonDetailOpen = commonState.owner === principal && !!commonState.detail;
  const registrySearchRef = useRef<HTMLInputElement>(null);
  useEffect(()=>{if(tab!=='registry')return;
    let second=0;const first=requestAnimationFrame(()=>{registrySearchRef.current?.focus();second=requestAnimationFrame(()=>registrySearchRef.current?.focus());});
    return()=>{cancelAnimationFrame(first);cancelAnimationFrame(second);};
  },[principal,tab]);
  const [searchParams] = useSearchParams();
  const focusPlugin = searchParams.get('focus') ?? undefined;
  const [uiOwner, setUiOwner] = useState(principal);
  // Deep links from native Chat and Studio use the existing management tabs.
  useEffect(() => {
    if (searchParams.get('tab') === 'plugins' && isAdmin) setTab('plugins');
    if (searchParams.get('tab') === 'available') setTab('available');
    if (searchParams.get('tab') === 'apps') setTab('installed');
    if (searchParams.get('tab') === 'registry') setTab('registry');
    if (searchParams.get('tab') === 'disponibles') setTab('disponibles');
    if (searchParams.get('tab') === 'workshop') setTab('workshop');
    if (searchParams.get('tab') === 'adapted') setTab('workshop');
  }, [searchParams, isAdmin, setTab]);
  useEffect(()=>{
    const query=searchParams.get('q');
    if(searchParams.get('tab')==='registry'&&query!==null)commonCatalogController.updateQuery(query);
  },[searchParams,principal]);
  const [search, setSearch] = useState('');
  const [exactResult, setExactResult] = useState<{name:string;version:string}|null>(null);
  const [storage, setStorage] = useState<Record<string,number|null>>({});
  const [removeAfter,setRemoveAfter]=useState<RegistryPackage|null>(null);
  const [pendingRemoval,setPendingRemoval]=useState<RegistryPackage|null>(null);
  const [removing,setRemoving]=useState(false);
  const [assignPackage,setAssignPackage]=useState<CatalogEntry|null>(null);
  const [pendingUninstall, setPendingUninstall] = useState<CatalogEntry|null>(null);
  const [forkSource, setForkSource] = useState<InstalledApp|null>(null);
  const [forkName, setForkName] = useState('');
  const registry = useRegistryStore();
  const registryOwned = registry.owner === principal;
  const localPackages = registryOwned ? registry.local : [];
  const publicEntries = registryOwned ? registry.catalog : [];
  const [selectedApp, setSelectedApp] = useState<CatalogEntry | null>(null);
  const [selectionOwner, setSelectionOwner] = useState(principal);
  const detailOpener = useRef<HTMLElement|null>(null);
  const closeApp = () => {
    setSelectedApp(null);
    requestAnimationFrame(() => detailOpener.current?.focus({preventScroll:true}));
  };
  const selectApp = (app: CatalogEntry | null) => { detailOpener.current=document.activeElement as HTMLElement; setSelectionOwner(principal); setSelectedApp(app); };
  const [editingApp, setEditingApp] = useState<InstalledApp | null>(null);

  // Clickable tag filters — 4 grupos: Origen · Nivel · Plan · Distintivos.
  const [localCategories,setLocalCategories]=useState<string[]>([]);
  const [originFilters, setOriginFilters] = useState<Set<string>>(new Set(ORIGIN_FILTERS));
  const [levelFilters, setLevelFilters] = useState<Set<string>>(new Set<string>());
  const [tierFilters, setTierFilters] = useState<Set<string>>(new Set<string>());
  // Distintivos: inicialmente sin restricción; cada botón reduce los resultados.
  const [distintivoFilters, setDistintivoFilters] = useState<Set<string>>(new Set());
  // Modo de visualización del grid de apps (Installed/Adapted): cuadrícula de tarjetas o lista
  // por columnas. Persistido en localStorage (patrón de Flows view-mode).
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    const requestedView=searchParams.get('view');
    if(requestedView==='list' || requestedView==='grid')return requestedView;
    try { return localStorage.getItem('micelhub-view') === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
  });
  const changeViewMode = (m: 'grid' | 'list') => {
    setViewMode(m);
    try { localStorage.setItem('micelhub-view', m); } catch { /* ignore */ }
  };

  // Available tab: merged MicelclawOS skills + OpenClaw bundled skills
  const [availableApps, setAvailableApps] = useState<CatalogEntry[]>([]);
  const [availableOwner, setAvailableOwner] = useState('');
  const availableGeneration = useRef(0);
  const [availableError, setAvailableError] = useState(false);
  const [skillBusy, setSkillBusy] = useState<Record<string, boolean>>({});
  const [availableLoading, setAvailableLoading] = useState(false);
  // Apps del registry que están INSTALADAS (p.ej. n8n) → se muestran como tarjetas normales
  // en la pestaña "Installed". La asignación a agentes la maneja AssignAppsModal vía
  // GET /managed-agents/available-skills (que ya las incluye desde F2), no esta página.
  const registryApps = registryOwned ? registry.installed.filter(app => app.source === 'registry').map(installedCatalogEntry) : [];
  // Installed tab: agents with their skills
  const [agentsWithSkills, setAgentsWithSkills] = useState<Array<{
    id: string; name: string; display_name: string; avatar: string | null; color?: string|null;
    skills: Array<{ id: string; skill_id?:string; name: string; icon: string; icon_kind?: 'emoji' | 'lucide'; color?: string }>;
  }>>([]);
  const [installedLoading, setInstalledLoading] = useState(false);
  const shownAgents = uiOwner === principal ? agentsWithSkills : [];

  useEffect(() => {
    setUiOwner(principal); setSelectedApp(null);
    setEditingApp(null); setAgentsWithSkills([]);
    setAvailableApps([]);
    setPendingRemoval(null);setRemoveAfter(null);setAssignPackage(null);setStorage({}); setExactResult(null); setPendingUninstall(null); setPendingClaw(null); setForkSource(null);
    setAvailableError(false); setSkillBusy({}); setSearch('');
    setLocalCategories([]);setOriginFilters(new Set(ORIGIN_FILTERS)); setLevelFilters(new Set<string>());
    setTierFilters(new Set<string>()); setDistintivoFilters(new Set());
  }, [principal]);


  const toggleFilter = (set: Set<string>, value: string, setter: (s: Set<string>) => void) => {
    setExactResult(null);
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setter(next);
  };

  // Retain native identities and real installations as separate resource families.
  const fetchAvailable = useCallback(async () => {
    const actor = principal, generation = ++availableGeneration.current;
    const current = () => generation === availableGeneration.current && `${useAuthStore.getState().user?.id??''}:${useAuthStore.getState().sessionGeneration}:${useAuthStore.getState().user?.role??''}` === actor;
    setAvailableLoading(true);
    try {
      // These existing inventory endpoints retain their administrative boundary.
      if (!isAdmin) { setAvailableOwner(actor); setAvailableApps([]); setAvailableError(false); return; }
      const [skills, disabled, installed] = await Promise.all([
        gwService.getSkillsStatus(),
        api.get<{ data: { disabled: string[] } }>('/apps/skill-state'),
        getInstalledApps({}),
      ]);
      if (!current()) return;
      const disabledNames = new Set(disabled.data.disabled);
      const installations = installed.data.filter(app => app.status !== 'archived');
      const entries = installations.filter(app => app.source !== 'registry').map(installedCatalogEntry);
      const seen = new Set<string>();
      for (const skill of skills) {
        const entry = skillCatalogEntry(skill, disabledNames.has(skill.name));
        if (seen.has(entry.entry_id)) continue;
        seen.add(entry.entry_id); entries.push(entry);
      }
      setAvailableOwner(actor); setAvailableApps(entries); setAvailableError(false);
    } catch { if (current()) setAvailableError(true); }
    finally { if (current()) setAvailableLoading(false); }
  }, [isAdmin, principal]);

  // Fetch apps del registry que están INSTALADAS → tarjetas en "Installed", tratadas como
  // CUALQUIER otra app instalada. Fuente = installed_apps (GET /apps?source=registry) para que
  // el `status` sea el REAL (active/disabled) → el toggle Enable/Disable de la tarjeta queda
  // sincronizado (antes se hardcodeaba 'active' desde /apps/registry y se desincronizaba).
  const fetchRegistryApps = useCallback(async () => { await useRegistryStore.getState().refresh(); }, []);

  // Fetch agents with skills for Installed tab
  const fetchInstalled = useCallback(async () => {
    const actor = principal;
    setInstalledLoading(true);
    try {
      const res = await api.get<{ data: typeof agentsWithSkills }>('/managed-agents');
      if (`${useAuthStore.getState().user?.id??''}:${useAuthStore.getState().sessionGeneration}:${useAuthStore.getState().user?.role??''}` === actor) setAgentsWithSkills(res.data);
    } catch { /* silent */ }
    finally { if (`${useAuthStore.getState().user?.id??''}:${useAuthStore.getState().sessionGeneration}:${useAuthStore.getState().user?.role??''}` === actor) setInstalledLoading(false); }
  }, [principal]);

  // Badge reads and tab entry share the same initial inventory request.
  const lastInventory=useRef<{principal:string;tab:string}|null>(null);
  useEffect(() => {
    const previous=lastInventory.current;
    lastInventory.current={principal,tab};
    if(previous?.principal!==principal){
      void fetchAvailable();void fetchInstalled();void fetchRegistryApps();
    }else if(previous.tab!==tab){
      if(tab==='available'||tab==='disponibles'||tab==='workshop')void fetchAvailable();
      else if(tab==='installed')void fetchInstalled();
    }
  }, [principal,tab,fetchAvailable,fetchInstalled,fetchRegistryApps]);

  // Assign/unassign skills to agents (Installed tab). La asignación la maneja
  // SharedAssignAppsModal; aquí solo el desasignar inline (handleUnassignSkill).
  const [assigningAgent, setAssigningAgent] = useState<string | null>(null);

  const handleUnassignSkill = async (agentId: string, skillId: string) => {
    const agent = agentsWithSkills.find(a => a.id === agentId);
    if (!agent) return;
    // Use skill_id (original skill ID), filter out the one to remove
    const currentSkills = agent.skills
      .map((s: Record<string, unknown>) => (s.skill_id ?? s.id) as string)
      .filter(id => id !== skillId);
    try {
      await api.patch(`/managed-agents/${agentId}/skills`, { skills: currentSkills });
      toast.success('App removed');
      fetchInstalled();
    } catch { toast.error('Failed to remove app'); }
  };

  const handleRefresh = useCallback(() => {
    void useRegistryStore.getState().refresh();
    if (tab === 'available' || tab === 'disponibles' || tab === 'workshop') { void fetchAvailable(); }
    void fetchInstalled();
  }, [tab, fetchAvailable, fetchInstalled]);

  const isCatalogTab = tab === 'available' || tab === 'disponibles' || tab === 'registry';
  const catalogView: CatalogView = tab === 'registry' ? 'registry' : tab === 'disponibles' ? 'available' : 'installed';
  const registryIds = new Set(registryApps.map(app => app.entry_id));
  const knownApps = [...registryApps, ...(availableOwner === principal ? availableApps : []).filter(app => !registryIds.has(app.entry_id))];
  const pendingPackages = localPackages.filter(local => !knownApps.some(app => app.family === 'micelclaw-app' && app.app_name === local.name && app.version === local.version))
    .map(local => registryApp(local));
  const catalog = [...knownApps, ...pendingPackages].map(app => ({
    ...app,
    installation_size_bytes: app.family === 'micelclaw-app' ? storage[app.app_name] ?? app.installation_size_bytes : undefined,
  }));
  const installedList = catalog.filter(app => app.local_state.status === 'active');
  const disponiblesList = catalog.filter(app => app.local_state.included || (app.resource.kind==='installed-app'&&app.source==='registry'
    ?localPackages.some(row=>row.name===app.app_name&&row.version===app.version&&row.claw_file):app.local_state.status!=='active'));
  const publicApps = publicEntries.map(entry => registryApp(undefined, entry));
  const currentApps = tab === 'registry' ? publicApps : tab === 'available' ? installedList : disponiblesList;
  const filters = {origins:originFilters, levels:levelFilters, tiers:tierFilters, distinctions:distintivoFilters};
  const filtered = currentApps.filter(app => {
    if(!matchesCatalog(app,search,filters,tab==='disponibles'?exactResult:null))return false;
    if(!localCategories.length)return true;
    const descriptor=app.family==='micelclaw-app'?publicEntries.find(row=>row.name===app.app_name&&row.version===app.version):undefined;
    const keys=(descriptor?.keywords??app.keywords).map(key=>key==='office'?'micelclaw:productivity':`micelclaw:${key}`);
    return localCategories.some(key=>keys.includes(key));
  });
  const installedCount = installedList.length;
  const disponiblesCount = disponiblesList.length;
  const isLoading = isCatalogTab && (tab === 'registry' ? registry.loading && !publicApps.length : availableLoading && !catalog.length);
  const storageNames = [...new Set(knownApps.filter(app => app.resource.kind === 'installed-app').map(app => app.app_name))].sort().join(',');
  useEffect(() => {
    if (!isAdmin || !storageNames) return;
    let current = true;
    void getAppStorage(storageNames.split(',')).then(rows => { if (current) setStorage(Object.fromEntries(rows.map(row => [row.name, row.installation_size_bytes]))); }).catch(() => { /* Size remains explicitly unavailable. */ });
    return () => { current = false; };
  }, [storageNames, isAdmin, principal, registry.installed]);
  const shownApp = selectionOwner === principal && selectedApp && ((tab === 'registry' ? [...publicApps, ...catalog] : [...catalog, ...publicApps]).find(app => app.entry_id === selectedApp.entry_id) ?? selectedApp);

  const setSkillStatus = async (app: CatalogEntry, enabled: boolean) => {
    if (!isAdmin || app.resource.kind !== 'native-skill' || skillBusy[app.entry_id]) return;
    const actor = principal;
    setSkillBusy(state => ({ ...state, [app.entry_id]: true }));
    try {
      // The existing Core L1 writer owns assignability; no synthetic installation.
      const result = await updateAppStatus(app.app_name, enabled ? 'active' : 'available');
      if (`${useAuthStore.getState().user?.id??''}:${useAuthStore.getState().sessionGeneration}:${useAuthStore.getState().user?.role??''}` !== actor) return;
      if (result.requires_openclaw_restart) useAppsStore.getState().setRestartRequired('openclaw', app.app_name);
      if (result.requires_core_restart) useAppsStore.getState().setRestartRequired('core', app.app_name);
      // L1 assignment changes no installed-app row or L3 module. The assignment
      // modal reads available-skills on open; refresh the affected inventory here.
      await fetchAvailable();
    } finally {
      if (`${useAuthStore.getState().user?.id??''}:${useAuthStore.getState().sessionGeneration}:${useAuthStore.getState().user?.role??''}` === actor)
        setSkillBusy(state => { const next = {...state}; delete next[app.entry_id]; return next; });
    }
  };

  const download = async (entry: PublicRegistryPackage) => {
    const actor = principal;
    try {
      const local = await registry.download(entry);
      if (!local || useRegistryStore.getState().owner !== actor) return;
      if (commonCatalogController.store.getState().owner === actor) commonCatalogController.closeDetail();
      setLocalCategories([]);setOriginFilters(new Set(ORIGIN_FILTERS)); setLevelFilters(new Set());
      setTierFilters(new Set()); setDistintivoFilters(new Set());
      setSearch(entry.display_name); setExactResult({name:entry.name,version:entry.version});
      setSelectedApp(null); setTab('disponibles'); void fetchAvailable();
      toast.success(tr('micelhub.getAppSuccess',{name:entry.display_name}));
    } catch (cause) { toast.error(tr('micelhub.registryActionFailed'),{description:cause instanceof Error ? cause.message : String(cause)}); }
  };
  const primaryAction = (app: CatalogEntry, view: CatalogView = catalogView): AppPrimaryAction => {
    const busy = skillBusy[app.entry_id] ? 'installing' : registryOwned ? registry.busy[app.app_name] : undefined;
    const selectedArtifact = app.resource.kind === 'registry-package' ? app.resource.remote?.package.sha256 : undefined;
    const local=localPackages.find(row=>row.name===app.app_name&&row.version===app.version&&row.claw_file&&(!selectedArtifact||row.sha256===selectedArtifact));
    const entry = publicEntries.find(row => row.name === app.app_name && row.version === app.version && (!selectedArtifact || row.package.sha256 === selectedArtifact));
    const active = installedList.find(row => row.family===app.family&&row.app_name === app.app_name && row.version === app.version && (view!=='registry'||row.source==='registry'));
    const progress = registry.progress[app.app_name];
    if (app.resource.kind === 'native-skill') {
      const assignable = app.local_state.assignable === true;
      const ambiguousTarget = registry.installed.some(row => row.app_name === app.app_name);
      return {
        label: tr(assignable ? 'micelhub.blockAssignment' : 'micelhub.allowAssignment'),
        busy: !!busy, disabled: !isAdmin || !!busy || !!registry.installed_error || ambiguousTarget,
        title: !isAdmin ? tr('micelhub.registryAdminRequired') : ambiguousTarget ? tr('micelhub.ambiguousNativeTarget') : undefined,
        onClick: async () => {
          if (!isAdmin || busy || ambiguousTarget) return;
          if (assignable) { setRemoveAfter(null);setPendingUninstall(app); return; }
          try {
            await setSkillStatus(app, true);
            if (useRegistryStore.getState().owner !== principal) return;
            setSelectedApp(null); toast.success(tr('micelhub.assignmentAllowed'));
          } catch (cause) { toast.error(tr('micelhub.assignmentFailed'), { description: cause instanceof Error ? cause.message : String(cause) }); }
        },
      };
    }
    if (view === 'registry') return {
      registryState: active ? 'installed' : local ? 'downloaded' : 'public',
      label: tr('micelhub.install'),
      secondary: !local&&entry&&isAdmin?[{label:tr('micelhub.download'),onClick:()=>void download(entry)}]:[],
      disabled: !isAdmin || !registryOwned || registry.loading || !!active || !entry || !!busy || !!registry.installed_error || !!registry.local_error, busy: !!busy,
      title: !isAdmin ? tr('micelhub.registryAdminRequired') : undefined,
      statusText: busy === 'downloading' ? tr(progress?.phase === 'checking' ? 'micelhub.registryChecking' : 'micelhub.registryDownloading') : active ? tr('micelhub.appInstalled') : local ? tr('micelhub.registryLocalVersionPresent') : undefined,
      progress: progress?.phase === 'downloading' && progress.total_bytes > 0 ? Math.min(100, progress.received_bytes / progress.total_bytes * 100) : null,
      error: registry.errors[app.app_name], onClick: async () => {
        if(!entry||!isAdmin||active)return;
        try{
          const saved=local??await registry.download(entry);
          if(useRegistryStore.getState().owner!==principal||!saved)return;
          if(saved.sha256!==entry.package.sha256||!registryInstallConfirmation(saved))throw Error(tr('micelhub.claw.unavailable'));
          setPendingClaw(saved);
        }catch(error){toast.error(tr('micelhub.installFailed'),{description:error instanceof Error?error.message:String(error)});}
      },
    };
    const secondary:NonNullable<AppPrimaryAction['secondary']>=[];
    if(isAdmin&&view==='installed'&&active){
      secondary.push({label:tr('micelhub.assign'),onClick:()=>setAssignPackage(app)});
      if(local?.sha256)secondary.push({label:tr('micelhub.removeBoth'),onClick:()=>{setRemoveAfter(local);setPendingUninstall(active);}});
    }else if(isAdmin&&local?.sha256&&!active){
      secondary.push({label:tr('micelhub.removeDownload'),onClick:()=>setPendingRemoval(local)});
    }
    const localConfirmation=local?registryInstallConfirmation(local):null;
    const localSelection=app.resource.kind==='registry-package'||app.resource.kind==='installed-app'&&app.source==='registry'&&!app.resource.app.install_path;
    return { secondary,acquisition:local?.acquisition,busy: !!busy, disabled: !isAdmin || !!busy || !!registry.installed_error || localSelection&&!localConfirmation,
      label:view==='available'&&active?tr('micelhub.uninstall'):localConfirmation?.mode==='update'?tr('micelhub.installFlow.update'):undefined,
      title: !isAdmin ? tr('micelhub.registryAdminRequired') : localSelection&&!localConfirmation?tr('micelhub.claw.unavailable'):undefined,
      statusText: busy ? tr(busy === 'removing' ? 'micelhub.registryRemoving' : 'micelhub.registryInstalling') : undefined,
      onClick: async () => {
        if (view === 'installed'||active) { setRemoveAfter(null);setPendingUninstall(active??app); return; }
        try {
          if (local && localSelection) {setPendingClaw(local);return;}
          else if (app.resource.kind === 'installed-app') await registry.activate(app.resource.app);
          if (useRegistryStore.getState().owner !== principal) return;
          setSelectedApp(null); handleRefresh(); toast.success(tr('micelhub.installedSuccess'));
        } catch (cause) { toast.error(tr('micelhub.installFailed'), {description:cause instanceof Error ? cause.message : String(cause)}); }
      },
    };
  };
  function assignedAgents(app:CatalogEntry){
    if(app.local_state.status!=='active')return [];
    const key=app.resource.kind==='native-skill'?app.resource.skill.skill_key:app.app_name;
    return shownAgents.filter(agent=>agent.skills.some(skill=>(skill.skill_id??skill.id)===key));
  }
  const confirmUninstall = async () => {
    if (!pendingUninstall) return;
    const app = pendingUninstall;
    try {
      const local = localPackages.some(row => row.name === app.app_name && row.version === app.version && row.claw_file);
      if (app.resource.kind === 'native-skill') await setSkillStatus(app, false);
      else if (app.resource.kind === 'installed-app') await registry.deactivate(app.resource.app, app.source === 'registry' && local);
      else return;
      if (useRegistryStore.getState().owner !== principal) return;
      if(removeAfter){
        const saved=removeAfter;
        setRemoveAfter(null);setPendingUninstall(null);
        try{await removeRegistryDownload(saved);}
        finally{await registry.refresh();}
      }
      setPendingUninstall(null); setSelectedApp(null); if (app.resource.kind !== 'native-skill') handleRefresh(); toast.success(tr(app.resource.kind === 'native-skill' ? 'micelhub.assignmentBlockedSuccess' : 'micelhub.uninstalledSuccess'));
    } catch (cause) { toast.error(tr(app.resource.kind === 'native-skill' ? 'micelhub.assignmentFailed' : 'micelhub.registryActionFailed'),{description:cause instanceof Error ? cause.message : String(cause)}); }
  };
  const importFile = () => {
    const input = document.createElement('input'); input.type='file'; input.accept='.claw';
    input.onchange = async () => { const file=input.files?.[0]; if(!file)return;
      try { await importRegistryPackage(file); await registry.refresh(); } catch(cause){toast.error(tr('micelhub.registryActionFailed'),{description:cause instanceof Error?cause.message:String(cause)});} };
    input.click();
  };
  const startCopy = async (app: InstalledApp) => {
    try { setForkName(await suggestForkName(app.app_name)); setForkSource(app); }
    catch(cause){toast.error(tr('micelhub.registryActionFailed'),{description:cause instanceof Error?cause.message:String(cause)});}
  };
  const createCopy = async (name:string) => {
    if (!forkSource) return;
    try { await forkApp(forkSource.app_name,name); setForkSource(null); await fetchAvailable(); toast.success(tr('micelhub.copiedSuccess')); }
    catch(cause){toast.error(tr('micelhub.registryActionFailed'),{description:cause instanceof Error?cause.message:String(cause)});}
  };

  const confirmationPending = !!(pendingUninstall && (registry.busy[pendingUninstall.app_name] || skillBusy[pendingUninstall.entry_id]));
  const confirmationTitle = tr(pendingUninstall?.family === 'native-skill' ? 'micelhub.blockAssignmentTitle' : 'micelhub.uninstallAppTitle', {
    name: pendingUninstall?.presentation?.name ?? pendingUninstall?.app_name ?? '',
  });
  const dialogs = uiOwner === principal ? <>
    {pendingClaw&&<ClawInstallReview key={JSON.stringify([principal,pendingClaw.name,pendingClaw.version,pendingClaw.claw_file,pendingClaw.sha256,pendingClaw.installed])} candidate={pendingClaw} previous={registry.installed.find(row=>row.id===pendingClaw.installed?.id)}
      onClose={()=>setPendingClaw(null)} onRefresh={()=>{setPendingClaw(null);handleRefresh();}}
      onConfirm={async selected=>{
        try{
          const result=await registry.install(selected);if(useRegistryStore.getState().owner!==principal)return;
          setPendingClaw(null);setSelectedApp(null);handleRefresh();
          if(result?.projection?.capabilities==='failed'||['failed','pending_reconciliation'].includes(result?.projection?.instructions??''))toast.warning(tr('micelhub.claw.projectionPending'));
          else toast.success(tr(registryInstallConfirmation(selected)?.mode==='update'?'micelhub.claw.updated':'micelhub.installedSuccess'));
        }catch(cause){if(useRegistryStore.getState().owner===principal)toast.error(tr('micelhub.installFailed'),{description:cause instanceof Error?cause.message:String(cause)});throw cause;}
      }}/>}
    <Dialog open={!!assignPackage&&!assigningAgent} onOpenChange={open=>{if(!open&&!assigningAgent)setAssignPackage(null);}}>
      <DialogContent><DialogHeader><DialogTitle>{tr('micelhub.assign')} · {assignPackage?.presentation.name}</DialogTitle></DialogHeader>
      {shownAgents.map(agent=><Button key={agent.id} variant="outline" onClick={()=>setAssigningAgent(agent.id)}>{agent.avatar} {agent.display_name}</Button>)}</DialogContent>
    </Dialog>
    <Dialog open={!!pendingRemoval} onOpenChange={open=>{if(!open&&!removing)setPendingRemoval(null);}}>
      <DialogContent><DialogHeader><DialogTitle>{tr('micelhub.removeDownload')} · {pendingRemoval?.name}</DialogTitle><DialogDescription>{tr('micelhub.removeDownloadDescription')}</DialogDescription></DialogHeader>
      <DialogFooter><Button variant="outline" disabled={removing} onClick={()=>setPendingRemoval(null)}>{tr('micelhub.cancel')}</Button><Button disabled={removing} onClick={async()=>{
        if(!pendingRemoval)return;setRemoving(true);
        try{await removeRegistryDownload(pendingRemoval);await registry.refresh();setSelectedApp(null);setPendingRemoval(null);}
        catch(error){toast.error(tr('micelhub.registryActionFailed'),{description:error instanceof Error?error.message:String(error)});}
        finally{setRemoving(false);}
      }}>{tr('micelhub.removeDownload')}</Button></DialogFooter></DialogContent>
    </Dialog>
    <Dialog open={!!pendingUninstall} onOpenChange={open => { if (!open && !confirmationPending){setPendingUninstall(null);setRemoveAfter(null);} }}>
      <DialogContent onEscapeKeyDown={event => { if (confirmationPending) event.preventDefault(); }}
        onInteractOutside={event => { if (confirmationPending) event.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>{removeAfter?tr('micelhub.removeBoth'):confirmationTitle}</DialogTitle>
          <DialogDescription>{tr(pendingUninstall?.family === 'native-skill' ? 'micelhub.blockAssignmentDescription' : 'micelhub.uninstallKeepData')}{pendingUninstall&&assignedAgents(pendingUninstall).length>0&&' · '+assignedAgents(pendingUninstall).map(agent=>agent.display_name).join(', ')}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={confirmationPending} onClick={() => setPendingUninstall(null)}>{tr('micelhub.cancel')}</Button>
          <Button disabled={confirmationPending} aria-busy={confirmationPending} onClick={() => void confirmUninstall()}>
            {tr(pendingUninstall?.family === 'native-skill' ? 'micelhub.blockAssignment' : 'micelhub.uninstall')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {forkSource&&<ForkNameDialog suggestedName={forkName} onClose={()=>setForkSource(null)} onConfirm={name=>void createCopy(name)}/>}
  </> : null;

  const needsRestart = restartRequired.openclaw || restartRequired.core;

  // Full-screen editor for adapted apps
  if (editingApp && uiOwner === principal) {
    return (
      <div style={{ height: '100%', fontFamily: 'var(--font-sans)' }}>
        <AppEditor app={editingApp} onBack={() => { setEditingApp(null); handleRefresh(); }} />
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', height: '100%', fontFamily: 'var(--font-sans)' }}>
      {/* Main panel */}
      <div className="@container" style={{ flex: 1, display: shownApp ? 'none' : 'flex', flexDirection: 'column', minWidth: 0 }}>
        {/* Header */}
        <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', display: tab === 'registry' && commonDetailOpen ? 'none' : 'flex', flexDirection: 'column', gap: 8 }}>
          {/* Restart banner */}
          {needsRestart && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px',
              background: 'rgba(249, 115, 22, 0.1)', border: '1px solid rgba(249, 115, 22, 0.3)',
              borderRadius: 'var(--radius-md)', fontSize: '0.8125rem', color: 'var(--warning)',
            }}>
              <AlertTriangle size={14} />
              <span style={{ flex: 1 }}>
                {tr('micelhub.restartRequired', { reason: restartRequired.reason || tr('micelhub.appModified') })}
                {restartRequired.openclaw && tr('micelhub.openclawRestart')}
                {restartRequired.core && tr('micelhub.coreRestart')}
              </span>
              <button onClick={() => { if (restartRequired.openclaw) clearRestart('openclaw'); if (restartRequired.core) clearRestart('core'); }}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-dim)', padding: 2, display: 'flex' }}>
                <X size={14} />
              </button>
            </div>
          )}

          <div className="micelhub-topbar">
            <nav className="micelhub-tabs" role="tablist" aria-label="MicelHub" onKeyDown={event=>{
              if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
              const tabs=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
              const index=tabs.indexOf(document.activeElement as HTMLButtonElement);
              const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
              event.preventDefault();tabs[next]?.focus();tabs[next]?.click();
            }}>
              {(['registry','disponibles','available','installed','workshop'] as Tab[]).map(value => {
                const label = value==='registry'?tr('micelhub.registry'):value==='disponibles'?tr('micelhub.available'):value==='available'?tr('micelhub.installed'):value==='installed'?tr('micelhub.assigned'):value==='workshop'?tr('micelhub.workshop'):tr('micelhub.plugins');
                const count = value==='disponibles'?disponiblesCount:value==='available'?installedCount:value==='installed'?shownAgents.filter(agent=>agent.skills.length>0).length:0;
                return <button key={value} role="tab" aria-selected={(tab==='plugins'?'registry':tab)===value} tabIndex={(tab==='plugins'?'registry':tab)===value?0:-1} onClick={event=>{setTab(value);setSelectedApp(null);setExactResult(null);event.currentTarget.scrollIntoView({block:'nearest',inline:'nearest'});}}
                  className="shrink-0 rounded-[var(--radius-md)] border px-3 py-2 text-[13px] transition-colors"
                  style={{borderColor:(tab==='plugins'?'registry':tab)===value?'var(--border)':'transparent',background:(tab==='plugins'?'registry':tab)===value?'var(--surface-hover)':'transparent',color:(tab==='plugins'?'registry':tab)===value?'var(--text)':'var(--text-dim)',fontWeight:(tab==='plugins'?'registry':tab)===value?600:400}}>
                  {label}{count>0&&<> <span className="ml-1 text-[11px] text-[var(--text-muted)]">({count})</span></>}
                </button>;
              })}
            </nav>
            {isCatalogTab&&<CatalogSearch inputRef={tab==='registry'?registrySearchRef:undefined} value={tab==='registry'?commonState.query.q:search} onChange={value=>{if(tab==='registry')commonCatalogController.updateQuery(value);else{setSearch(value);setExactResult(null);}}}/>}
          </div>

          {isCatalogTab&&(tab==='registry'?<CommonCatalogBar viewMode={viewMode} onViewMode={changeViewMode}/>:<CatalogFilterBar viewMode={viewMode} onViewMode={changeViewMode}
            filters={{origins:[...originFilters],levels:[...levelFilters],tiers:[...tierFilters],distinctions:[...distintivoFilters]}}
            onToggle={(group,value)=>{
              const groups:Record<keyof CatalogHeaderFilters,[Set<string>,(value:Set<string>)=>void]>={origins:[originFilters,setOriginFilters],levels:[levelFilters,setLevelFilters],tiers:[tierFilters,setTierFilters],distinctions:[distintivoFilters,setDistintivoFilters]};
              const [current,setter]=groups[group];toggleFilter(current,value,setter);
            }}><CatalogCategories selected={localCategories} onChange={setLocalCategories}/></CatalogFilterBar>) }
        </div>

        {/* Content */}
        {tab === 'registry' ? <CommonCatalogExplorer link={searchParams.get('entry')} linkVersion={searchParams.get('version')} key={principal} principal={principal} viewMode={viewMode}
          getMicelclawAction={entry=>primaryAction(registryApp(undefined,entry),'registry')}/> : <ScrollArea className="min-h-0 flex-1">
          {isCatalogTab&&(registry.local_error||registry.installed_error||availableError)&&<p role="alert" className="mx-4 mt-3 rounded-lg border border-[var(--border)] bg-[var(--card)] p-3 text-sm text-[var(--text-dim)]">{tr('micelhub.registryFailed')}</p>}
          {tab==='disponibles'&&isAdmin&&<div className="flex justify-end px-4 pt-3"><Button variant="outline" size="sm" onClick={importFile}><Upload size={13}/>{tr('micelhub.registryImport')}</Button></div>}
          {tab === 'workshop' ? (
            <WorkshopTab key={principal} adaptedApps={catalog.flatMap(app=>app.source==='adapted' && app.resource.kind==='installed-app'?[app.resource.app]:[])} copyableApps={installedList.flatMap(app=>app.resource.kind==='installed-app'?[app.resource.app]:[])} onEditApp={isAdmin?setEditingApp:undefined} onCreateCopy={isAdmin?startCopy:undefined} />
          ) : tab === 'plugins' ? (
            <PluginsBrowser key={principal} focusId={focusPlugin} />
          ) : tab === 'installed' ? (
            /* Installed: view by agent */
            installedLoading ? (
              <div style={{ padding: 16 }}>
                {[1, 2, 3].map(i => <div key={i} style={{ height: 80, background: 'var(--surface)', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', marginBottom: 8, animation: 'pulse 2s infinite' }} />)}
              </div>
            ) : (
              <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                {shownAgents.filter(a => a.name !== '_system' || a.skills.length > 0).map(agent => (
                  <div key={agent.id}
                    onClick={() => setAssigningAgent(agent.id)}
                    style={{ background: 'var(--card)', border: assigningAgent === agent.id ? '1px solid var(--amber-dim)' : '1px solid var(--border)', borderRadius: 'var(--radius-md)', padding: '12px 14px', cursor: 'pointer', transition: 'var(--transition-fast)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <span style={{ fontSize: '1.125rem' }}>{agent.avatar ?? '🤖'}</span>
                      <span style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--text)' }}>{agent.display_name}</span>
                      <span style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', marginLeft: 'auto' }}>
                        {agent.skills.length} app{agent.skills.length !== 1 ? 's' : ''}
                      </span>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                      {agent.skills.map(s => {
                        const chipColor=officeColor(s.id)??officeColor(s.name.toLowerCase())??s.color??'#06b6d4';
                        return (
                        <span key={s.id} style={{
                          display: 'flex', alignItems: 'center', gap: 3,
                          padding: '3px 8px', fontSize: '0.6875rem',
                          background: `color-mix(in srgb, ${chipColor} 7%, transparent)`, border: `1px solid color-mix(in srgb, ${chipColor} 30%, transparent)`,
                          borderRadius: 'var(--radius-sm)', color: chipColor,
                        }}>
                          <AppIcon icon={s.icon ?? '📦'} icon_kind={s.icon_kind} color={chipColor} size={13} /> {(() => {
                            const key=s.skill_id??s.id;
                            const entry=catalog.find(item=>item.app_name===key || item.resource.kind==='installed-app' && item.resource.app.id===key || item.resource.kind==='native-skill' && item.resource.skill.skill_key===key);
                            return entry ? <button type="button" onClick={event=>{event.stopPropagation();selectApp(entry);}}>{s.name}</button> : s.name;
                          })()}
                          <button onClick={(e) => { e.stopPropagation(); handleUnassignSkill(agent.id, ((s as Record<string, unknown>).skill_id as string) ?? s.id); }}
                            title={tr('micelhub.removeApp', { name: s.name })}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: 0, display: 'flex', marginLeft: 2 }}>
                            <X size={10} />
                          </button>
                        </span>
                      );})}
                      {agent.skills.length === 0 && (
                        <span style={{ fontSize: '0.6875rem', color: 'var(--text-muted)' }}>{tr('micelhub.noAppsAssigned')}</span>
                      )}
                      <button onClick={(e) => { e.stopPropagation(); setAssigningAgent(agent.id); }} title={tr('micelhub.assignApps')}
                        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 22, height: 22, background: 'transparent', border: '1px dashed var(--border)', borderRadius: 'var(--radius-sm)', cursor: 'pointer', color: 'var(--text-muted)' }}>
                        <Plus size={12} />
                      </button>
                    </div>
                  </div>
                ))}
                {shownAgents.length === 0 && (
                  <div style={{ padding: 48, textAlign: 'center' }}>
                    <Puzzle size={40} style={{ color: 'var(--text-muted)', opacity: 0.3, marginBottom: 12 }} />
                    <p style={{ color: 'var(--text-dim)', fontSize: '0.875rem', margin: 0 }}>{tr('micelhub.noAgents')}</p>
                  </div>
                )}
              </div>
            )
          ) : isLoading ? (
            <div style={{ padding: 16, display: 'grid', gridTemplateColumns: catalogGridColumns, gap: 12 }}>
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} style={{ height: 140, background: 'var(--surface)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border)', animation: 'pulse 2s infinite' }} />
              ))}
            </div>
          ) : error ? (
            <div style={{ padding: 32, textAlign: 'center', color: 'var(--error)', fontSize: '0.875rem' }}>
              {error}<br />
              <button onClick={handleRefresh} style={{ marginTop: 8, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', padding: '6px 12px', color: 'var(--text)', cursor: 'pointer', fontSize: '0.8125rem', fontFamily: 'var(--font-sans)' }}>{tr('micelhub.retry')}</button>
            </div>
          ) : filtered.length === 0 ? (
            <div style={{ padding: 48, textAlign: 'center' }}>
              <Puzzle size={40} style={{ color: 'var(--text-muted)', opacity: 0.3, marginBottom: 12 }} />
              <p style={{ color: 'var(--text-dim)', fontSize: '0.875rem', margin: 0 }}>
                {search ? tr('micelhub.noLocalSearchResults') : tr('micelhub.noFilterResults')}
              </p>
            </div>
          ) : viewMode === 'list' ? (
            <div>

              {filtered.map((app) => (
                <AppListRow key={app.entry_id} app={app} origin={appOrigin(app)}
                  selected={selectedApp?.entry_id === app.entry_id}
                  onClick={() => selectApp(app)}
                  onRefresh={handleRefresh} catalogView={catalogView} agents={assignedAgents(app)} primaryAction={primaryAction(app)} />
              ))}
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: catalogGridColumns, gap: 12, padding: 16 }}>
              {filtered.map((app) => (
                <AppCard key={app.entry_id} app={app} origin={appOrigin(app)}
                  selected={selectedApp?.entry_id === app.entry_id}
                  onClick={() => selectApp(app)}
                  onRefresh={handleRefresh} catalogView={catalogView} agents={assignedAgents(app)} primaryAction={primaryAction(app)} />
              ))}
            </div>
          )}

        </ScrollArea>}
      </div>

      {shownApp && <AppDetail key={shownApp.entry_id} app={shownApp} catalogView={catalogView} primaryAction={primaryAction(shownApp)} origin={appOrigin(shownApp)} onBack={closeApp} onRefresh={handleRefresh}/>}
      {dialogs}

      {/* Assign Apps Modal (Installed tab) — shared component */}
      {uiOwner === principal && assigningAgent && (() => {
        const agent = agentsWithSkills.find(a => a.id === assigningAgent);
        if (!agent) return null;
        const currentIds = agent.skills.map((s: Record<string, unknown>) => (s.skill_id ?? s.id) as string);
        return (
          <SharedAssignAppsModal
            agentId={agent.id}
            agentName={agent.display_name}
            agentAvatar={agent.avatar ?? undefined}
            currentSkillIds={currentIds}
            initialSkillId={assignPackage?.resource.kind==='native-skill'?assignPackage.resource.skill.skill_key:assignPackage?.app_name}
            open={true}
            onClose={() => {setAssigningAgent(null);setAssignPackage(null);}}
            onSaved={() => { fetchInstalled(); setAssigningAgent(null);setAssignPackage(null); }}
          />
        );
      })()}

      <style>{`
        .micelhub-topbar { display:flex; align-items:center; gap:12px; flex-wrap:wrap; }
        .micelhub-tabs { display:flex; gap:2px; align-items:center; flex:1 1 510px; min-width:0; overflow-x:auto; }
        .micelhub-search { flex:1 1 280px; max-width:380px; min-width:0; }
        @media(max-width:768px) { .micelhub-search { flex-basis:100%; max-width:none; } .micelhub-tabs { flex-basis:100%; } }
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.5; }
        }
      `}</style>
    </div>
  );
}
