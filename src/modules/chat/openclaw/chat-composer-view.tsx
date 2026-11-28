/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · ui/src/pages/chat/components/chat-composer-{view,textarea,controls}.tsx
 */

import { useId, useImperativeHandle, useRef, useState, type ClipboardEventHandler, type DragEvent, type KeyboardEventHandler, type ReactNode, type Ref } from 'react';
import { ArrowUp, Loader2, Square } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';
import type { ChatSendMode } from './chat-send-contract';
import { useChatComposerEmoji } from './use-chat-composer-emoji';
import { ChatComposerEmojiPopup } from './chat-composer-emoji-popup';
import './chat-composer.css';

type ChatComposerProps = {
  scopeKey: string;
  draft: string;
  setDraft: (draft: string, editor: HTMLTextAreaElement) => void;
  send: (mode: ChatSendMode) => void;
  abort?: () => void;
  abortPending?: boolean;
  canCompose: boolean;
  canSend: boolean;
  hasAttachments: boolean;
  preparingAttachments?: boolean;
  sending?: boolean;
  followUpMode?: ChatSendMode;
  alternateMode?: 'queue' | 'steer';
  disabledReason?: string;
  readOnly?: boolean;
  disconnected?: boolean;
  mobile?: boolean;
  keepMobileToolbar?: boolean;
  keyboardVisible?: boolean;
  dictating?: boolean;
  sendShortcut?: 'enter' | 'mod-enter';
  placeholder?: string;
  companion?: boolean;
  editorRef?: Ref<HTMLTextAreaElement>;
  menu?: { id: string; activeOption?: string; announcement?: string; content: ReactNode };
  runStatusAnnouncement?: string;
  onEditorKeyDown?: KeyboardEventHandler<HTMLTextAreaElement>;
  onPaste?: ClipboardEventHandler<HTMLTextAreaElement>;
  onDropFiles?: (files: File[]) => void;
  onEditorSelect?: (editor: HTMLTextAreaElement) => void;
  footerContent?: ReactNode;
  notices?: ReactNode;
  questionDock?: ReactNode;
  progress?: ReactNode;
  queue?: ReactNode;
  goal?: ReactNode;
  mobileActivity?: ReactNode;
  mobileApprovals?: ReactNode;
  reply?: ReactNode;
  attachmentPreview?: ReactNode;
  replacement?: ReactNode;
  add?: ReactNode;
  permissions?: ReactNode;
  agent?: ReactNode;
  context?: ReactNode;
  model?: ReactNode;
  reasoning?: ReactNode;
  microphone?: ReactNode;
};

const sendLabels: Record<ChatSendMode, string> = {
  send: 'Enviar mensaje', queue: 'Añadir mensaje a la cola', steer: 'Redirigir la ejecución', interrupt: 'Enviar mensaje',
};

// e31bbf0 · chat-attachments.ts. Non-editable URL drops can navigate away from the draft.
const dropTextInputTypes = new Set(['email', 'number', 'password', 'search', 'tel', 'text', 'url']);
function isEditableDropTarget(event: DragEvent) {
  const field = event.target instanceof Element ? event.target.closest('textarea, input, [contenteditable]') : null;
  if (field instanceof HTMLInputElement) return dropTextInputTypes.has(field.type) && !field.disabled && !field.readOnly;
  if (field instanceof HTMLTextAreaElement) return !field.disabled && !field.readOnly;
  return field instanceof HTMLElement && field.isContentEditable;
}

export function ChatComposerView({ editorRef, ...props }: ChatComposerProps) {
  // A new committed scope must not inherit composition state from the previous editor.
  return <ComposerForScope key={props.scopeKey} editorRef={editorRef} {...props} />;
}

