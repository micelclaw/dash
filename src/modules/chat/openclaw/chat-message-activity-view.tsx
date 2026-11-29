/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-message-activity-view.tsx and chat-work-group-summary.tsx.
 */
import { Activity, AlertCircle, ChevronRight } from 'lucide-react';
import { useId, useState } from 'react';
import { EntityRefChips } from '@/components/chat/tool-renderers/EntityRefChips';
import { ChatToolCardRow, type OpenToolOutput } from './chat-tool-card-row';
import { presentedToolNeedsAttention, presentedToolState, shouldRenderPresentedTool, type ToolVisibility } from '@/config/tool-rendering';
import type { ToolCallRecord } from '@/types/chat';
import { groupChatToolCalls, type ChatToolGroup } from './chat-nested-tool-groups';
import { chatEntityReferenceKey } from './chat-entity-reference-keys';

function ToolGroupRows({ groups, openOutput }: { groups: readonly ChatToolGroup[]; openOutput?: OpenToolOutput }) {
  return groups.map(({ tool, children }, index) =>
    <ChatToolCardRow key={JSON.stringify([tool.run_id, tool.id, index])} tool={tool} openOutput={openOutput}>
      {children.length > 0 && <ToolGroupRows groups={children} openOutput={openOutput} />}
    </ChatToolCardRow>);
}

export function ChatActivityGroup({ tools, visibility, showTools, completedWork, openOutput, inlineEntityKeys }: {
  tools: readonly ToolCallRecord[]; visibility: ToolVisibility; showTools?: boolean; completedWork?: boolean; openOutput?: OpenToolOutput;
  inlineEntityKeys?: ReadonlySet<string>;
}) {
  const id = useId();
  // Entity provenance belongs to the result. Preference is only a presentation filter.
  const refs = new Map<string, NonNullable<ToolCallRecord['entity_refs']>[number]>();
  for (const tool of tools) {
    for (const reference of tool.entity_refs ?? []) {
      const key = chatEntityReferenceKey(reference.type, reference.id);
      if (!inlineEntityKeys?.has(key) && (!refs.has(key) || reference.title && !refs.get(key)?.title)) refs.set(key, reference);
    }
  }
  const visible = tools.filter(tool => shouldRenderPresentedTool(tool, visibility, showTools));
  const actionable = visible.filter(presentedToolNeedsAttention);
  const attention = actionable.length ? JSON.stringify(actionable.map(tool => [tool.id, presentedToolState(tool)])) : undefined;
  const hasApproval = actionable.some(tool => presentedToolState(tool) === 'approval');
  const failures = visible.filter(tool => presentedToolState(tool) === 'error').length;
  const [manual, setManual] = useState<{ attention?: string; open: boolean }>();
  const open = manual?.attention === attention ? manual?.open ?? hasApproval : hasApproval;
  const summary = visible.length < tools.length ? `${visible.length} de ${tools.length} operaciones visibles`
    : completedWork ? `${visible.length} ${visible.length === 1 ? 'operación adicional' : 'operaciones adicionales'}`
    : `${visible.length} ${visible.length === 1 ? 'operación' : 'operaciones'}`;
  return <>
    {refs.size > 0 && <EntityRefChips refs={[...refs.values()]} />}
    {visible.length > 0 && <div className={completedWork ? 'chat-activity-group chat-work-group' : 'chat-activity-group'} data-open={open || undefined}>
      <button type="button" className="chat-inline-disclosure chat-activity-group__summary" aria-expanded={open} aria-controls={id}
        onClick={() => setManual({ attention, open: !open })}>
        {failures && !completedWork ? <AlertCircle size={15} aria-hidden="true" /> : <Activity size={15} aria-hidden="true" />}
        <span>{summary}{failures > 0 && (!completedWork || open) && ` · ${failures === 1 ? '1 error' : `${failures} errores`}`}</span>
        <ChevronRight className="chat-tool-row__chevron" size={15} aria-hidden="true" />
      </button>
      <div className="chat-activity-group__body" id={id} hidden={!open}>
        {open && <ToolGroupRows groups={groupChatToolCalls(visible)} openOutput={openOutput} />}
      </div>
      {completedWork && <div className="chat-work-group__separator" aria-hidden="true" />}
    </div>}
  </>;
}
