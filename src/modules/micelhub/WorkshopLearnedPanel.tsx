/** React port of OpenClaw e31bbf0 Workshop (MIT), ui/src/pages/skill-workshop.
 * api.ts, skill-workshop-page.tsx, view.tsx, view-shared.tsx and detail.tsx.
 * Core preserves the personal actor boundary. The layout follows MicelHub Dividido. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ArrowLeft, BookOpen, History, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { chatDraftKey, readChatDraft, writeChatDraft } from '@/lib/chat-composer-draft';
import { SKILL_WORKSHOP_LEARNING_PROMPT } from './workshop-learning-prompt';
import { useAuthStore } from '@/stores/auth.store';
import { visitTextDiff } from '@/modules/chat/openclaw/review-diff/tool-call-diff';
import MarkdownRenderer from '@/components/markdown/MarkdownRenderer';
import { workshopService as service, type WorkshopAgent, type WorkshopChange, type WorkshopConfig, type WorkshopMode, type WorkshopRead, type WorkshopSnapshot } from './workshop.service';

type Target = { name: string; file: string; version?: string; draft?: string };
type Collection = 'active' | 'drafts' | 'archived' | 'changes';
type Mutation = { name: string; kind: 'archive' | 'restore' | 'apply' | 'discard'; version?: string; draft?: string };
type Tab = 'Instrucciones' | 'Archivos' | 'Historial';

const control = 'h-9 min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-sm';
const tabs: Tab[] = ['Instrucciones', 'Archivos', 'Historial'];
const collections = { active: 'Activas', drafts: 'Borradores', archived: 'Archivadas', changes: 'Cambios' };
const text = (error: unknown) => error instanceof Error ? error.message : 'No se pudo leer el Taller.';
const instructions = (content: string) => content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');

export function WorkshopLearnedPanel() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const userId = useAuthStore(state => state.user?.id);
  const [learningError, setLearningError] = useState('');
  const [agents, setAgents] = useState<WorkshopAgent[]>([]);
  const [agentsError, setAgentsError] = useState('');
  const requested = params.get('agent');
  const agentId = agents.find(agent => agent.id === requested)?.id ?? agents[0]?.id;
  useEffect(() => {
    const scope = new AbortController();
    void service.agents(scope.signal).then(setAgents).catch(error => {
      if (!scope.signal.aborted) setAgentsError(text(error));
    });
    return () => scope.abort();
  }, []);
  return <section className="@container space-y-3 text-sm" aria-label="Habilidades aprendidas">
    {learningError && <p role="alert">{learningError}</p>}
    {agentsError && <p role="alert">{agentsError}</p>}
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor="workshop-agent">Agente</label>
      <select id="workshop-agent" className={control} disabled={!agentId} value={agentId ?? ''} onChange={event => {
        const next = new URLSearchParams(params);
        next.set('agent', event.target.value);
        next.delete('skill');
        setParams(next, { replace: true });
      }}>
        {!agentId && <option value="">Sin agente disponible</option>}
        {agents.map(agent => <option key={agent.id} value={agent.id}>{agent.display_name || agent.name}</option>)}
      </select>
      <LearningMode />
      <Button size="sm" variant="outline" disabled={!agentId} onClick={() => {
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
      }}>Aprender del historial</Button>
    </div>
    {agentId && <AgentWorkshop key={agentId} agentId={agentId} requestedSkill={params.get('skill')} />}
  </section>;
}

const modes: Record<WorkshopMode, string> = { off: 'Desactivado', propose: 'Proponer', auto: 'Automático' };

function LearningMode() {
  const role = useAuthStore(state => state.user?.role);
  const canEdit = role === 'owner' || role === 'admin';
  const [config, setConfig] = useState<WorkshopConfig>();
  const [selected, setSelected] = useState<WorkshopMode | ''>('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [readId, setReadId] = useState(0);
  useEffect(() => {
    const scope = new AbortController();
    void service.mode(scope.signal).then(value => {
      if (scope.signal.aborted) return;
      setConfig(value);
      setSelected(value.mode ?? '');
    }).catch(cause => { if (!scope.signal.aborted) setError(text(cause)); });
    return () => scope.abort();
  }, [readId]);
  async function save() {
    if (!config || !selected || selected === config.mode || busy) return;
    setBusy(true);
    try {
      const confirmed = await service.setMode(selected, config.revision);
      setConfig(confirmed);
      setSelected(confirmed.mode ?? '');
    } catch (cause) {
      setConfig(undefined);
      setError(text(cause));
    } finally { setBusy(false); }
  }
  return <div className="flex flex-wrap items-center gap-2">
    <label htmlFor="workshop-mode">Aprendizaje global</label>
    <select id="workshop-mode" className={control} disabled={!config || !canEdit || busy}
      value={selected} onChange={event => setSelected(event.target.value as WorkshopMode)}>
      <option value="" disabled>{error || config ? 'Sin confirmar' : 'Consultando…'}</option>
      {(Object.keys(modes) as WorkshopMode[]).map(mode => <option key={mode} value={mode}>{modes[mode]}</option>)}
    </select>
    {canEdit && config && selected !== config.mode && selected && <Button size="sm" disabled={busy} onClick={() => void save()}>Guardar modo global</Button>}
    {error && <><p role="alert">{error}</p><Button size="sm" variant="outline" onClick={() => { setError(''); setReadId(value => value + 1); }}>Consultar modo</Button></>}
  </div>;
}

/** A keyed agent scope retires the list and viewer requests as a unit. */
function AgentWorkshop({ agentId, requestedSkill }: { agentId: string; requestedSkill: string | null }) {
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
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<Target>();
  const [mobileDetail, setMobileDetail] = useState(Boolean(requestedSkill));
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

  const recent = (name: string, updated = 0, used = 0) =>
    Math.max(updated, used, changes.find(row => row.skill_name === name)?.created_at_ms ?? 0);
  const active = [...snapshot?.skills ?? []].sort((a, b) => {
    if (sort === 'name') return a.name.localeCompare(b.name);
    const recency = recent(b.name, b.updated_at_ms, b.last_used_at_ms) - recent(a.name, a.updated_at_ms, a.last_used_at_ms);
    return (sort === 'uses' ? (b.use_count ?? 0) - (a.use_count ?? 0) : 0) || recency || a.name.localeCompare(b.name);
  });
  const archived = (snapshot?.archived ?? []).filter(row => !row.live && row.versions.length > 0)
    .sort((a, b) => (b.versions[0]?.created_at_ms ?? 0) - (a.versions[0]?.created_at_ms ?? 0));
  const drafts = snapshot?.drafts ?? [];
  const label = (key: string) => collection === 'drafts' ? drafts.find(draft => draft.id === key)?.skill_name ?? key : key;
  const names = collection === 'drafts' ? drafts.map(draft => draft.id) : collection === 'active' ? active.map(row => row.name) : collection === 'archived' ?
    archived.map(row => row.name) : [...new Set(changes.map(row => row.skill_name))];
  const filtered = names.filter(name => label(name).toLowerCase().includes(query.trim().toLowerCase()));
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
    if (!pending || busy) return;
    setBusy(true);
    setNotice('');
    try {
      const result = pending.draft && (pending.kind === 'apply' || pending.kind === 'discard')
        ? await service.reviewDraft(agentId, pending.name, pending.draft, pending.kind)
        : pending.kind === 'archive'
          ? await service.archive(agentId, pending.name)
          : await service.restore(agentId, pending.name, pending.version);
      setNotice(result.projection_synced ? 'Cambio confirmado.' : 'Cambio guardado. La visibilidad para el agente sigue pendiente.');
    } catch (error) {
      setNotice(text(error));
    } finally {
      setPending(undefined);
      setBusy(false);
      setTarget(undefined);
      setRevision(value => value + 1);
    }
  }

  return <>
    {notice && <p role="status">{notice}</p>}
    {pending && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] p-3">
      <p>¿Confirmas el cambio en {pending.name}?</p>
      <Button size="sm" disabled={busy} onClick={() => void mutate()}>Confirmar cambio</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => setPending(undefined)}>Cancelar</Button>
    </div>}
    {listError && <p role="alert">{listError}</p>}
    <div className="grid min-w-0 gap-3 @min-[760px]:grid-cols-[minmax(15rem,0.8fr)_minmax(0,2fr)]">
      <aside ref={list} aria-label="Biblioteca del taller" className={`min-w-0 space-y-3 rounded-lg border border-[var(--border)] p-3 ${mobileDetail && selected ? 'hidden @min-[760px]:block' : ''}`}>
        <div className="flex flex-wrap gap-1" aria-label="Colección">
          {(Object.keys(collections) as Collection[]).filter(value =>
            value !== 'drafts' || counts.drafts > 0 || snapshot?.mode === 'propose' || collection === 'drafts').map(value =>
            <Button key={value} size="sm" variant={collection === value ? 'secondary' : 'ghost'} aria-pressed={collection === value}
              onClick={() => { setTarget(undefined); setCollection(value); }}>{collections[value]} <span aria-hidden="true" className="text-xs opacity-70">{counts[value]}</span></Button>)}
          <Button size="icon" variant="ghost" aria-label="Actualizar taller" onClick={() => setRevision(value => value + 1)}><RefreshCw size={15} /></Button>
        </div>
        <Input aria-label="Buscar habilidad" value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar habilidad…" />
        {collection === 'active' && <select aria-label="Orden de habilidades" className={control} value={sort} onChange={event => setSort(event.target.value)}>
          <option value="uses">Más usadas</option><option value="recent">Actividad reciente</option><option value="name">Nombre</option>
        </select>}
        {collection === 'changes' && feedError && <p role="alert">{feedError}</p>}
        <div className="space-y-1">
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
          ) : filtered.map(name => <button type="button" key={name} data-skill-name={name} aria-current={(selected?.draft ?? selected?.name) === name}
            className="flex w-full min-w-0 items-center gap-2 rounded-md border border-transparent p-2 text-left hover:bg-[var(--surface-hover)] aria-current:border-[var(--border)] aria-current:bg-[var(--surface-hover)]" onClick={() => open(name)}>
            <BookOpen size={15} className="shrink-0" /><span className="break-all">{label(name)}</span>
          </button>)}
          {!filtered.length && <p role="status" className="p-2 text-muted-foreground">{snapshot || listError ? 'No hay habilidades en esta colección.' : 'Cargando habilidades…'}</p>}
        </div>
      </aside>
      {selected && <section aria-label="Detalle de habilidad aprendida" className={`min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 ${mobileDetail ? '' : 'hidden @min-[760px]:block'}`}>
        <Button variant="ghost" size="sm" className="@min-[760px]:hidden" onClick={() => {
          setMobileDetail(false);
          requestAnimationFrame(() => Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[data-skill-name]') ?? [])
            .find(button => button.dataset.skillName === (selected.draft ?? selected.name))?.focus());
        }}><ArrowLeft size={15} />Volver a la biblioteca</Button>
        <h3 ref={heading} tabIndex={-1} className="break-all text-lg font-semibold">{selected.name}</h3>
        {(selectedDraft?.summary || liveSkill?.description) && <p className="mt-1 text-muted-foreground">{selectedDraft?.summary || liveSkill?.description}</p>}
        <p className="mt-1 text-xs text-muted-foreground">{selectedDraft
          ? (liveSkill ? 'Propuesta de actualización' : 'Propuesta de nueva habilidad')
          : (liveSkill ? `Activa · ${liveSkill.use_count ?? 0} usos` : 'Archivada')}</p>
        {canEdit && <div className="mt-2 flex flex-wrap gap-2">
          {selected.draft ? <>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setPending({ name: selected.name, kind: 'apply', draft: selected.draft })}>Aplicar borrador</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setPending({ name: selected.name, kind: 'discard', draft: selected.draft })}>Descartar borrador</Button>
          </> : <Button size="sm" variant="outline" disabled={busy} onClick={() => setPending({
            name: selected.name, kind: selected.version ? 'restore' : 'archive', version: selected.version,
          })}>{selected.version ? 'Restaurar versión' : 'Archivar'}</Button>}
        </div>}
        <SkillDetail key={(selected.draft ?? selected.name)+':'+revision} agentId={agentId} target={selected} setTarget={setTarget} feedError={feedError} hasLive={Boolean(liveSkill)}
          onMutation={canEdit && !busy ? setPending : undefined} changes={changes.filter(row => row.skill_name === selected.name)} versions={snapshot?.archived.find(row => row.name === selected.name)?.versions ?? []} />
      </section>}
    </div>
  </>;
}

