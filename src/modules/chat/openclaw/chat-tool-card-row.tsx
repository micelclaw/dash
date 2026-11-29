/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-tool-card-row.solid.tsx and chat-tool-expanded.solid.tsx.
 */
import { AlertTriangle, Check, ChevronRight, Circle, Loader2, PanelRight, X } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { AppIcon } from '@/components/shared/AppIcon';
import { ToolDomainIcon } from '@/components/chat/tool-renderers/ToolDomainIcon';
import { getToolPresentation } from '@/components/chat/tool-renderers/tool-presentation';
import { presentedToolState, shouldRenderPresentedTool } from '@/config/tool-rendering';
import { useToolVisibility } from '@/hooks/use-tool-visibility';
import type { ToolCallRecord } from '@/types/chat';
import { ChatToolInput, toolOutputText, type ChatToolOutput } from './chat-tool-output-view';

export type OpenToolOutput = (output: ChatToolOutput, trigger: HTMLElement) => void;

export function ChatToolCardRow({ tool, openOutput, children }: {
  tool: ToolCallRecord; openOutput?: OpenToolOutput; children?: ReactNode;
}) {
  const id = useId();
  const presentation = getToolPresentation(tool);
  const { technical } = presentation;
  const state = presentedToolState(tool);
  const [expanded, setExpanded] = useState(false);
  const { toggleTool } = useToolVisibility();
  const canonical = presentation.dispatched_tool?.canonical_name ?? presentation.canonical_name;
  const title = presentation.dispatched_tool?.label ?? presentation.dispatched_tool?.canonical_name ??
    (presentation.origin === 'micelclaw_app' ? presentation.action_label : undefined) ?? canonical ?? presentation.title;
  const display = presentation.dispatched_tool?.display ?? presentation.display;
  const output: ChatToolOutput = { title, technical, state,
    nativeResult: tool.native_output_message_id ? { message_id: tool.native_output_message_id, call_id: tool.id, tool: tool.tool } : undefined };
  const text = expanded ? toolOutputText(output) : undefined;
  const preview = text && text.length > 1000 ? text.slice(0, 1000).replace(/[\uD800-\uDBFF]$/u, '') + '…' : text;
  const clickableOutput = openOutput && (text !== undefined || technical.truncated || technical.output_present || output.nativeResult || state === 'error');
  const moduleLink = presentation.module_link?.startsWith('/') && !presentation.module_link.startsWith('//')
    ? presentation.module_link : undefined;
  const label = state === 'error' ? 'Operación con error' : state === 'approval' ? 'Pendiente de aprobación'
    : state === 'running' ? 'En curso' : state === 'pending' ? 'Pendiente' : 'Operación completada';
  const Status = state === 'error' ? X : state === 'approval' ? AlertTriangle : state === 'running' ? Loader2
    : state === 'pending' ? Circle : Check;
  const hideable = !shouldRenderPresentedTool(tool, { preset: 'custom', disabledOverrides: [(canonical ?? tool.tool).toLowerCase()] });
  return <article className="chat-tool-entry" data-tool-card={canonical ?? tool.tool}>
    <button type="button" className="chat-inline-disclosure chat-tool-msg-summary chat-tool-row"
      aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(value => !value)}>
      <span className="chat-tool-row__status" data-state={state} role="img" aria-label={label} title={label}>
        <Status size={14} aria-hidden className={state === 'running' ? 'animate-spin' : undefined} />
      </span>
      <span className="chat-tool-msg-summary__icon" aria-hidden>
        {display ? <span data-tool-icon="catalog"><AppIcon {...display} size={14} /></span> : <ToolDomainIcon payload={presentation} />}
      </span>
      <span className="chat-tool-disclosure__content">
        <span className="chat-tool-msg-summary__label">{title || canonical || tool.tool}</span>
        {presentation.context_label && <span className="chat-tool-msg-summary__names">{presentation.context_label}</span>}
      </span>
      {tool.duration_ms != null && <span className="chat-tool-row__duration">{tool.duration_ms} ms</span>}
      <ChevronRight className="chat-tool-row__chevron" size={14} aria-hidden />
    </button>
    <div id={id} hidden={!expanded} className="chat-tool-entry__expanded">
      {expanded && <>
        <header className="chat-tool-card__header">
          <p>{presentation.summary}</p>
          {clickableOutput && <button type="button" className="btn btn--ghost btn--icon chat-tool-card__action-btn"
            aria-label="Ver salida" title="Ver salida" onClick={event => openOutput(output, event.currentTarget)}>
            <PanelRight size={15} aria-hidden />
          </button>}
        </header>
        <ChatToolInput technical={technical} />
        {preview ? <pre>{preview}</pre> : <p>No hay una salida disponible para esta operación.</p>}
        {moduleLink && <Link className="chat-tool-entry__link" to={moduleLink}>Abrir módulo</Link>}
        {hideable && <button type="button" className="chat-tool-entry__link" onClick={() => toggleTool(canonical ?? tool.tool, false)}>
          Ocultar esta herramienta</button>}
        {children && <div className="chat-tool-entry__nested" role="group" aria-label="Operaciones de esta herramienta">{children}</div>}
      </>}
    </div>
  </article>;
}
