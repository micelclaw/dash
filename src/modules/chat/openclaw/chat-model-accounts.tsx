/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · components/chat-model-account-control.ts and .tsx.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Users } from 'lucide-react';
import { Link } from 'react-router';
import { ApiError } from '@/services/api';
import { readChatModelAccounts, readDraftModelAccounts, type ChatModelAccount, type ChatModelAccountSelection } from '@/services/openclaw-react-chat.service';

type AccountContext = {
  target: { key: string; sessionId: string; agentId?: string; modelRevision?: string }; draft?: never;
} | {
  target?: never; draft: { agent: string; provider: string };
};

export function ChatModelAccounts({ target, draft, selection, search, disabled, manage, onSelect, onAutomatic, onInvalidated }: AccountContext & {
  selection: ChatModelAccountSelection;
  search: string;
  disabled: boolean;
  manage?: { url: string; conversationId?: string };
  onSelect: (account: ChatModelAccount) => void;
  onAutomatic?: () => void;
  onInvalidated: (reason: 'denied' | 'conflict') => void;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [accounts, setAccounts] = useState<ChatModelAccount[]>();
  const [next, setNext] = useState<string>();
  const running = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => running.current?.abort(), []);
  const load = async (cursor?: string) => {
    if (running.current || (!draft && !target?.modelRevision)) return;
    const request = new AbortController();
    running.current = request;
    setLoading(true);
    setFailed(false);
    try {
      const page = draft ? await readDraftModelAccounts(draft.agent, draft.provider, cursor, request.signal)
        : await readChatModelAccounts({ ...target, modelRevision: target.modelRevision!, cursor }, request.signal);
      if (request.signal.aborted) return;
      setAccounts(previous => {
        const known = new Map((cursor ? previous ?? [] : []).map(account => [account.authProfileId, account]));
        for (const account of page.accounts) if (!known.has(account.authProfileId)) known.set(account.authProfileId, { ...account, cursor });
        return [...known.values()];
      });
      setNext(page.nextCursor === cursor ? undefined : page.nextCursor);
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof ApiError && (error.status === 409 || error.status === 404 || error.status === 403)) {
        setAccounts(undefined);
        setNext(undefined);
        onInvalidated(error.status === 409 ? 'conflict' : 'denied');
      }
      setFailed(true);
    } finally {
      if (running.current === request) {
        running.current = undefined;
        setLoading(false);
      }
    }
  };
  const current = selection.kind === 'personal' ? selection.authProfileId : undefined;
  const label = selection.kind === 'automatic' ? 'Selección automática' : selection.label;
  const options = (accounts ?? []).filter(account => account.authProfileId !== current && account.label.toLowerCase().includes(search));
  return <section className="chat-session-picker__accounts" aria-label="Cuenta del modelo">
    <div className="chat-session-picker__provider">
      <button type="button" aria-expanded={open} aria-controls={listId} disabled={disabled || (!draft && !target?.modelRevision)}
        onClick={() => {
          if (!open && !accounts) void load();
          if (open && running.current) {
            running.current.abort();
            running.current = undefined;
            setLoading(false);
          }
          setOpen(!open);
        }}>
        <Users size={14} aria-hidden="true" /> <strong>Cuenta del modelo</strong>
        <span className="chat-session-picker__account-label" title={label}>{label}</span>
        <ChevronDown size={11} aria-hidden="true" />
      </button>
    </div>
    <div id={listId} hidden={!open}>
      <div className="chat-session-picker__option chat-session-picker__account-current"><Users size={14} aria-hidden="true" />
        <span>{label}</span><Check size={14} aria-hidden="true" /><span className="sr-only">Cuenta actual</span></div>
      {onAutomatic && current && <button type="button" className="chat-session-picker__option" disabled={disabled}
        onClick={onAutomatic}>Selección automática</button>}
      {options.map(account => <button key={account.authProfileId} type="button" className="chat-session-picker__option"
        data-picker-choice="model-account" disabled={disabled} onClick={() => onSelect(account)}>
        <Users size={14} aria-hidden="true" /><span>{account.label}</span>
      </button>)}
      {loading && <p role="status">Consultando tus cuentas…</p>}
      {failed && <p role="status">No se pudieron consultar tus cuentas.</p>}
      {!loading && accounts && !options.length && !next && <p role="status">{search ? 'No hay cuentas que coincidan.' : 'No hay otras cuentas disponibles para este proveedor.'}</p>}
      {!loading && (next || failed) && <button type="button" className="chat-session-picker__option"
        data-picker-choice="account-more" disabled={disabled} onClick={() => void load(next)}>{failed ? 'Volver a consultar' : 'Cargar más cuentas'}</button>}
      {manage && <Link className="chat-session-picker__option" to={manage.url} state={{ fromChat: manage.conversationId }}>Configurar proveedor</Link>}
    </div>
  </section>;
}