function SkillDetail({ agentId, target, setTarget, changes, versions, feedError, onMutation, hasLive }: {
  hasLive: boolean; agentId: string; target: Target; setTarget(target: Target): void;
  changes: WorkshopChange[]; versions: WorkshopSnapshot['archived'][number]['versions']; feedError: string; onMutation?(mutation: Mutation): void;
}) {
  const [compare, setCompare] = useState(true);
  const [tab, setTab] = useState<Tab>('Instrucciones');
  const [read, setRead] = useState<{ target: Target; data?: WorkshopRead; error?: string }>();
  const file = tab === 'Instrucciones' ? 'SKILL.md' : target.file;
  const { name, version, draft } = target;
  useEffect(() => {
    const scope = new AbortController();
    const current = { name, file, version, draft };
    void service.skill(agentId, name, { file_path: file, version_id: version, draft_id: draft }, scope.signal).then(data => {
      if (!scope.signal.aborted) setRead({ target: current, data });
    }).catch(error => {
      if (!scope.signal.aborted) setRead({ target: current, error: text(error) });
    });
    return () => scope.abort();
  }, [agentId, name, file, version, draft]);

  const showComparison = hasLive && Boolean(version || draft) && tab === 'Instrucciones' && compare;
  const current = read?.target.name === name && read.target.file === file && read.target.version === version ? read : undefined;
  const files = read?.target.name === name && read.target.version === version ? read.data?.files.filter(path => path !== 'SKILL.md') ?? [] : [];
  const retained = new Set(changes.map(row => row.version_id));
  function undo(change: WorkshopChange): Mutation | undefined {
    if (!change.version_id) {
      return ['create', 'restore'].includes(change.action) ? { name, kind: 'archive' } : undefined;
    }
    if (versions.some(item => item.id === change.version_id)) return { name, kind: 'restore', version: change.version_id };
  }
  const openVersion = (version?: string) => {
    setTarget({ name, file: 'SKILL.md', version });
    setTab('Instrucciones');
  };
  return <>
    <nav className="my-3 flex flex-wrap gap-1 border-b border-[var(--border)] pb-2" aria-label="Contenido de la habilidad">
      {tabs.map(value => <Button key={value} variant={tab === value ? 'secondary' : 'ghost'} size="sm" aria-pressed={tab === value} onClick={() => setTab(value)}>{value}</Button>)}
    </nav>
    {draft && <p className="mb-2 text-muted-foreground">Borrador pendiente de revisión</p>}
    {version && <p className="mb-2 text-sm text-muted-foreground">Versión guardada {hasLive && <Button variant="link" size="sm" onClick={() => openVersion()}>Ver actual</Button>}</p>}
    {hasLive && (draft || version) && tab === 'Instrucciones' && <Button size="sm" variant="outline" aria-pressed={compare} onClick={() => setCompare(value => !value)}>
      {compare ? 'Leer instrucciones completas' : 'Comparar con la versión actual'}
    </Button>}
    {tab === 'Historial' ? <div className="space-y-2" aria-label="Historial de la habilidad">
      {feedError && <p role="alert">{feedError}</p>}
      {!changes.length && !versions.length && !feedError && <p>No hay cambios registrados.</p>}
      {changes.map((row, index) => <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] pb-2" key={row.id ?? index}>
        <History size={14} /><div className="min-w-0 flex-1"><p>{row.summary || row.action}</p><p className="text-xs text-muted-foreground">{new Date(row.created_at_ms).toLocaleString()}</p></div>
        {onMutation && undo(row) && <Button size="sm" variant="ghost" onClick={() => {
          const mutation = undo(row);
          if (mutation) onMutation(mutation);
        }}>Deshacer cambio</Button>}
        {row.version_id && versions.some(item => item.id === row.version_id) && <Button size="sm" variant="outline" onClick={() => openVersion(row.version_id)}>Ver versión</Button>}
      </div>)}
      {versions.filter(row => !retained.has(row.id)).map(row => <Button key={row.id} size="sm" variant="outline" onClick={() => openVersion(row.id)}>Ver versión {row.created_at_ms ? new Date(row.created_at_ms).toLocaleDateString() : row.id}</Button>)}
    </div> : <>
      {tab === 'Archivos' && <div className="mb-3 flex flex-wrap gap-1">
        {files.map(path => <Button key={path} variant={path === file ? 'secondary' : 'outline'} size="sm" onClick={() => setTarget({ ...target, file: path })}>{path}</Button>)}
        {current?.data && !files.length && <p>No hay archivos de apoyo.</p>}
      </div>}
      {current?.error ? <p role="alert">{current.error}</p> : !current?.data ? <p role="status">Cargando contenido…</p>
        : tab === 'Instrucciones' ? showComparison
          ? <WorkshopComparison key={JSON.stringify([agentId, name, version, draft])} agentId={agentId} name={name} candidate={current.data.content} draft={Boolean(draft)} />
          : <div className="break-words"><MarkdownRenderer highlight={false} content={instructions(current.data.content)} /></div>
        : file !== 'SKILL.md' && <pre className="overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-3 text-xs">{current.data.content}</pre>}
    </>}
  </>;
}

