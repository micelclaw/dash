/** React port of OpenClaw e31bbf0 Workshop (MIT), ui/src/pages/skill-workshop.
 * api.ts, skill-workshop-page.tsx, view.tsx, view-shared.tsx and detail.tsx.
 * Core preserves the personal actor boundary. The layout follows MicelHub Dividido. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ArrowLeft, BookOpen, History, WandSparkles, Repeat2, FileText, FilePenLine, Archive, RotateCcw, Undo2, ArrowUpRight, Check, X, GitCompareArrows } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { chatDraftKey, readChatDraft, writeChatDraft } from '@/lib/chat-composer-draft';
import { SKILL_WORKSHOP_LEARNING_PROMPT } from './workshop-learning-prompt';
import { useAuthStore } from '@/stores/auth.store';
import MarkdownRenderer from '@/components/markdown/MarkdownRenderer';
import { splitFrontmatter, diffLines, activityTime, archivedWorkshopSkills, sortWorkshopSkills, undoFor, type Mutation } from './workshop-view-model';
import { workshopService as service, type WorkshopAgent, type WorkshopChange, type WorkshopConfig, type WorkshopMode, type WorkshopRead, type WorkshopSnapshot } from './workshop.service';

type Target = { name: string; file: string; version?: string; draft?: string };
type Collection = 'active' | 'drafts' | 'archived' | 'changes';

type Tab = 'Instrucciones' | 'Archivos' | 'Historial';

const tabs: Tab[] = ['Instrucciones', 'Archivos', 'Historial'];
const collections = { active: 'Activas', drafts: 'Borradores', archived: 'Archivadas', changes: 'Cambios' };
const text = (error: unknown) => error instanceof Error ? error.message : 'No se pudo leer el Taller.';
const instructions = (content: string) => splitFrontmatter(content).body;

export function WorkshopLearnedPanel() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const userId = useAuthStore(state => state.user?.id);
  const [learningError, setLearningError] = useState('');
  const [agents, setAgents] = useState<WorkshopAgent[]>([]);
  const [agentsError, setAgentsError] = useState('');
  const [globalMode,setGlobalMode] = useState<WorkshopMode | null>();
  const requested = params.get('agent');
  const agentId = agents.find(agent => agent.id === requested)?.id ?? agents[0]?.id;
  useEffect(() => {
    const scope = new AbortController();
    void service.agents(scope.signal).then(setAgents).catch(error => {
      if (!scope.signal.aborted) setAgentsError(text(error));
    });
    return () => scope.abort();
  }, []);
  function learn() {
        const agent = agents.find(row => row.id === agentId);
        if (!agent?.native_agent_id || !userId) {
          setLearningError('No se pudo resolver el agente en Chat.');
          return;
        }
        const key = chatDraftKey(userId, null, `welcome:${agent.native_agent_id}`);
        const draft = readChatDraft(key);
        if ((draft.text && draft.text !== SKILL_WORKSHOP_LEARNING_PROMPT) || draft.files.length || draft.submission) {
          setLearningError('Este agente ya tiene un borrador en Chat. Guárdalo o descártalo antes de preparar el aprendizaje.');
          return;
        }
        if (!writeChatDraft(key, { ...draft, text: SKILL_WORKSHOP_LEARNING_PROMPT })) {
          setLearningError('No se pudo preparar el borrador.');
          return;
        }
        setLearningError('');
        navigate('/chat?new=1&agent='+encodeURIComponent(agent.native_agent_id));

  }
  return <section className="mw-workshop" aria-label="Habilidades aprendidas">
    {learningError && <p role="alert">{learningError}</p>}
    {agentsError && <p role="alert">{agentsError}</p>}
    <div className="mw-toolbar"><div className="mw-agent"><span className="mw-avatar" aria-hidden="true">{agents.find(a => a.id === agentId)?.display_name.slice(0,1)}</span>
      <select aria-label="Agente" id="workshop-agent" className="mw-select" disabled={!agentId} value={agentId ?? ''} onChange={event => {
        const next = new URLSearchParams(params);
        next.set('agent', event.target.value);
        next.delete('skill');
        setParams(next, { replace: true });
      }}>
        {!agentId && <option value="">Sin agente disponible</option>}
        {agents.map(agent => <option key={agent.id} value={agent.id}>{agent.display_name || agent.name}</option>)}
      </select></div>
      <LearningMode onMode={setGlobalMode} />
      <button type="button" className="mw-button primary" data-action="learn" disabled={!agentId} onClick={learn}><WandSparkles />Aprender del historial</button>
    </div>
    {agentId && <AgentWorkshop key={agentId} agentId={agentId} mode={globalMode} onLearn={learn} agentName={agents.find(a=>a.id===agentId)?.display_name ?? ''} requestedSkill={params.get('skill')} />}
  </section>;
}

const modes: Record<WorkshopMode, string> = { off: 'Desactivado', propose: 'Proponer', auto: 'Automático' };

function LearningMode({onMode}: {onMode(mode: WorkshopMode | null): void}) {
  const role = useAuthStore(state => state.user?.role);
  const canEdit = role === 'owner' || role === 'admin';
  const [config, setConfig] = useState<WorkshopConfig>();

  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [readId, setReadId] = useState(0);
  useEffect(() => {
    const scope = new AbortController();
    void service.mode(scope.signal).then(value => {
      if (scope.signal.aborted) return;
      setConfig(value);
      onMode(value.mode);
    }).catch(cause => { if (!scope.signal.aborted) setError(text(cause)); });
    return () => scope.abort();
  }, [readId,onMode]);
  async function save(selected: WorkshopMode) {
    if (!config || !selected || selected === config.mode || busy) return;
    setBusy(true);
    try {
      const confirmed = await service.setMode(selected, config.revision);
      setConfig(confirmed);
      onMode(confirmed.mode);
    } catch (cause) {
      setConfig(undefined);
      onMode(null);
      setError(text(cause));
    } finally { setBusy(false); }
  }
  return <div className="mw-mode-wrap">
    <span className="mw-mode-label"><i aria-hidden="true" className={'mw-dot '+(config?.mode ?? 'off')} />Aprendizaje global</span>
    <div className="mw-mode" role="group" aria-label="Aprendizaje global">
      {(Object.keys(modes) as WorkshopMode[]).map(mode => <button type="button" key={mode} disabled={!config || !canEdit || busy}
        aria-pressed={config?.mode === mode} onClick={() => void save(mode)}>{modes[mode]}</button>)}
    </div>
    {!config?.mode && <span role="status">{error || config ? 'Sin confirmar' : 'Consultando…'}</span>}
    {error && <><p role="alert">{error}</p><Button size="sm" variant="outline" onClick={() => { setError(''); setReadId(value => value + 1); }}>Consultar modo</Button></>}
  </div>;
}

/** A keyed agent scope retires the list and viewer requests as a unit. */
function AgentWorkshop({ agentId, agentName, mode, requestedSkill, onLearn }: { agentId: string; mode?: WorkshopMode | null; onLearn(): void; agentName: string; requestedSkill: string | null }) {
  const role = useAuthStore(state => state.user?.role);
  const canEdit = role === 'owner' || role === 'admin';
  const [pending, setPending] = useState<Mutation>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [snapshot, setSnapshot] = useState<WorkshopSnapshot>();
  const [changes, setChanges] = useState<WorkshopChange[]>([]);
  const [feedError, setFeedError] = useState('');
  const [listError, setListError] = useState('');
  const [revision, setRevision] = useState(0);
  const [collection, setCollection] = useState<Collection>('active');
  const [sort, setSort] = useState('uses');

  const [target, setTarget] = useState<Target>();
  const [archivedSummary,setArchivedSummary] = useState<{name: string; version?: string; description?: string}>();
  const [mobileDetail, setMobileDetail] = useState(Boolean(requestedSkill));
  const operationScope = useRef<AbortController | null>(null);
  useEffect(() => () => { operationScope.current?.abort(); }, []);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLElement>(null);

  useEffect(() => {
    const scope = new AbortController();
    setListError('');
    setFeedError('');
    // The two RPCs share an agent scope, but a feed failure leaves the library readable.
    void service.learned(agentId, scope.signal).then(({ workshop }) => {
      if (scope.signal.aborted) return;
      setSnapshot(workshop);
      if (requestedSkill && workshop.archived.some(row => !row.live && row.name === requestedSkill)) setCollection('archived');
    }).catch(error => {
      if (!scope.signal.aborted) { setSnapshot(undefined); setListError(text(error)); }
    });
    void service.changes(agentId, scope.signal).then(feed => {
      if (!scope.signal.aborted) setChanges(feed);
    }).catch(error => {
      if (!scope.signal.aborted) { setChanges([]); setFeedError(text(error)); }
    });
    return () => scope.abort();
  }, [agentId, requestedSkill, revision]);

  const active = sortWorkshopSkills(snapshot,changes,sort);
  const archived = archivedWorkshopSkills(snapshot);
  if (sort === 'name') archived.sort((a,b)=>a.name.localeCompare(b.name));
  const drafts = [...snapshot?.drafts ?? []].sort((a,b) => b.created_at_ms - a.created_at_ms);
  const label = (key: string) => collection === 'drafts' ? drafts.find(draft => draft.id === key)?.skill_name ?? key : key;
  const names = collection === 'drafts' ? drafts.map(draft => draft.id) : collection === 'active' ? active.map(row => row.name) : collection === 'archived' ?
    archived.map(row => row.name) : [...new Set(changes.map(row => row.skill_name))];
  const filtered = names;
  const first = (name: string): Target => ({ name: label(name), draft: collection === 'drafts' ? name : undefined, file: 'SKILL.md', version: collection === 'drafts' ? undefined : archived.find(row => row.name === name)?.versions[0]?.id });
  const chosen = target ?? (requestedSkill && names.includes(requestedSkill) ? first(requestedSkill) : filtered[0] ? first(filtered[0]) : undefined);
  const selected = chosen && names.includes(chosen.draft ?? chosen.name) ? chosen : undefined;
  const liveSkill = active.find(row => row.name === selected?.name);
  const selectedDraft = drafts.find(row => row.id === selected?.draft);
  const counts = { active: active.length, archived: archived.length, drafts: drafts.length, changes: changes.length };
  const open = (name: string) => {
    setTarget(first(name));
    setMobileDetail(true);
    requestAnimationFrame(() => heading.current?.focus());
  };

  async function mutate() {
    if (!pending || busy || operationScope.current) return;
    const scope = new AbortController();
    operationScope.current = scope;
    setBusy(true);
    setNotice('');
    try {
      const result = pending.draft && (pending.kind === 'apply' || pending.kind === 'discard')
        ? await service.reviewDraft(agentId, pending.name, pending.draft, pending.kind)
        : pending.kind === 'archive'
          ? await service.archive(agentId, pending.name)
          : await service.restore(agentId, pending.name, pending.version);
      if (scope.signal.aborted) return;
      const {workshop} = await service.learned(agentId,scope.signal);
      if (scope.signal.aborted) return;
      setSnapshot(workshop);
      if (pending.kind !== 'discard') {
        const live = workshop.skills.some(row => row.name === pending.name);
        const version = live ? undefined : workshop.archived.find(row => row.name === pending.name)?.versions[0]?.id;
        setCollection(live ? 'active' : 'archived');
        setTarget({name:pending.name,file:'SKILL.md',version});
      } else {
        setTarget(undefined);
      }
      setNotice(result.projection_synced ? 'Cambio confirmado.' : 'Cambio guardado. La visibilidad para el agente sigue pendiente.');
    } catch (error) {
      if (!scope.signal.aborted) setNotice(text(error));
    } finally {
      operationScope.current = null;
      if (!scope.signal.aborted) {
        setPending(undefined);
        setBusy(false);
        setRevision(value => value + 1);
      }
    }
  }

  return <>
    {notice && <div className="mw-notice" role="status"><span>{notice}</span><button className="mw-button quiet icon" aria-label="Cerrar aviso" onClick={()=>setNotice('')}><X /></button></div>}
    {pending && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] p-3">
      <p>¿Confirmas el cambio en {pending.name}?</p>
      <Button size="sm" disabled={busy} onClick={() => void mutate()}>Confirmar cambio</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => setPending(undefined)}>Cancelar</Button>
    </div>}
    {listError && <p role="alert">{listError} <button className="mw-button" onClick={()=>setRevision(value=>value+1)}>Reintentar</button></p>}
    <div className={'mw-layout'+(mobileDetail && selected ? ' mw-focused' : '')}>
      <div className="mw-mobile-back"><button type="button" className="mw-button quiet" onClick={() => {
        setMobileDetail(false);
        requestAnimationFrame(() => list.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"][data-skill-name]')?.focus());
      }}><ArrowLeft />Volver a habilidades</button></div>
      <aside ref={list} aria-label="Biblioteca del taller" className="mw-library">
        <div className="mw-library-head"><div className="mw-collection-tabs" role="group" aria-label="Colección de habilidades">
          {(['active','archived','drafts'] as const).filter(value =>
            value !== 'drafts' || counts.drafts || (mode === undefined ? snapshot?.mode : mode) === 'propose').map(value =>
            <button type="button" key={value} className="mw-collection-tab" aria-pressed={collection === value}
              onClick={() => { setTarget(undefined); setCollection(value); }}>{collections[value]} <span className={'mw-count'+(value === 'drafts' ? ' pending' : '')}>{counts[value]}</span></button>)}
        </div><div className="mw-order">
          {collection !== 'drafts' && collection !== 'changes' ? <select aria-label="Orden de habilidades" className="mw-select" value={sort} onChange={event => setSort(event.target.value)}>
            <option value="uses">Más usadas</option><option value="recent">Actividad reciente</option><option value="name">Nombre</option>
          </select> : <span className="mw-history-label">{{drafts:'Pendientes de revisión',changes:'Historial del taller' }[collection]}</span>}
          <button type="button" className={'mw-button icon'+(collection === 'changes' ? ' active' : '')} aria-label="Historial del taller" onClick={() => {setTarget(undefined);setCollection('changes')}}><History /></button>
        </div></div>
        {collection === 'changes' && feedError && <p role="alert">{feedError}</p>}
        <div className="mw-items">
          {collection === 'changes' ? changes.filter(change => filtered.includes(change.skill_name)).map((change, index) =>
            <button type="button" key={change.id ?? index} data-skill-name={change.skill_name} aria-current={selected?.name === change.skill_name}
              className="flex w-full items-start gap-2 rounded-md p-2 text-left hover:bg-[var(--surface-hover)]"
              onClick={() => open(change.skill_name)}>
              <History size={15} className="mt-1 shrink-0" />
              <span className="min-w-0 break-words"><strong>{change.skill_name}</strong>
                <span className="block text-xs text-muted-foreground">{change.summary || change.action}</span>
                <time className="block text-xs text-muted-foreground">{new Date(change.created_at_ms).toLocaleString()}</time>
              </span>
            </button>
          ) : filtered.map(key => {
            const name = label(key), skill = active.find(row => row.name === name);
            const change = changes.find(row => row.skill_name === name);
            const draft = drafts.find(row => row.id === key);
            const isSelected = (selected?.draft ?? selected?.name) === key;
            const undo = change && undoFor(change,snapshot?.archived.find(row=>row.name===name)?.versions);
            return <article key={key} className={'mw-item'+(isSelected ? ' selected' : '')}>
              <button type="button" className="mw-item-select" data-skill-name={key} aria-label={name} aria-pressed={isSelected} onClick={() => open(key)}>
                <span className="mw-item-name">{draft ? <FilePenLine /> : <BookOpen />}{name}</span>
                <span className="mw-item-description">{draft?.summary || skill?.description || change?.summary}</span>
                <span className="mw-item-meta"><span><Repeat2 />{draft ? 'Borrador pendiente' : skill?.use_count ? skill.use_count+' usos' : 'Aún no se ha usado'}</span>
                  {skill?.last_used_at_ms && <span>{activityTime(skill.last_used_at_ms)}</span>}</span>
              </button>
              {(draft || change) && <div className="mw-item-change"><span>{draft ? 'Requiere revisión' : change?.summary}</span>
                {draft ? <button className="mw-button quiet small" onClick={() => open(key)}><ArrowUpRight />Revisar</button> :
                  canEdit && undo && <button className="mw-button quiet small" onClick={() => setPending(undo)}><Undo2 />Deshacer</button>}
              </div>}
            </article>;
          })}
          {!filtered.length && <div role="status" className="mw-empty">{collection === 'drafts' ? <FilePenLine /> : <BookOpen />}
            <strong>{!snapshot ? listError || 'Cargando habilidades…' : {
              active:'Todavía no hay habilidades aprendidas',archived:'No hay habilidades archivadas',drafts:'No hay borradores pendientes',changes:'No hay cambios registrados',
            }[collection]}</strong>
            {snapshot && <><p>{{active:'Puedes empezar revisando las conversaciones de este agente.',archived:'Las habilidades que archives se conservarán aquí.',drafts:'Las propuestas de aprendizaje aparecerán aquí.',changes:''}[collection]}</p>
              {collection === 'active' && <button className="mw-button primary" onClick={onLearn}><WandSparkles />Aprender del historial</button>}</>}
          </div>}

        </div><div className="mw-list-footer"><BookOpen />Habilidades aprendidas por {agentName}</div>
      </aside>
      {!selected && <section className="mw-detail"><div className="mw-empty"><BookOpen /><strong>Selecciona una habilidad</strong>Sus instrucciones, archivos e historial aparecerán aquí.</div></section>}
      {selected && <section aria-label="Detalle de habilidad aprendida" className="mw-detail"><div className="mw-detail-top">
        <div className="mw-detail-title"><h3 ref={heading} tabIndex={-1}>{selected.name}</h3>
        {!selectedDraft && canEdit && <button className="mw-button small" disabled={busy} onClick={() => setPending({name:selected.name,kind:selected.version?'restore':'archive',version:selected.version})}>
          {selected.version ? <RotateCcw /> : <Archive />}{selected.version ? 'Restaurar habilidad' : 'Archivar'}</button>}
        {selectedDraft && <span className="mw-badge amber">Borrador pendiente</span>}</div>
        <p className="mw-detail-desc">{selectedDraft ? 'Propuesta de aprendizaje · '+activityTime(selectedDraft.created_at_ms) : liveSkill?.description || (archivedSummary?.name === selected.name && archivedSummary.version === selected.version ? archivedSummary.description : undefined)}</p>
        {!selectedDraft && <div className="mw-detail-meta"><span className="mw-badge">{liveSkill ? 'Aprendida' : 'Archivada'}</span><span><Repeat2 />{liveSkill?.use_count ?? 0} usos{liveSkill?.last_used_at_ms ? ' · '+activityTime(liveSkill.last_used_at_ms) : ''}</span><span>{snapshot?.archived.find(r=>r.name===selected.name)?.versions.length ?? 0} versiones guardadas</span></div>}
        {!selectedDraft && changes.filter(r=>r.skill_name===selected.name).slice(0,1).map(change=><div className="mw-change" key={change.id}><div className="mw-change-text"><strong>{change.actor} · {activityTime(change.created_at_ms)}</strong>{change.summary}</div>
          {canEdit && undoFor(change,snapshot?.archived.find(row=>row.name===change.skill_name)?.versions) && <button className="mw-button quiet small" onClick={()=>setPending(undoFor(change,snapshot?.archived.find(row=>row.name===change.skill_name)?.versions))}><Undo2 />Deshacer</button>}</div>)}
        </div>
        {selectedDraft && <div className="mw-draft-info"><strong>Motivo de la propuesta</strong><br/>{selectedDraft.summary}</div>}
        <SkillDetail key={collection+':'+(selected.draft ?? selected.name)+':'+revision} initialTab={collection === 'changes' ? 'Historial' : 'Instrucciones'} agentId={agentId} target={selected} onSummary={setArchivedSummary} setTarget={setTarget} feedError={feedError} hasLive={Boolean(liveSkill)}
          onMutation={canEdit && !busy ? setPending : undefined} changes={changes.filter(row => row.skill_name === selected.name)} versions={snapshot?.archived.find(row => row.name === selected.name)?.versions ?? []} />
        {selectedDraft && canEdit && <><div className="mw-draft-actions"><button className="mw-button primary" disabled={busy} onClick={()=>setPending({name:selected.name,kind:'apply',draft:selected.draft})}><Check />Aplicar propuesta</button><button className="mw-button" disabled={busy} onClick={()=>setPending({name:selected.name,kind:'discard',draft:selected.draft})}><X />Descartar</button></div>{liveSkill && <p className="mw-draft-footnote">La propuesta se aplicará a la habilidad y conservará su versión anterior.</p>}</>}
      </section>}
    </div>
  </>;
}

