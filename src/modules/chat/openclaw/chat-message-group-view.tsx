/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · components/chat-message-group-view.tsx, chat-message-text-view.tsx
 * and styles/chat/grouped.css.
 */

import { Gauge, Paperclip } from 'lucide-react';
import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Components } from 'react-markdown';
import { Link } from 'react-router';
import MarkdownRenderer from '@/components/markdown/MarkdownRenderer';
import { EntityChip } from '@/components/chat/tool-renderers/EntityRefChips';
import { parseClawHref } from '@/lib/entity-mention';
import { resolveEntityReference } from '@/config/entity-refs';
import { useEntityTypesStore } from '@/stores/entity-types.store';
import { isChatActivityGroup, type ThreadGroup, type ThreadMessage } from './chat-thread-grouping';
import { ChatSpeakerAvatar } from './chat-speaker-avatar';
import { MessageActions, type MessageActionTarget } from './chat-message-actions';
import type { OpenToolOutput } from './chat-tool-card-row';
import { ChatActivityGroup } from './chat-message-activity-view';
import { markdownEntityReferences, renderedMarkdownEntityKeys } from './chat-entity-reference-keys';
import type { ChatAttachment, ToolCallRecord } from '@/types/chat';
import { DEFAULT_VISIBILITY, type ToolVisibility } from '@/config/tool-rendering';
import { ApiError } from '@/services/api';
import { readNativeChatMessage } from '@/services/openclaw-react-chat.service';
import { splitAssistantReply } from '@/lib/openclaw-chat/assistant-reply-text';
import { stripInternalRuntimeContext } from './chat-display-text';
import { ChatInlineApp } from './chat-inline-app';
import { MessageAttachments } from './chat-message-attachments';
import { WorkspaceMarkdownContext, WorkspaceMarkdownLink, type OpenWorkspaceFileLink } from './chat-workspace-markdown-link';
import { ChatReaderMessageLink } from './chat-link-reader-link';
import { chatWorkspaceMarkdownPlugins, workspaceMarkdownHref, workspaceMarkdownTarget } from './chat-workspace-file-link-markdown';
import { ChatMessageTimestamp } from './chat-message-timestamp';
import './chat-message-group.css';

function MessageLink({ href, children }: { href?: string; children?: React.ReactNode }) {
  if (href?.startsWith('/') && !href.startsWith('//') && !href.includes('\\')) {
    return <Link to={href}>{children}</Link>;
  }
  if (href?.startsWith('https://')) return <ChatReaderMessageLink href={href}>{children}</ChatReaderMessageLink>;
  if (href?.startsWith('http://') || href?.startsWith('mailto:')) {
    return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
  }
  return <span>{children}</span>;
}

// Pass the reference through the Markdown URL sanitiser as an inert fragment.
// Only EntityChip and the Dash resolver can turn it into an internal route.
const referenceFragment = '#claw-entity:';

const messageMarkdownComponents: Components = {
  a: function MessageMarkdownAnchor({ href, children, node, title }) {
    const { open } = useContext(WorkspaceMarkdownContext);
    const file = workspaceMarkdownTarget(href);
    if (file) return <WorkspaceMarkdownLink target={file} open={open} title={title}>{children}</WorkspaceMarkdownLink>;
    const reference = href?.startsWith(referenceFragment) ? parseClawHref(href.slice(referenceFragment.length)) : null;
    const destination = reference && resolveEntityReference(reference.domain, reference.id);
    const label = node?.children.map(child => child.type === 'text' ? child.value : '').join('').trim();
    return reference && destination ? <EntityChip refItem={{ type: reference.domain, id: reference.id, title: label || destination.label }} />
      : <MessageLink href={href}>{children}</MessageLink>;
  },
  img: ({ alt }) => alt ? <span>[{alt}]</span> : null,
};

function MessageMarkdown({ text, openFileLink }: { text: string; openFileLink?: OpenWorkspaceFileLink }) {
  return <WorkspaceMarkdownContext.Provider value={{ open: openFileLink }}>
    <MarkdownRenderer content={text} resolveLink={href => parseClawHref(href) ? referenceFragment + href : workspaceMarkdownHref(href)}
      components={messageMarkdownComponents} rehypePlugins={openFileLink ? chatWorkspaceMarkdownPlugins : undefined} />
  </WorkspaceMarkdownContext.Provider>;
}

type RecoveryScope = Parameters<typeof readNativeChatMessage>[0];
type RecoveryAuthority = { key: string; ready: boolean };