/** Port of the 11.7 viewer's parallel live read and bounded line comparison. */
function WorkshopComparison({ agentId, name, candidate, draft }: { agentId: string; name: string; candidate: string; draft: boolean }) {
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
    const before = (draft ? live : candidate).split(/\r?\n/);
    const after = (draft ? candidate : live).split(/\r?\n/);
    if (before.length + after.length > 2500) return null;
    const rows: Array<{ kind: 'ctx' | 'del' | 'add'; text: string }> = [];
    visitTextDiff(before, after, (kind, text) => rows.push({ kind, text }));
    return rows;
  }, [live, candidate, draft]);
  if (error || lines === null || lines?.every(row => row.kind === 'ctx')) return <>
    <p role={error ? 'alert' : 'status'}>{error || (lines === null ? 'La comparación supera el tamaño disponible.' : 'Las instrucciones coinciden.')}</p>
    <MarkdownRenderer highlight={false} content={instructions(candidate)} />
  </>;
  if (!lines) return <p role="status">Cargando comparación…</p>;
  return <section className="mt-3 space-y-2" aria-label="Comparación de instrucciones">
    <p className="text-xs text-muted-foreground">− {draft ? 'Versión actual' : 'Versión guardada'} · + {draft ? 'Propuesta' : 'Versión actual'}</p>
    <div className="max-h-[60vh] overflow-auto rounded border border-[var(--border)] font-mono text-xs">
      {lines.map((row, index) => <div key={index} className={`whitespace-pre-wrap break-all px-2 py-0.5 ${row.kind === 'del' ? 'bg-red-500/15' : row.kind === 'add' ? 'bg-green-500/15' : ''}`}
        data-diff-kind={row.kind}>{row.kind === 'del' ? '− ' : row.kind === 'add' ? '+ ' : '  '}{row.text}</div>)}
    </div>
  </section>;
}