function ComposerForScope({ editorRef, ...props }: ChatComposerProps) {
  const announcementId = useId();
  const disabledReasonId = useId();
  const emojiId = useId();
  const { locale } = useI18n();
  const input = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const hasEditor = !props.replacement;
  useImperativeHandle(editorRef, () => (hasEditor ? input.current : null)!, [hasEditor]);
  const emoji = useChatComposerEmoji(input, composing, Boolean(props.canCompose && !props.readOnly && !props.dictating && !props.menu && hasEditor));
  const emojiMenu = emoji.menu;
  const listboxId = emojiMenu ? emojiId : props.menu?.id;
  const [mobileEditing, setMobileEditing] = useState(false);
  const [imeDraft, setImeDraft] = useState<string>();
  const [fileDragDepth, setFileDragDepth] = useState(0);
  const canDropFiles = Boolean(hasEditor && props.onDropFiles && props.canCompose && !props.readOnly &&
    !props.dictating && !props.preparingAttachments && !props.sending);
  const mode = props.followUpMode ?? 'send';
  const hasContent = Boolean(props.draft.trim() || props.hasAttachments || props.companion && props.dictating);
  const canSubmit = props.canCompose && props.canSend && hasContent && !props.sending && !props.disabledReason && !props.preparingAttachments && !props.readOnly;
  const stopAction = Boolean((props.abort || props.abortPending) && !canSubmit);
  const label = props.companion ? 'Preguntar' :
    stopAction ? props.abortPending ? 'Cancelación solicitada' : 'Detener respuesta'
      : canSubmit ? sendLabels[mode] : props.disabledReason ?? 'Escribe un mensaje';
  const singleLine = !props.companion && props.mobile && !props.keepMobileToolbar && !mobileEditing && !listboxId && !props.reply &&
    !props.hasAttachments && !props.dictating && !props.draft.includes('\n');

  return <div className="agent-chat__composer-shell" data-openclaw-chat-composer
    data-mobile-composer={props.mobile || undefined} data-composer-editing={mobileEditing} data-composer-keyboard={props.keyboardVisible || undefined}
    data-attachment-drop-active={canDropFiles && fileDragDepth > 0 || undefined}
    onDragEnter={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.stopPropagation();
      if (canDropFiles) setFileDragDepth(value => value + 1);
    }}
    onDragLeave={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.stopPropagation();
      setFileDragDepth(value => Math.max(0, value - 1));
    }}
    onDragOver={event => {
      const files = event.dataTransfer.types.includes('Files');
      if (!files && isEditableDropTarget(event)) return;
      event.preventDefault();
      if (files) event.stopPropagation();
      event.dataTransfer.dropEffect = files && canDropFiles ? 'copy' : 'none';
    }}
    onDrop={event => {
      const files = event.dataTransfer.types.includes('Files');
      if (!files && isEditableDropTarget(event)) return;
      event.preventDefault();
      if (!files) return;
      event.stopPropagation();
      setFileDragDepth(0);
      if (canDropFiles && event.dataTransfer.files.length) props.onDropFiles?.(Array.from(event.dataTransfer.files));
    }}>
    <div className="agent-chat__composer-float">
      <div className="chat-footer__context">
        {props.footerContent}
        <div className="agent-chat__composer-notices">{props.notices}</div>
        {props.questionDock}
        {props.progress}
        {!props.mobile && props.queue}
        {props.goal && <div className="agent-chat__goal-float">{props.goal}</div>}
      </div>
      {props.mobile && props.mobileActivity}
      {props.mobileApprovals}
    </div>
    {props.mobile && props.queue}
    {props.replacement ?? <div className={cn('agent-chat__input agent-chat__input--chat agent-chat__input--mobile-toolbar', {
      'agent-chat__input--offline': props.disconnected,
      'agent-chat__input--dictating': props.dictating,
      'agent-chat__input--disabled': !props.canCompose,
    })} aria-busy={props.sending || undefined} data-composer-layout={singleLine ? 'single-line' : undefined}
      onFocusCapture={event => {
        if (event.target instanceof HTMLTextAreaElement) setMobileEditing(true);
      }}
      onBlurCapture={event => {
        const next = event.relatedTarget;
        if (event.currentTarget.contains(next)) return;
        // Radix menus remain part of this composer even when their DOM is portaled.
        if (next instanceof HTMLElement && Array.from(event.currentTarget.querySelectorAll('[aria-controls][aria-expanded="true"]'))
          .some(trigger => document.getElementById(trigger.getAttribute('aria-controls') ?? '')?.contains(next))) return;
        setMobileEditing(false);
      }}>
      {props.disabledReason && <p id={disabledReasonId} className="sr-only">{props.disabledReason}</p>}
      {props.reply}
      {props.attachmentPreview}
      {props.menu?.content}
      {emojiMenu && <ChatComposerEmojiPopup input={emojiMenu.input} id={emojiId} value={emojiMenu.value} start={emojiMenu.target.start}
        options={emojiMenu.options} index={emojiMenu.index} dismiss={emoji.dismiss} select={emoji.select} move={emoji.move}
        label={locale === 'es' ? 'Sugerencias de emojis' : 'Emoji suggestions'} />}
      <div className="agent-chat__composer-input-row">
        <div className="agent-chat__composer-combobox">
          <textarea ref={input} rows={1} dir="auto" disabled={!props.canCompose} readOnly={props.readOnly || props.dictating}
            maxLength={props.companion ? 400 : undefined}
            aria-label={props.companion ? 'Pregunta lateral' : 'Mensaje'} aria-autocomplete="list" aria-controls={listboxId}
            aria-haspopup={listboxId ? 'listbox' : undefined} aria-activedescendant={emojiMenu ? `${emojiId}-${emojiMenu.index}` : props.menu?.activeOption}
            aria-describedby={`${announcementId}${props.disabledReason ? ` ${disabledReasonId}` : ''}`}
            enterKeyHint="enter" aria-keyshortcuts={props.mobile ? undefined : props.sendShortcut === 'mod-enter' ? 'Control+Enter Meta+Enter' : 'Enter'}
            placeholder={props.dictating ? '' : props.placeholder ?? 'Escribe un mensaje…'} value={imeDraft ?? props.draft}
            onChange={event => {
              const value = event.currentTarget.value;
              if (composing.current) setImeDraft(value);
              else { props.setDraft(value, event.currentTarget); emoji.update(event.currentTarget); }
            }} onCompositionStart={event => {
              composing.current = true;
              emoji.close();
              setImeDraft(event.currentTarget.value);
            }} onCompositionEnd={event => {
              composing.current = false;
              props.setDraft(event.currentTarget.value, event.currentTarget);
              setImeDraft(undefined);
              emoji.update(event.currentTarget);
            }} onKeyDown={event => {
              if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
              emoji.keyDown(event);
              if (!event.defaultPrevented) props.onEditorKeyDown?.(event);
              if (event.defaultPrevented || event.key !== 'Enter' || event.shiftKey || event.altKey || !canSubmit) return;
              const modifier = event.ctrlKey || event.metaKey;
              if (modifier && props.alternateMode) {
                event.preventDefault();
                props.send(props.alternateMode);
              } else if (!props.mobile && modifier === (props.sendShortcut === 'mod-enter')) {
                event.preventDefault();
                if (!event.repeat) props.send(mode);
              }
            }} onKeyUp={event => { if (!composing.current) emoji.keyUp(event); }} onBlur={emoji.close}
            onPaste={props.onPaste} onSelect={event => {
              if (!composing.current) {
                emoji.update(event.currentTarget);
                props.onEditorSelect?.(event.currentTarget);
              }
            }} onFocus={event => { emoji.update(event.currentTarget); props.onEditorSelect?.(event.currentTarget); }} />
          <span id={announcementId} className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {emojiMenu ? `:${emojiMenu.options[emojiMenu.index]?.name}:` : props.menu?.announcement}
          </span>
          <span className="agent-chat__run-status-announcement sr-only" role="status" aria-live="polite" aria-atomic="true">{props.runStatusAnnouncement}</span>
        </div>
      </div>
      <div className="agent-chat__composer-footer">
        <div className="agent-chat__composer-lead agent-chat__composer-meta" hidden={Boolean(props.companion && !props.add)}>
          {(!props.companion || props.add) && <div className="agent-chat__composer-add">{props.add}</div>}
          <div className="agent-chat__composer-lead-controls">{props.permissions}{props.agent}</div>
        </div>
        <div className="agent-chat__composer-trail">
          <div className="agent-chat__composer-meta agent-chat__composer-context">{props.context}</div>
          <div className="agent-chat__composer-controls">{props.model}{props.reasoning}</div>
          <div className="agent-chat__composer-actions">
            {props.microphone}
            <button type="button" className={cn('chat-send-btn', stopAction ? 'chat-send-btn--abort' : 'chat-send-btn--send')}
              disabled={stopAction ? props.abortPending : !canSubmit} aria-label={label} title={label}
              aria-busy={props.sending || props.preparingAttachments || stopAction && props.abortPending || undefined}
              onClick={() => stopAction ? props.abort?.() : canSubmit && props.send(mode)}>
              {stopAction ? <Square size={14} /> : props.sending ? <Loader2 size={16} className="animate-spin" /> : <ArrowUp size={18} />}
              <span className="agent-chat__control-label">{label}</span>
            </button>
          </div>
        </div>
      </div>
    </div>}
  </div>;
}
