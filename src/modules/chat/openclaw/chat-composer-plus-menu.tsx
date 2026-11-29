/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-composer-plus-menu.tsx and chat-composer-plus-menu-body.tsx.
 */
import { ArrowLeft, BookOpen, Camera, ChevronRight, Globe, Image, Paperclip, Plug, Plus, Puzzle, RotateCcw, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useI18n } from '@/i18n';
import { SessionMcpField } from '@/modules/gateway/tabs/SessionMcpField';
import { SessionSkillsField } from '@/modules/gateway/tabs/SessionSkillsField';
import { SessionWebSearchField } from '@/modules/gateway/tabs/SessionWebSearchField';
import { useSessionMutations } from '@/modules/gateway/tabs/use-session-mutations';
import { nativeManagementHref } from '@/services/native-shell-contract';
import { useAuthStore } from '@/stores/auth.store';
import { ChatCameraCapture, usesNativeAttachmentSourceMenu, type ChatCameraHandle } from './chat-camera-capture';
import type { ChatSendScope } from './chat-send-contract';

export type ChatPlusSection = 'skills' | 'connectors' | 'web';
type View = 'root' | Exclude<ChatPlusSection, 'web'>;
const views = {
  skills: { label: 'Apps', icon: BookOpen },
  connectors: { label: 'Complementos', icon: Plug },
} as const;
type Props = {
  available: boolean; uploading: boolean;
  onFiles: (files: File[]) => void;
  imagesOnly?: boolean;
} & ({ scope: ChatSendScope; initiallyOpen?: boolean; initialSection?: ChatPlusSection; draftCapability?: never }
  | { scope?: never; initiallyOpen?: never; initialSection?: never; draftCapability: (section: ChatPlusSection) => void });

export function ChatComposerPlusMenu(props: Props) {
  return <ScopedPlusMenu key={JSON.stringify(props.scope)} {...props} />;
}