function FullAssistantMessage({ scope, ready, messageId, preview, onExpanded, openFileLink, plainText }: {
  scope: RecoveryScope; ready: boolean; messageId: string; preview: string; onExpanded: (text?: string) => void;
  openFileLink?: OpenWorkspaceFileLink; plainText?: boolean;
}) {
  const request = useRef<AbortController | undefined>(undefined);
  const [expanded, setExpanded] = useState<{ text: string; truncated: boolean }>();
  const [phase, setPhase] = useState<'reading' | 'failed' | 'unavailable'>();
  useLayoutEffect(() => () => request.current?.abort(), []);
  async function toggle() {
    if (expanded) { setExpanded(undefined); onExpanded(undefined); return; }
    if (!ready || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPhase('reading');
    try {
      const result = await readNativeChatMessage(scope, messageId, controller.signal);
      if (controller.signal.aborted) return;
      const raw = stripInternalRuntimeContext(result.text);
      const text = plainText ? raw : splitAssistantReply(raw).text;
      setExpanded({ ...result, text });
      onExpanded(text);
      setPhase(undefined);
    } catch (error) {
      if (controller.signal.aborted) return;
      const denied = error instanceof ApiError &&
        (error.code === 'NATIVE_MESSAGE_CHANGED' || [401, 403, 404, 409, 410].includes(error.status ?? 0));
      setPhase(denied ? 'unavailable' : 'failed');
    } finally {
      if (request.current === controller) request.current = undefined;
    }
  }
  const text = expanded?.text ?? preview;
  return <>
    {!text.trim() ? <p>{expanded ? 'La respuesta no tiene texto visible.' : 'El mensaje completo supera el límite de la vista previa.'}</p>
      : plainText ? <pre>{text}</pre> : <MessageMarkdown text={text} openFileLink={openFileLink} />}
    {expanded?.truncated && <p role="status">Gateway limitó el tamaño de este mensaje.</p>}
    {phase === 'unavailable' ? <p role="status">El mensaje completo ya no está disponible para esta sesión.</p>
      : <button type="button" className="btn btn--ghost" aria-expanded={Boolean(expanded)}
        aria-disabled={phase === 'reading' || !expanded && !ready} onClick={() => void toggle()}>
        {phase === 'reading' ? 'Cargando mensaje…' : phase === 'failed' ? 'Volver a intentar' : expanded ? 'Mostrar resumen' : 'Leer mensaje completo'}
      </button>}
  </>;
}

export function FramedMessageGroup({ group, streaming = false, duration, onReply, readAloudContext, recoveryScope, recoveryAuthority, toolsBySource, attachmentsBySource,
  visibility = DEFAULT_VISIBILITY, showTools, attachmentScope, openAttachment, openFileLink, openToolOutput, companion, onExpandedText }: {
  group: ThreadGroup;
  streaming?: boolean;
  duration?: string;
  onReply?: (message: MessageActionTarget) => void;
  readAloudContext?: string;
  recoveryScope?: RecoveryScope;
  recoveryAuthority?: RecoveryAuthority;
  onExpandedText?: (key: string, text: string | undefined) => void;
  toolsBySource?: ReadonlyMap<string, ToolCallRecord[]>;
  attachmentsBySource?: ReadonlyMap<string, ChatAttachment[]>;
  visibility?: ToolVisibility;
  showTools?: boolean;
  attachmentScope?: React.ComponentProps<typeof MessageAttachments>['scope'];
  openAttachment?: React.ComponentProps<typeof MessageAttachments>['open'];
  openFileLink?: OpenWorkspaceFileLink;
  openToolOutput?: OpenToolOutput;
  companion?: boolean;
}) {
  const user = group.role === 'user';
  useEntityTypesStore(state => state.revision);
  const label = group.senderLabel || (user ? companion ? 'Mensaje' : 'Usuario' : 'Agente');
  const finalMessage = group.messages.at(-1);
  const activity = !streaming && isChatActivityGroup(group);
  const toolsFor = (messages: readonly ThreadMessage[]) => [...new Map(messages.flatMap(row => row.activitySourceId
    ? (toolsBySource?.get(row.activitySourceId) ?? []).map(tool => [JSON.stringify([tool.run_id, tool.id]), tool] as const) : [])).values()];
  const activityTools = activity ? toolsFor(group.messages) : undefined;
  const mergedRows = useMemo(() => group.workChunks &&
    new Set(Array.from(group.workChunks.values()).flatMap(chunk => chunk.slice(1).map(row => row.key))), [group.workChunks]);
  const [recovered, setRecovered] = useState<{ authorityKey: string; messageKey: string; text: string }>();
  const currentRecovery = recovered && finalMessage?.truncated &&
    recovered.authorityKey === recoveryAuthority?.key && recovered.messageKey === finalMessage.key
    ? recovered : undefined;
  if (recovered && !currentRecovery) setRecovered(undefined);
  const fullText = currentRecovery?.text;
  const hasToolRefs = !user && group.messages.some(message => message.activitySourceId &&
    toolsBySource?.get(message.activitySourceId)?.some(tool => tool.entity_refs?.length));
  const inlineReferences = useMemo(() => {
    if (!hasToolRefs) return undefined;
    return markdownEntityReferences(group.messages.filter(message =>
      !message.command && !mergedRows?.has(message.key) && !group.workChunks?.has(message.key))
      .map(message => message === finalMessage ? fullText ?? message.text : message.text));
  }, [finalMessage, fullText, group.messages, group.workChunks, hasToolRefs, mergedRows]);
  const inlineEntityKeys = inlineReferences && renderedMarkdownEntityKeys(inlineReferences);
  const speechContext = readAloudContext && currentRecovery ? currentRecovery.authorityKey : readAloudContext;
  const actions = finalMessage && !streaming ? <MessageActions key={finalMessage.key} target={{ messageId: finalMessage.key,
    sourceMessageId: finalMessage.sourceMessageId, senderLabel: label, text: fullText ?? finalMessage.text }}
    onReply={onReply} readAloudContext={user || finalMessage.command ? undefined : speechContext} /> : undefined;
  return <section className={`chat-group chat-group--with-footer ${group.role}${activity ? ' chat-group--activity' : ''}`} aria-label={label}
    data-chat-row-key={group.key} data-chat-run-frame={group.workChunks ? 'completed' : undefined} data-chat-streaming={streaming ? 'true' : undefined}>
    <div className="chat-group-avatar" aria-hidden="true"><ChatSpeakerAvatar speaker={group.speaker} role={group.role} /></div>
    <div className="chat-group-messages">
      {activityTools ? <div className="chat-bubble" data-chat-message-key={group.messages[0]?.key}>
        <ChatActivityGroup tools={activityTools} visibility={visibility} showTools={showTools} openOutput={openToolOutput} inlineEntityKeys={inlineEntityKeys} />
      </div> : group.messages.map(item => {
        if (mergedRows?.has(item.key)) return null;
        const work = group.workChunks?.get(item.key);
        if (work) return <div key={item.key} className="chat-bubble" data-chat-message-key={item.key}>
          <ChatActivityGroup tools={toolsFor(work)} visibility={visibility} showTools={showTools} openOutput={openToolOutput}
            inlineEntityKeys={inlineEntityKeys} completedWork />
        </div>;
        const readFull = !user && recoveryScope && recoveryAuthority && item.truncated && item.sourceMessageId
          ? <FullAssistantMessage scope={recoveryScope} ready={recoveryAuthority.ready}
              key={JSON.stringify([recoveryAuthority.key, item.sourceMessageId])} messageId={item.sourceMessageId}
              preview={item.text} openFileLink={openFileLink} plainText={item.command === 'status'} onExpanded={text => {
                onExpandedText?.(item.key, text);
                if (item === finalMessage) setRecovered(text === undefined ? undefined : {
                  authorityKey: recoveryAuthority.key, messageKey: item.key, text,
                });
              }} /> : undefined;
        return <div key={item.key} className="chat-bubble" data-chat-message-key={item.key}>
          {!user && item.thinking && <details className="chat-reasoning">
            <summary>Razonamiento</summary><div className="chat-text" dir="auto">{item.thinking}</div>
          </details>}
          {item.activitySourceId && toolsBySource?.has(item.activitySourceId) &&
            <ChatActivityGroup tools={toolsBySource.get(item.activitySourceId)!} visibility={visibility} showTools={showTools} openOutput={openToolOutput}
              inlineEntityKeys={inlineEntityKeys} />}
          {item.sourceMessageId && item.inlineApps?.map(reference => <ChatInlineApp key={reference.viewId} scope={recoveryScope}
            messageId={item.sourceMessageId!} reference={reference} />)}
          {user && item.sourceMessageId && attachmentsBySource?.get(item.sourceMessageId)?.map(attachment =>
            attachment && typeof attachment.filename === 'string' &&
            /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu.test(attachment.id) && <Link key={attachment.id}
              className="chat-bubble__attachment" to={`/drive?id=${encodeURIComponent(attachment.id)}`}>
              <Paperclip size={14} aria-hidden="true" /> {attachment.filename}
            </Link>)}
          {item.attachments && <MessageAttachments attachments={item.attachments} scope={attachmentScope} open={openAttachment} />}
          {item.command === 'status' ? <section className="chat-command-result" aria-label="Estado de la sesión">
            <header><Gauge size={15} aria-hidden="true" /> <strong>/status</strong></header>
            {readFull ?? <pre>{item.text}</pre>}
          </section> : (item.text || item.truncated) && <div className="chat-text">
            {user ? item.text : readFull ?? <MessageMarkdown text={item.text} openFileLink={openFileLink} />}
          </div>}
          {item.error && <p className="chat-message-error">{item.error}</p>}
        </div>;
      })}
    </div>
    {!activity && <div className="chat-group-footer" aria-hidden={streaming || undefined}>
      {duration && <span className="chat-turn-recap">Completado en {duration}</span>}
      {!streaming && <>
        {user && actions}
        <div className="chat-group-footer__meta">
          <span className="chat-sender-name" data-unattributed={user && companion || undefined}>{label}</span>
          {group.timestamp !== undefined && <ChatMessageTimestamp timestamp={group.timestamp} />}
        </div>
        {!user && actions}
      </>}
    </div>}
  </section>;
}