function SkillDetail({ onSummary, initialTab, agentId, target, setTarget, changes, versions, feedError, onMutation, hasLive }: {
  onSummary(value: { name: string; version?: string; description?: string }): void; initialTab: Tab; hasLive: boolean; agentId: string; target: Target; setTarget(target: Target): void;
  changes: WorkshopChange[]; versions: WorkshopSnapshot['archived'][number]['versions']; feedError: string; onMutation?(mutation: Mutation): void;
}) {
  const [compare, setCompare] = useState(true);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [read, setRead] = useState<{ target: Target; data?: WorkshopRead; error?: string }>();
  const file = tab === 'Archivos' ? target.file : 'SKILL.md';
  const [comparedVersion,setComparedVersion] = useState<string>();
  const { name, draft } = target;
  const version = tab === 'Historial' ? comparedVersion : target.version;
  useEffect(() => {
    const scope = new AbortController();
    const current = { name, file, version, draft };
    void service.skill(agentId, name, { file_path: file, version_id: version, draft_id: draft }, scope.signal).then(data => {
      if (!scope.signal.aborted) {
        setRead({ target: current, data });
        if (!draft && version && file === 'SKILL.md') onSummary({name,version,description:splitFrontmatter(data.content).description});
      }
    }).catch(error => {
      if (!scope.signal.aborted) setRead({ target: current, error: text(error) });
    });
    return () => scope.abort();
  }, [agentId, name, file, version, draft,onSummary]);

  const showComparison = hasLive && Boolean(version || draft) && tab === 'Instrucciones' && compare;
  const current = read?.target.name === name && read.target.file === file && read.target.version === version && read.target.draft === draft ? read : undefined;
  const files = read?.target.name === name && read.target.version === version ? read.data?.files.filter(path => path !== 'SKILL.md') ?? [] : [];
  const retained = new Set(changes.slice(0,-1).map(row => row.version_id));
  const openVersion = (version?: string) => {
    setTarget({ name, file: 'SKILL.md', version });
    setTab('Instrucciones');
  };
  return <>
    {(!draft || files.length > 0) && <nav className="mw-tabs" role="tablist" aria-label="Contenido de la habilidad">
      {tabs.map(value => <button type="button" role="tab" className="mw-tab" key={value} aria-selected={tab === value} onClick={() => {
        setTab(value);
        if (value === 'Archivos' && target.file === 'SKILL.md' && files[0]) setTarget({...target,file:files[0]});
        if (value === 'Instrucciones' && target.file !== 'SKILL.md') setTarget({...target,file:'SKILL.md'});
      }}>{value}
        {value !== 'Instrucciones' && <span className="mw-count">{value === 'Archivos' ? current?.data?.files.length : changes.length + versions.filter(row=>!retained.has(row.id)).length}</span>}</button>)}
    </nav>}<div className="mw-detail-body" role="tabpanel">
    {version && hasLive && tab !== 'Historial' && <p className="mb-2 text-sm text-muted-foreground">Versión guardada {hasLive && <Button variant="link" size="sm" onClick={() => openVersion()}>Ver actual</Button>}</p>}
    {hasLive && version && tab === 'Instrucciones' && <Button size="sm" variant="outline" aria-pressed={compare} onClick={() => setCompare(value => !value)}>
      {compare ? 'Leer instrucciones completas' : 'Comparar con la versión actual'}
    </Button>}
    {tab === 'Historial' ? <div className="mw-history" aria-label="Historial de la habilidad">
      {feedError && <p role="alert">{feedError}</p>}
      {!changes.length && !versions.length && !feedError && <p>No hay cambios registrados.</p>}
      <p className="mw-history-intro">Versiones de esta habilidad. Restaurar conserva una copia de la versión actual.</p>
      {changes.map((row,index) => {
        // The preceding change captured this row's resulting version before replacing it.
        const retainedVersion = index > 0 ? versions.find(v => v.id === changes[index-1]?.version_id) : undefined;
        const number = changes.at(-1)?.action === 'create' ? changes.length-index : undefined;
        const mutation = undoFor(row,versions);
        return <div className="mw-version" key={row.id ?? index}>
          <div className="mw-version-info"><strong>{number ? 'Versión '+number : (index === 0 ? 'Última versión' : 'Versión guardada')}</strong>
            {index === 0 && <span className="mw-badge green">{hasLive ? 'Actual' : 'Última guardada'}</span>}
            <p>{row.summary}</p><small>{new Date(row.created_at_ms).toLocaleString()} · {row.actor}</small>
          </div><div className="mw-version-actions">
            {retainedVersion && <button className="mw-button small" onClick={()=>setComparedVersion(retainedVersion.id)}><GitCompareArrows />Comparar</button>}
            {retainedVersion && onMutation && <button className="mw-button small" onClick={()=>onMutation({kind:'restore',name,version:retainedVersion.id})}><RotateCcw />Restaurar</button>}
            {!retainedVersion && mutation && onMutation && <button className="mw-button small" onClick={()=>onMutation(mutation)}><Undo2 />Deshacer</button>}
          </div>
        </div>;
      })}
      {versions.filter(row => !retained.has(row.id)).map(row => <div className="mw-version" key={row.id}>
        <div className="mw-version-info"><strong>Versión guardada</strong><p>{row.created_at_ms ? new Date(row.created_at_ms).toLocaleString() : row.id}</p></div>
        <div className="mw-version-actions"><button className="mw-button small" onClick={()=>setComparedVersion(row.id)}><GitCompareArrows />Comparar</button>
        {onMutation && <button className="mw-button small" onClick={()=>onMutation({kind:'restore', name,version:row.id})}><RotateCcw />Restaurar</button>}</div>
      </div>)}
      {version && current?.data && (hasLive ? <WorkshopComparison key={version} agentId={agentId} name={name} candidate={current.data.content} draft={false}
        onClose={()=>setComparedVersion(undefined)} /> : <div className="mw-prose"><MarkdownRenderer content={instructions(current.data.content)} /></div>)}
    </div> : <>
      {tab === 'Archivos' && <div className="mw-file-layout"><div className="mw-file-list">
        {['SKILL.md',...files].map(path=><button key={path} className="mw-file" aria-pressed={file===path} onClick={()=>setTarget({...target,file:path})}><FileText />{path}</button>)}
      </div><div><div className="mw-file-caption">{file} · Lectura</div>{current?.data && <pre className="mw-code">{current.data.content}</pre>}</div></div>}
      {current?.error ? <p role="alert">{current.error}</p> : !current?.data ? <p role="status">Cargando contenido…</p>
        : tab === 'Instrucciones' ? showComparison
          ? <WorkshopComparison key={JSON.stringify([agentId, name, version, draft])} agentId={agentId} name={name} candidate={current.data.content} draft={Boolean(draft)} />
          : <div className="mw-prose"><MarkdownRenderer highlight={false} content={instructions(current.data.content)} /></div>
        : null}
    </>}</div>
  </>;
}