function ScopedPlusMenu({ scope, available, uploading, onFiles, initiallyOpen = false, imagesOnly = false,
  initialSection, draftCapability }: Props) {
  const { t } = useI18n();
  const role = useAuthStore(state => state.user?.role);
  const writeDisabled = role !== 'admin' && role !== 'owner';
  const [open, setOpen] = useState(initiallyOpen);
  const [view, setView] = useState<View>(initialSection === 'web' ? 'root' : initialSection ?? 'root');
  const [version, setVersion] = useState(0);
  const attachment = useRef<HTMLInputElement>(null);
  const media = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const photo = useRef<HTMLInputElement>(null);
  const cameraCapture = useRef<ChatCameraHandle>(null);
  const add = useRef<HTMLButtonElement>(null);
  const webSearch = useRef<HTMLButtonElement>(null);
  const openingCamera = useRef(false);
  const back = useRef<HTMLButtonElement>(null);
  const rootButtons = useRef<Partial<Record<Exclude<View, 'root'>, HTMLButtonElement>>>({});
  const restoreFocus = useRef<Exclude<View, 'root'> | undefined>(undefined);
  useLayoutEffect(() => {
    if (view !== 'root') back.current?.focus();
    else if (restoreFocus.current) {
      rootButtons.current[restoreFocus.current]?.focus();
      restoreFocus.current = undefined;
    }
  }, [view]);
  const target = scope && { key: scope.sessionKey, agentId: scope.sessionKey.split(':')[1], sessionId: scope.sessionId };
  const actions = useSessionMutations(scope?.principal ?? '', () => setVersion(value => value + 1));
  const result = actions.receipts[0];
  const chooseFiles = (field: HTMLInputElement | null) => {
    if (!available || uploading || !field) return;
    field.click();
    setOpen(false);
  };
  const fileInput = (ref: typeof attachment, attributes: { accept?: string; capture?: 'environment'; multiple?: boolean }) =>
    <input type="file" hidden ref={ref} {...attributes} onChange={event => {
      const files = Array.from(event.currentTarget.files ?? []);
      event.currentTarget.value = '';
      if (available && files.length) onFiles(files);
    }} />;
  const rows = ['skills', 'connectors'] as const;
  const nativeSourceMenu = usesNativeAttachmentSourceMenu();
  const goBack = () => {
    if (view === 'root') return;
    restoreFocus.current = view;
    setView('root');
  };
  const openCapability = (section: ChatPlusSection) => {
    if (draftCapability) {
      setOpen(false);
      draftCapability(section);
    } else if (section !== 'web') setView(section);
  };
  return <>
    {fileInput(attachment, { multiple: true, accept: imagesOnly ? 'image/png,image/jpeg,image/webp,image/gif' : undefined })}
    {fileInput(media, { multiple: true, accept: imagesOnly ? 'image/png,image/jpeg,image/webp,image/gif' : 'image/*,video/*,audio/*' })}
    {fileInput(camera, { capture: 'environment', accept: imagesOnly ? 'image/*' : 'image/*,video/*' })}
    {fileInput(photo, { accept: 'image/*' })}
    {available && !uploading && !nativeSourceMenu && <ChatCameraCapture ref={cameraCapture}
      onCapture={file => onFiles([file])} onUpload={() => chooseFiles(photo.current)} onNativeCapture={() => chooseFiles(camera.current)}
      onClose={() => add.current?.focus()} />}
    <Popover open={open && available} onOpenChange={value => {
      setOpen(value);
      if (value) setView('root');
    }}>
      <PopoverTrigger asChild><button ref={add} type="button" className="btn btn--ghost btn--icon" disabled={!available} aria-label="Añadir">
        {open ? <X size={17} aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}
      </button></PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={8} collisionPadding={12} aria-label="Añadir al chat" className="chat-composer-plus"
        style={{ width: 'min(330px, calc(100vw - 24px))', padding: 6, borderRadius: 14, background: 'var(--surface)',
          boxShadow: '0 3px 12px color-mix(in srgb, var(--text) 10%, transparent)' }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || !(event.target instanceof HTMLElement)) return;
          const row = event.target.closest<HTMLElement>('button.chat-composer-plus__row, a.chat-composer-plus__row[href]');
          if (!row) return;
          if (event.key === 'ArrowLeft' && view !== 'root') {
            event.preventDefault();
            goBack();
            return;
          }
          if (row.closest('.chat-composer-plus__sources') && ['ArrowRight', 'ArrowLeft'].includes(event.key)) {
            const sources = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.chat-composer-plus__sources button:enabled')];
            const index = sources.findIndex(button => button === row);
            event.preventDefault();
            sources[(index + sources.length + (event.key === 'ArrowRight' ? 1 : -1)) % sources.length]?.focus();
            return;
          }
          if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
          const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(
            ':is(button:enabled, a[href]).chat-composer-plus__row:not([aria-disabled="true"])',
          )];
          const index = rows.indexOf(row);
          if (index < 0) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
            : (index + rows.length + (event.key === 'ArrowUp' ? -1 : 1)) % rows.length;
          rows[next]?.focus();
        }} onCloseAutoFocus={event => {
          if (!openingCamera.current) return;
          openingCamera.current = false;
          event.preventDefault();
        }} onEscapeKeyDown={event => {
          if (view === 'root') return;
          event.preventDefault();
          goBack();
        }}>
        {view === 'root' ? <>
          <div className="chat-composer-plus__sources" role="group" aria-label="Adjuntar al mensaje">
          {!nativeSourceMenu && <>
            <button type="button" className="chat-composer-plus__row" disabled={uploading} onClick={() => {
              if (!cameraCapture.current?.show()) { chooseFiles(camera.current); return; }
              openingCamera.current = true;
              setOpen(false);
            }}><Camera size={15} aria-hidden="true" /><span>Cámara</span></button>
            <button type="button" className="chat-composer-plus__row" disabled={uploading} aria-label={imagesOnly ? 'Fotos' : 'Imágenes, vídeo y audio'}
              onClick={() => chooseFiles(media.current)}>
              <Image size={18} aria-hidden="true" /><span>{imagesOnly ? 'Fotos' : 'Multimedia'}</span></button>
          </>}
          {(!imagesOnly || nativeSourceMenu) && <button type="button" className="chat-composer-plus__row" disabled={uploading}
            aria-label={imagesOnly ? 'Adjuntar imágenes' : 'Adjuntar archivos'} onClick={() => chooseFiles(attachment.current)}>
            <Paperclip size={18} aria-hidden="true" /><span>{imagesOnly ? 'Imágenes' : 'Archivo'}</span></button>}
          </div>
          {!imagesOnly && <>
          <hr />
          {rows.map(key => {
            const { label, icon: Icon } = views[key];
            return <button key={key} type="button" ref={button => { rootButtons.current[key] = button ?? undefined; }}
              className="chat-composer-plus__row" disabled={Boolean(draftCapability && uploading)} onClick={() => openCapability(key)}
              onKeyDown={event => { if (event.key === 'ArrowRight') { event.preventDefault(); openCapability(key); } }}>
              <Icon size={15} aria-hidden="true" /><span>{label}</span><ChevronRight size={14} aria-hidden="true" /></button>;
          })}
          {target ? <SessionWebSearchField target={target} revision={version} disabled={actions.busy} writeDisabled={writeDisabled}
            onChange={(policy, blocked) => void actions.setWebSearchPolicy(policy, blocked, 'Búsqueda web')}
            renderMenuItem={({ policy, loading, retry }) => {
              const enabled = Boolean(policy?.webSearchAvailable && policy.webSearchOverride !== false);
              const checking = loading || actions.busy;
              const canChange = Boolean(policy && !checking && !writeDisabled &&
                (policy.webSearchAvailable || policy.webSearchOverride !== null));
              const unapplied = !checking && policy?.webSearchOverride === false && policy.webSearchAvailable;
              const resetRevision = policy?.overrideRevision;
              const count = policy?.overrideCount ?? 0;
              const canReset = Boolean(policy && !policy.target.archived && !writeDisabled && !checking);
              return <><button ref={webSearch} type="button" className="chat-composer-plus__row" role={policy ? 'switch' : undefined}
                aria-label={policy ? 'Búsqueda web' : undefined} aria-busy={checking || undefined}
                aria-checked={policy ? enabled : undefined} aria-disabled={(policy ? !canChange : checking) || undefined}
                title={writeDisabled ? 'Gateway requiere permisos de administración para cambiar esta política.' : undefined}
                onClick={() => {
                  if (!policy && !checking) retry();
                  else if (policy && canChange) void actions.setWebSearchPolicy(policy, enabled, 'Búsqueda web');
                }}>
                <Globe size={15} aria-hidden="true" /><span>Búsqueda web
                  {checking ? <small>{t('gateway.sessions.loading')}</small> : !policy && <small>Volver a consultar</small>}
                </span>{policy && <i className="chat-composer-plus__switch" data-enabled={enabled} aria-hidden="true" />}
              </button>
              {unapplied && <p role="alert" className="text-xs text-muted-foreground">{t('gateway.sessionEdit.webSearchUnapplied')}</p>}
              {policy && Number.isSafeInteger(count) && count > 0 && resetRevision && /^[a-f0-9]{64}$/u.test(resetRevision) && <>
                <hr />
                <button type="button" className="chat-composer-plus__row" aria-disabled={!canReset || undefined}
                  aria-label="Restablecer cambios de herramientas de esta sesión"
                  onClick={event => {
                    if (!canReset) return;
                    const trigger = event.currentTarget;
                    void actions.resetToolPolicy(policy.target, resetRevision, 'Cambios de herramientas').then(() => {
                      if (document.activeElement === trigger) webSearch.current?.focus({ preventScroll: true });
                    });
                  }}>
                  <RotateCcw size={15} aria-hidden="true" />
                  <span>{count === 1 ? '1 cambio de esta sesión' : `${count} cambios de esta sesión`}</span>
                  <small>Restablecer</small>
                </button>
              </>}</>;
            }} /> : <button type="button" className="chat-composer-plus__row" disabled={uploading} onClick={() => openCapability('web')}>
              <Globe size={15} aria-hidden="true" /><span>Búsqueda web</span><ChevronRight size={14} aria-hidden="true" />
            </button>}
          </>}
        </> : target && scope && <>
          <button type="button" ref={back} className="chat-composer-plus__row" onClick={goBack}>
            <ArrowLeft size={15} aria-hidden="true" /> Volver a Añadir</button>
          <section key={view}>
            {view === 'skills' && <SessionSkillsField target={target} revision={version} disabled={actions.busy} writeDisabled={writeDisabled} onChange={(session, skill, blocked) => {
              void actions.setSkillPolicy(session, skill, blocked, views.skills.label);
            }} />}
            <Link className="chat-composer-plus__row"
              to={nativeManagementHref({ kind: 'micelhub', tab: view === 'skills' ? 'apps' : 'plugins' })}
              state={{ fromChat: scope.conversationId }} onClick={() => setOpen(false)}>
              <Puzzle size={15} aria-hidden="true" /><span>Gestionar en Micelhub</span>
            </Link>
            {view === 'connectors' && <>
              <Link className="chat-composer-plus__row" to={nativeManagementHref({ kind: 'mcp-settings' })}
                state={{ fromChat: scope.conversationId }} onClick={() => setOpen(false)}>
                <Plug size={15} aria-hidden="true" /><span>Conexiones MCP</span>
              </Link>
              <SessionMcpField target={target} revision={version} disabled={actions.busy} writeDisabled={writeDisabled} onChange={(session, change) => {
                void actions.setMcpPolicy(session, change, views.connectors.label);
              }} />
            </>}
            {writeDisabled &&
              <p className="text-xs text-muted-foreground">Gateway requiere permisos de administración para cambiar esta política.</p>}
          </section>
        </>}
        {!imagesOnly && result && <p role="status">{result.status === 'confirmed' ? 'Gateway confirmó la política.'
          : result.status === 'rejected' ? 'La sesión rechazó el cambio.' : result.status === 'conflict'
            ? 'La política cambió. Vuelve a consultarla.' : 'El cambio no está confirmado. Consulta la política actual.'}</p>}
      </PopoverContent>
    </Popover>
  </>;
}
