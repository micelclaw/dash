/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · session-menu-view.tsx and chat-header-session-menu-content.tsx.
 */
import { Check, Columns2, Command, Copy, ExternalLink, GitBranch, ListChecks, ListFilter, MonitorUp, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent,
  DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { nativeChatHref } from '@/services/native-shell-contract';
import { nativeGatewaySessionHref } from '@/modules/gateway/tabs/native-gateway-navigation';
import { ToolVisibilityOptions } from '@/components/chat/ToolVisibilityMenu';
import { useToolVisibility } from '@/hooks/use-tool-visibility';
import { COMMAND_PALETTE_OPEN_EVENT } from '@/hooks/use-command-palette';
import { useAuthStore } from '@/stores/auth.store';
import { failedSessionMutation, forkSession, readSessionMarkdown } from '@/modules/gateway/tabs/personal-session-api';
import { readNativeChatConfiguration } from '@/services/openclaw-react-chat.service';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { NativeChatApprovals } from '@/components/openclaw/NativeChatApprovals';
import { ChatSessionRenameDialog } from './chat-session-rename-dialog';
import { useChatSessionSnooze } from './chat-session-snooze';
import { useChatSessionPin } from './chat-session-pin';
import { useChatSessionOrganization, type ChatSessionPlacement } from './chat-session-organization';
import { useChatSessionAppearanceMenu, type ChatSessionAppearance } from './chat-session-appearance';
import { useChatSessionAdvanced } from './chat-session-advanced';
import type { ChatSendScope } from './chat-send-contract';
import { resetCompanion, useCompanionReset } from './chat-companion-drafts';

const copy = (value: string) => {
  void navigator.clipboard.writeText(value).then(() => toast.success('Copiado'), () => toast.error('No se pudo copiar.'));
};
const transcriptOptions = [
  ['reasoning', 'Razonamiento'],
  ['tools', 'Actividad de herramientas'],
  ['commentary', 'Comentarios del agente'],
] as const;

type PendingFork = { operationId: string; lifecycleRevision: string };
const unknownFork = 'La bifurcación quedó sin confirmar. Puedes reintentar esta misma operación.';

function readPendingFork(key: string): PendingFork | undefined {
  try {
    const saved: Partial<PendingFork> | null = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (typeof saved?.operationId === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/u.test(saved.operationId) &&
        typeof saved.lifecycleRevision === 'string' && saved.lifecycleRevision) {
      return { operationId: saved.operationId, lifecycleRevision: saved.lifecycleRevision };
    }
  } catch { /* The open conversation can keep the attempt in memory. */ }
}

export function ChatHeaderSessionMenu({ scope, readOnly, archived, trigger, archiveItem, unreadItem, onSplit, placement, renameRequest,
  onRenameHandled, onPinObserved, pinnedInRail, onPlacement, onCollections, onAppearance, onInvolvement, canClearCompanion, openDetails, openSharing, compact }: { scope: ChatSendScope; readOnly?: boolean; archived?: boolean;
  trigger: RefObject<HTMLButtonElement | null>;
  archiveItem?: ReactNode;
  unreadItem?: ReactNode;
  onSplit?: (orientation: 'below' | 'right') => void;
  placement?: { dock: 'left' | 'right' | 'bottom'; change: (dock: 'left' | 'right' | 'bottom') => void };
  renameRequest?: number;
  onRenameHandled?: (token: number) => void;
  onPinObserved?: () => void;
  pinnedInRail?: boolean;
  onPlacement?: (value: ChatSessionPlacement) => void;
  onCollections?: () => void;
  onAppearance?: (appearance: ChatSessionAppearance) => void;
  onInvolvement?: () => void;
  canClearCompanion?: boolean;
  openDetails?: (trigger: HTMLButtonElement) => void;
  openSharing?: (trigger: HTMLButtonElement) => void;
  compact?: boolean;
}) {
  const chat = nativeChatHref(scope.conversationId);
  const preview = nativeGatewaySessionHref({ session_key: scope.sessionKey, session_id: scope.sessionId }, true);
  const { transcript, setTranscriptView } = useToolVisibility();
  const companion = useCompanionReset(scope);
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [approvalHistoryOpen, setApprovalHistoryOpen] = useState(false);
  const [forkOpen, setForkOpen] = useState(false);
  const [forkBusy, setForkBusy] = useState(false);
  const [forkMessage, setForkMessage] = useState<string>();
  const forkStorageKey = `micelclaw.chat.fork:${JSON.stringify([scope.principal, scope.sessionKey, scope.sessionId])}`;
  const pendingForkRef = useRef<{ key: string; value?: PendingFork }>(undefined);
  const [retryFork, setRetryFork] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const reading = useRef<{ controller: AbortController; kind: 'transcript' | 'fork' }>(undefined);
  const mobileDestination = useRef<'details' | 'sharing' | 'palette' | undefined>(undefined);
  const snooze = useChatSessionSnooze(scope, trigger);
  const pin = useChatSessionPin(scope, onPinObserved, pinnedInRail);
  const organization = useChatSessionOrganization({ scope, canMove: !readOnly && !archived, trigger, onPlacement, onCollections });
  const appearance = useChatSessionAppearanceMenu({ scope, onObserved: onAppearance });
  const advanced = useChatSessionAdvanced({ scope, editable: !readOnly && !archived, onPlacement, onInvolvement });
  const navigate = useNavigate();
  const principal = () => { const {user, sessionGeneration}=useAuthStore.getState(); return `${user?.id}:${sessionGeneration}`; };
  const target = { key: scope.sessionKey, sessionId: scope.sessionId, agentId: scope.sessionKey.split(':')[1] };
  function pendingFork() {
    return readPendingFork(forkStorageKey)
      ?? (pendingForkRef.current?.key === forkStorageKey ? pendingForkRef.current.value : undefined);
  }
  function rememberFork(value?: PendingFork) {
    setRetryFork(Boolean(value));
    try {
      if (value) sessionStorage.setItem(forkStorageKey, JSON.stringify(value));
      else sessionStorage.removeItem(forkStorageKey);
      pendingForkRef.current = undefined;
    } catch {
      pendingForkRef.current = { key: forkStorageKey, value };
    }
  }
  useEffect(() => () => reading.current?.controller.abort(), []);
  useEffect(() => {
    if (renameRequest === undefined) return;
    const frame = requestAnimationFrame(() => {
      onRenameHandled?.(renameRequest);
      if (!readOnly) setRenameOpen(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [onRenameHandled, readOnly, renameRequest]);
  const read = async (kind: 'transcript' | 'fork', action: (signal: AbortSignal) => Promise<void>) => {
    if (reading.current || principal() !== scope.principal) return;
    const request = { controller: new AbortController(), kind };
    reading.current = request;
    if (kind === 'fork') setForkBusy(true);
    try { await action(request.controller.signal); }
    finally {
      reading.current = undefined;
      if (kind === 'fork') setForkBusy(false);
    }
  };
  const closeFork = () => {
    if (reading.current?.kind === 'fork') reading.current.controller.abort();
    setForkOpen(false);
  };
  const copyTranscript = () => void read('transcript', async signal => {
    try {
      const { markdown } = await readSessionMarkdown(target, 'es', signal);
      if (signal.aborted || principal() !== scope.principal) return;
      if (markdown) {
        await navigator.clipboard.writeText(markdown);
        if (!signal.aborted) toast.success('Transcripción copiada');
      } else toast.info('La conversación todavía no tiene transcripción.');
    } catch { if (!signal.aborted) toast.error('No se pudo copiar toda la transcripción.'); }
  });
  const fork = () => void read('fork', async signal => {
    if (readOnly) return;
    setForkMessage('Comprobando la sesión…');
    try {
      const config = await readNativeChatConfiguration(scope.conversationId, { session_key: target.key, session_id: target.sessionId }, signal);
      if (signal.aborted || principal() !== scope.principal) return;
      if (!config.lifecycleRevision || config.sharingRole === 'viewer' || config.archived || config.runtimeSelectionLocked) {
        setForkMessage('La sesión actual no admite bifurcaciones.');
        return;
      }
      const previous = pendingFork();
      if (previous && previous.lifecycleRevision !== config.lifecycleRevision) {
        setForkMessage('La sesión cambió después del intento. Consulta Sesiones para comprobar si se creó la rama.');
        return;
      }
      const attempt = previous ?? { operationId: crypto.randomUUID(), lifecycleRevision: config.lifecycleRevision };
      rememberFork(attempt);
      const receipt = await forkSession({ ...target, lifecycleRevision: attempt.lifecycleRevision, archived: false }, attempt.operationId)
        .catch(failedSessionMutation);
      if (signal.aborted || principal() !== scope.principal) return;
      if (receipt.status !== 'confirmed' || !receipt.branch) {
        if (!previous && (receipt.status === 'conflict' || receipt.status === 'rejected')) rememberFork();
        setForkMessage(receipt.status === 'unknown' || receipt.status === 'confirmed' ? unknownFork
          : receipt.status === 'conflict' ? 'La sesión cambió. Comprueba su estado antes de volver a bifurcar.'
          : 'Gateway rechazó la bifurcación. Los historiales que superan su límite de tamaño no se pueden bifurcar.');
        return;
      }
      rememberFork();
      setForkOpen(false);
      await navigate(nativeGatewaySessionHref({ session_key: receipt.branch.key, session_id: receipt.branch.sessionId }, true),
        { state: { fromChat: scope.conversationId } });
    } catch { if (!signal.aborted) setForkMessage('No se pudo comprobar esta sesión.'); }
  });
  return <><DropdownMenu onOpenChange={open => {
    if (open && !readOnly) { pin.read(); advanced.read(); }
  }}>
    <DropdownMenuTrigger asChild><button ref={trigger} className="btn btn--ghost btn--icon chat-header-session-menu__trigger" type="button" aria-label="Menú de sesión">
      <MoreHorizontal size={16} aria-hidden="true" />
    </button></DropdownMenuTrigger>
    <DropdownMenuContent align={compact ? 'end' : 'start'} aria-label="Menú de sesión"
      className="chat-session-menu-panel max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto"
      data-compact={compact || undefined} style={compact ? { borderRadius: 16 } : undefined} onCloseAutoFocus={event => {
        const destination = mobileDestination.current;
        mobileDestination.current = undefined;
        const source = trigger.current;
        if (!destination || !source?.isConnected) { organization.onMenuCloseFocus(event); return; }
        event.preventDefault();
        if (destination === 'details') openDetails?.(source);
        else if (destination === 'sharing') openSharing?.(source);
        else window.dispatchEvent(new CustomEvent(COMMAND_PALETTE_OPEN_EVENT, { detail: source }));
      }}>
      {!compact && onSplit && <DropdownMenuItem onSelect={() => onSplit('right')}>
        <Columns2 size={15} aria-hidden="true" /> Abrir vista dividida
      </DropdownMenuItem>}
      {compact && <DropdownMenuItem onSelect={() => { mobileDestination.current = 'palette'; }}>
        <Command size={15} aria-hidden="true" /> Paleta de comandos
      </DropdownMenuItem>}
      {!readOnly && pin.item}
      {!readOnly && <DropdownMenuItem onSelect={() => setRenameOpen(true)}><Pencil size={15} aria-hidden="true" /> Renombrar</DropdownMenuItem>}
      {unreadItem}
      {compact && archiveItem}
      {openDetails && <DropdownMenuItem onSelect={() => { mobileDestination.current = 'details'; }}>
        <ListChecks size={15} aria-hidden="true" /> Detalles de la sesión
      </DropdownMenuItem>}
      {canClearCompanion && !readOnly && <DropdownMenuItem disabled={companion.disabled} onSelect={() => void resetCompanion(scope)}>
        <Trash2 size={15} aria-hidden="true" /> Vaciar chat lateral
      </DropdownMenuItem>}
      {!compact && <DropdownMenuItem onSelect={() => copy(new URL(chat, window.location.origin).href)}>
        <Copy size={15} aria-hidden="true" /> Copiar enlace
      </DropdownMenuItem>}
      {!readOnly && appearance}
      {!readOnly && snooze.menu}
      <DropdownMenuSub>
        <DropdownMenuSubTrigger><ExternalLink size={15} aria-hidden="true" /> Abrir en</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="chat-session-menu-panel" data-compact={compact || undefined} data-submenu>
          <DropdownMenuItem asChild><Link to={chat} target="_blank" rel="noopener noreferrer">Nueva pestaña</Link></DropdownMenuItem>
          <DropdownMenuItem onSelect={() => window.open(chat, '_blank', 'noopener,noreferrer,popup')}>Nueva ventana</DropdownMenuItem>
          <DropdownMenuItem asChild><Link to={preview} state={{ fromChat: scope.conversationId }}>Sesiones</Link></DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {openSharing && <DropdownMenuItem onSelect={() => { mobileDestination.current = 'sharing'; }}>Opciones para compartir</DropdownMenuItem>}
      {compact && <DropdownMenuSub>
        <DropdownMenuSubTrigger><Copy size={15} aria-hidden="true" /> Copiar</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="chat-session-menu-panel" data-compact data-submenu>
          <DropdownMenuItem onSelect={() => copy(new URL(chat, window.location.origin).href)}>Copiar enlace</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copy(scope.sessionId)}>Copiar ID de sesión</DropdownMenuItem>
          <DropdownMenuItem onSelect={copyTranscript}>Copiar transcripción</DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>}
      <DropdownMenuSub>
        <DropdownMenuSubTrigger><ListFilter size={15} aria-hidden="true" /> Ver</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="chat-session-menu-panel" data-compact={compact || undefined} data-submenu>
          {transcriptOptions.map(([option, label]) => <DropdownMenuItem key={option} role="menuitemcheckbox"
            aria-checked={transcript[option]} onSelect={event => { event.preventDefault(); setTranscriptView(option, !transcript[option]); }}>
            <Check size={14} aria-hidden="true" style={{ visibility: transcript[option] ? 'visible' : 'hidden' }} />{label}
          </DropdownMenuItem>)}
          <DropdownMenuItem onSelect={() => setVisibilityOpen(true)}>Visibilidad de herramientas</DropdownMenuItem>
          {onSplit && <DropdownMenuItem onSelect={() => onSplit('below')}><MonitorUp size={15} aria-hidden="true" /> Dividir abajo</DropdownMenuItem>}
          {placement && <DropdownMenuSub>
            <DropdownMenuSubTrigger>Acoplar panel</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {(['left','right','bottom'] as const).map(dock => <DropdownMenuItem key={dock} onSelect={() => placement.change(dock)}>
                {dock === 'left' ? 'Izquierda' : dock === 'right' ? 'Derecha' : 'Abajo'}{dock === placement.dock ? ' · Actual' : ''}
              </DropdownMenuItem>)}
            </DropdownMenuSubContent>
          </DropdownMenuSub>}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger><Copy size={15} aria-hidden="true" /> Avanzado</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="chat-session-menu-panel" data-compact={compact || undefined} data-submenu onFocusOutside={event => {
          if (event.target instanceof HTMLElement && event.target.getAttribute('role') === 'menu') event.preventDefault();
        }}>
          <DropdownMenuItem onSelect={() => copy(new URL(preview, window.location.origin).href)}>Copiar enlace de vista previa</DropdownMenuItem>
          {!compact && <>
            <DropdownMenuItem onSelect={() => copy(scope.sessionId)}>Copiar ID de sesión</DropdownMenuItem>
            <DropdownMenuItem onSelect={copyTranscript}>Copiar transcripción</DropdownMenuItem>
          </>}
          <DropdownMenuItem onSelect={() => setApprovalHistoryOpen(true)}>Historial de aprobaciones</DropdownMenuItem>
          {!readOnly && <DropdownMenuItem onSelect={() => {
            const pending = Boolean(pendingFork());
            setRetryFork(pending);
            setForkMessage(pending ? unknownFork : undefined);
            setForkOpen(true);
          }}>
            <GitBranch size={15} aria-hidden="true" /> Bifurcar conversación
          </DropdownMenuItem>}
          {advanced.menu}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {advanced.promote}
      {!archived && organization.menu}
      {!compact && archiveItem}
    </DropdownMenuContent>
  </DropdownMenu>
    {!archived && organization.dialog}
    {renameOpen && !readOnly && <ChatSessionRenameDialog scope={scope} close={() => setRenameOpen(false)} focusReturn={trigger} />}
    {!readOnly && snooze.dialog}
    <Dialog open={approvalHistoryOpen} onOpenChange={setApprovalHistoryOpen}>
      <DialogContent onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
        <DialogTitle>Historial de aprobaciones</DialogTitle>
        <DialogDescription className="sr-only">Aprobaciones resueltas de esta conversación</DialogDescription>
        {approvalHistoryOpen && <NativeChatApprovals conversationId={scope.conversationId} historyOnly />}
      </DialogContent>
    </Dialog>
    <Dialog open={visibilityOpen} onOpenChange={setVisibilityOpen}>
      <DialogContent onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
        <DialogTitle>Visibilidad de herramientas</DialogTitle>
        <DialogDescription>Elige qué actividad aparece en la conversación.</DialogDescription>
        <ToolVisibilityOptions />
      </DialogContent>
    </Dialog>
    <Dialog open={forkOpen} onOpenChange={open => { if (open) setForkOpen(true); else closeFork(); }}>
      <DialogContent onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
        <DialogTitle>Bifurcar conversación</DialogTitle>
        <DialogDescription>Abre otra rama del historial de esta sesión con el agente actual.</DialogDescription>
        {(forkBusy || forkMessage) && <p role="status">{forkBusy && retryFork ? 'Esperando respuesta de Gateway…' : forkMessage}</p>}
        <div className="flex flex-wrap gap-2">
          <button className="btn" type="button" disabled={forkBusy} onClick={fork}>
            {retryFork ? 'Reintentar esta bifurcación' : 'Bifurcar'}
          </button>
          <button className="btn btn--ghost" type="button" onClick={closeFork}>Cerrar</button>
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