/** Port of the 11.7 viewer's parallel live read and bounded line comparison. */
function WorkshopComparison({ agentId, name, candidate, draft, onClose }: { agentId: string; name: string; candidate: string; draft: boolean; onClose?(): void }) {
  const [live, setLive] = useState<string>();
  const [error, setError] = useState('');
  useEffect(() => {
    const scope = new AbortController();
    void service.skill(agentId, name, { file_path: 'SKILL.md' }, scope.signal).then(result => {
      if (!scope.signal.aborted) setLive(result.content);
    }).catch(cause => { if (!scope.signal.aborted) setError(text(cause)); });
    return () => scope.abort();
  }, [agentId, name]);
  const lines = useMemo(() => {
    if (live === undefined) return undefined;
    return diffLines(draft ? live : candidate, draft ? candidate : live);
  }, [live, candidate, draft]);
  if (error || lines === null || lines?.every(row => row.kind === 'same')) return <>
    <p role={error ? 'alert' : 'status'}>{error || (lines === null ? 'La comparación supera el tamaño disponible.' : 'Las instrucciones coinciden.')}</p>
    {onClose && <button className="mw-button small quiet" onClick={onClose}><X />Cerrar comparación</button>}
    <MarkdownRenderer highlight={false} content={instructions(candidate)} />
  </>;
  if (!lines) return <p role="status">Cargando comparación…</p>;
  return <section className="mw-diff" aria-label="Comparación de instrucciones"><div className="mw-diff-title"><strong>{draft ? 'Cambios propuestos' : 'Comparación de instrucciones'}</strong>{onClose ? <button className="mw-button quiet icon" aria-label="Cerrar comparación" onClick={onClose}><X /></button> : <span>SKILL.md</span>}</div>
    <div className="mw-diff-grid">{(['del','add'] as const).map(kind=><section key={kind} className="mw-diff-side"><h5>{kind==='del' ? (draft?'Habilidad actual':'Versión guardada') : (draft?'Borrador':'Versión actual')}</h5>
      {lines.filter(row=>row.kind===(kind==='del'?'remove':'add')).map((row,i)=><p key={i} data-diff-kind={kind} className={'mw-diff-line '+(kind==='del'?'removed':'added')}><span aria-hidden="true">{kind==='del'?'−':'+'}</span>{row.text}</p>)}
    </section>)}</div>{!draft && <p className="mw-history-intro">Se muestran las líneas de instrucciones que cambiaron.</p>}</section>;
}
