/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · new-session/model-control-view.tsx · chooser before session creation.
 */
import { Check, ChevronDown, Cpu, Search } from 'lucide-react';
import { useRef, useState, type KeyboardEvent } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { PROVIDER_LABELS } from '@/modules/gateway/tabs/models/constants';
import { nativeManagementHref } from '@/services/native-shell-contract';
import { useAuthStore } from '@/stores/auth.store';
import type { ChatModelAccount, ChatModelChoice } from '@/services/openclaw-react-chat.service';
import { chatConversationModelChoices, conversationModelUnavailableLabel } from '@/services/openclaw-react-chat.service';
import { ModelProviderIcon } from './chat-composer-session-controls';
import { ChatModelAccounts } from './chat-model-accounts';
import { draftModelRef, type useChatDraftModelCatalog } from './use-chat-draft-model-catalog';

export function ChatDraftModelPicker({ catalog, failed, retry, agent, account, model, disabled, onChoose, onAccount }: ReturnType<typeof useChatDraftModelCatalog> & {
  agent: string; account?: ChatModelAccount; model?: string; disabled: boolean;
  onChoose: (value: string | undefined) => void; onAccount: (value?: ChatModelAccount) => void;
}) {
  const canManageProviders = useAuthStore(state => state.user?.role === 'admin' || state.user?.role === 'owner');
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [expandedProviders, setExpandedProviders] = useState<Record<string, boolean>>({});
  const field = useRef<HTMLInputElement>(null);
  const initial = catalog?.initialModel;
  const initialLabel = catalog?.initialModelName ?? initial;
  const current = model ?? initial;
  const label = model ? catalog?.catalog?.find(row => draftModelRef(row) === model)?.name ?? model : initialLabel;
  const provider = current?.split('/')[0];
  const query = search.trim().toLowerCase();
  const modelGroups = new Map<string, ChatModelChoice[]>();
  for (const row of catalog ? chatConversationModelChoices(catalog) : []) {
    if (!`${row.name} ${draftModelRef(row)}`.toLowerCase().includes(query)) continue;
    const rows = modelGroups.get(row.provider);
    if (rows) rows.push(row); else modelGroups.set(row.provider, [row]);
  }
  const select = (value: string | undefined) => { onChoose(value); setOpen(false); };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:is([data-picker-choice],[data-picker-provider]):enabled')];
    if (!rows.length) return;
    if (event.target === field.current && event.key === 'Enter' && query) {
      event.preventDefault(); rows.find(row => row.dataset.pickerChoice)?.click(); return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const index = rows.findIndex(row => row === event.target);
    if (event.target === field.current && (event.key === 'Home' || event.key === 'End')) return;
    event.preventDefault();
    if (index === 0 && event.key === 'ArrowUp') { field.current?.focus(); return; }
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
      : index < 0 ? (event.key === 'ArrowDown' ? 0 : rows.length - 1)
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
    rows[next]?.focus();
  };

  return <Popover open={open && !disabled} onOpenChange={value => {
    setOpen(value);
    if (value) { setSearch(''); setExpandedProviders({}); }
  }}>
    <PopoverTrigger asChild><button type="button" className="chat-new-session__model btn btn--ghost" aria-label="Modelo"
      title={current ?? 'Modelo'} disabled={disabled}>
      {provider ? <ModelProviderIcon provider={provider} size={14} /> : <Cpu size={14} aria-hidden="true" />}
      <span className="chat-composer-picker-label">{label ?? 'Modelo'}</span><ChevronDown size={12} aria-hidden="true" />
    </button></PopoverTrigger>
    <PopoverContent aria-label="Modelo" className="chat-session-picker" data-kind="model" side="top" align="end"
      collisionPadding={12} sideOffset={6} onKeyDown={onKeyDown} onOpenAutoFocus={event => {
        event.preventDefault(); field.current?.focus();
      }} style={{ width: 'min(360px, calc(100vw - 24px))', padding: 8, borderRadius: 14, background: 'var(--surface)' }}>
      <label className="chat-session-picker__search"><Search size={14} aria-hidden="true" />
        <input ref={field} type="search" aria-label="Buscar modelos" placeholder="Buscar modelos" value={search}
          onChange={event => { setSearch(event.currentTarget.value); setExpandedProviders({}); }} /></label>
      {!catalog && !failed && <p role="status">Consultando los modelos…</p>}
      {failed && <p role="alert">Disponibilidad de modelos sin comprobar.
        <button className="btn" type="button" onClick={() => { retry(); field.current?.focus(); }}>Volver a consultar</button>
      </p>}
      {(catalog || account) && <div className="chat-session-picker__models">
        {!query && catalog && <button type="button" data-picker-choice="default" className="chat-session-picker__option" aria-pressed={!model}
          onClick={() => select(undefined)}><span>{initial === catalog.agentDefaultModel ? 'Predeterminado del agente' : 'Usar el modelo inicial'}</span>
          {initialLabel && <small>{initialLabel}</small>}
          {!model && <Check size={14} aria-hidden="true" />}</button>}
        {!failed && model && catalog && !catalog.models.some(row => draftModelRef(row) === model) &&
          <p className="chat-session-picker__current-model" role="status">Modelo actual · ya no seleccionable <small>{label}</small></p>}
        {[...modelGroups].map(([providerId, rows]) => {
          const providerLabel = PROVIDER_LABELS[providerId] ?? providerId;
          const expanded = expandedProviders[providerId] ?? Boolean(query);
          return <section key={providerId} aria-label={providerLabel}>
            <div className="chat-session-picker__provider">
              <button type="button" data-picker-provider={providerId} aria-expanded={expanded}
                onClick={() => setExpandedProviders(previous => ({ ...previous, [providerId]: !expanded }))}>
                <ModelProviderIcon provider={providerId} size={14} /><span>{providerLabel}</span>
                {rows.length}<ChevronDown size={11} aria-hidden="true" />
              </button>
            </div>
            {expanded && rows.map(row => {
              const id = draftModelRef(row);
              const selectable = row.available === true && row.manualSelectionAllowed === true;
              return <button type="button" key={id} data-picker-choice={id} className="chat-session-picker__option chat-session-picker__model"
                aria-pressed={id === model} disabled={failed || !selectable} onClick={() => select(id)}>
                <span className="chat-session-picker__model-title" title={row.name}>
                  <ModelProviderIcon provider={row.provider} size={14} />{row.name}
                </span>
                {!selectable && <small>{conversationModelUnavailableLabel(row.unavailableReason)}</small>}
                {id === model && <Check size={14} aria-hidden="true" />}
              </button>;
            })}
          </section>;
        })}
        {!failed && catalog && !modelGroups.size && <p>{query ? 'No hay modelos que coincidan.' : 'No hay modelos seleccionables.'}</p>}
        {provider && <ChatModelAccounts key={JSON.stringify([agent, provider])} draft={{ agent, provider }}
          selection={account ? { kind: 'personal', label: account.label, authProfileId: account.authProfileId }
            : { kind: 'automatic', label: 'Selección automática' }}
          search="" disabled={disabled} onSelect={onAccount} onAutomatic={() => onAccount()}
          onInvalidated={retry} manage={canManageProviders ? {
            url: nativeManagementHref({ kind: 'models', section: 'advanced', provider }),
          } : undefined} />}
      </div>}
    </PopoverContent>
  </Popover>;
}
