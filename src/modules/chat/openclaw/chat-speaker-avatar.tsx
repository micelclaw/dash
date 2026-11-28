import { useState } from 'react';
import { Bot, UserRound } from 'lucide-react';
import { AgentAvatar } from '@/components/shared/AgentAvatar';
import type { Agent } from '@/types/chat';

export type ChatHumanIdentity = { id: string; label: string; avatar?: string | null };
export type ChatSpeaker = { kind: 'agent'; agent: Agent } | { kind: 'human'; person: ChatHumanIdentity };

export function chatHumanIdentity(row: { user_id: string; display_name: string; avatar_url?: string | null }): ChatHumanIdentity {
  return { id: row.user_id, label: row.display_name, avatar: row.avatar_url };
}

function imageSource(value?: string | null) {
  if (!value) return undefined;
  if (/^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/iu.test(value)) return value;
  try {
    const source = new URL(value, window.location.origin);
    if (value.startsWith('/') && source.origin === window.location.origin && !value.startsWith('//')) return source.href;
  } catch { /* only the user's supported avatar formats are presented */ }
  return undefined;
}

function AvatarImage({ source, size, fallback }: { source: string; size: number; fallback: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return fallback;
  return <img src={source} width={size} height={size} alt="" decoding="async" referrerPolicy="no-referrer"
    onError={() => setFailed(true)} style={{ borderRadius: '50%', objectFit: 'cover' }} />;
}

export function ChatSpeakerAvatar({ speaker, role, size = 28 }: { speaker?: ChatSpeaker; role: 'user' | 'assistant'; size?: number }) {
  if (speaker?.kind === 'agent') {
    const { agent } = speaker;
    return <AgentAvatar avatar={agent.avatar ?? null} name={agent.name} color={agent.color} size={size} title={agent.display_name} />;
  }
  if (speaker?.kind === 'human') {
    const { label, avatar } = speaker.person;
    // An authenticated avatar can itself be a person-shaped emoji.
    if (avatar && avatar.length < 32 && /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f)+$/u.test(avatar)) {
      return <span title={label} style={{ fontSize: size * .63, lineHeight: 1 }}>{avatar}</span>;
    }
    const image = imageSource(avatar);
    const fallback = Array.from(label.trim())[0]?.toLocaleUpperCase('es') ?? '👤';
    return <span title={label}>{image ? <AvatarImage key={image} source={image} size={size} fallback={fallback} /> : fallback}</span>;
  }
  const Icon = role === 'user' ? UserRound : Bot;
  return <Icon size={Math.min(18, size)} aria-hidden="true" />;
}
