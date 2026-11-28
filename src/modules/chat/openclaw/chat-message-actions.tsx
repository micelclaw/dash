/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-message-markdown-view.tsx and components/solid/copy-button.tsx.
 */

import { Check, Copy, MessageSquare } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ReadMessageButton } from '@/components/voice/ReadMessageButton';

export type MessageActionTarget = {
  messageId: string;
  sourceMessageId?: string;
  senderLabel: string;
  text: string;
};

type Props = {
  target: MessageActionTarget;
  onReply?: (message: MessageActionTarget) => void;
  readAloudContext?: string;
};

export function MessageActions({ target, onReply, readAloudContext }: Props) {
  const [copied, setCopied] = useState(false);
  const active = useRef(false);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      clearTimeout(timeout.current);
    };
  }, []);
  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(target.text);
      if (!active.current) return;
      clearTimeout(timeout.current);
      setCopied(true);
      timeout.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      if (active.current) toast.error('No se pudo copiar el mensaje.');
    }
  };
  if (!target.text) return null;
  const copyLabel = copied ? 'Mensaje copiado' : 'Copiar como Markdown';
  return <div className="chat-group-footer-actions" data-message-actions-for={target.messageId}>
    {onReply && target.sourceMessageId && <Tooltip><TooltipTrigger asChild>
      <button className="chat-reply-btn" type="button" aria-label="Responder al mensaje"
        onClick={() => onReply({ ...target, text: Array.from(target.text).slice(0, 500).join('') })}>
        <MessageSquare size={14} aria-hidden="true" />
      </button>
    </TooltipTrigger><TooltipContent>Responder al mensaje</TooltipContent></Tooltip>}
    <Tooltip><TooltipTrigger asChild>
      <button type="button" className="chat-copy-btn" aria-label={copyLabel} onClick={() => void copyText()}>
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      </button>
    </TooltipTrigger><TooltipContent>{copyLabel}</TooltipContent></Tooltip>
    {readAloudContext && <ReadMessageButton text={target.text} context={readAloudContext} iconOnly />}
  </div>;
}
