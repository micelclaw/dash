/** Copyright (c) 2026 Micelclaw (Víctor García Valdunciel). */
import type { LucideIcon } from 'lucide-react';
import {
  AudioLines, BookHeart, BookOpen, Bookmark, Bot, Boxes, Brain, CalendarDays,
  Camera, ClipboardList, Code2, ContactRound, Container,
  Database, FileCode2, FilePenLine, FileSpreadsheet, FileText, FolderOpen, Globe2,
  HeartPulse, Image, KanbanSquare, Lightbulb, Link2, Mail, Music2, Network,
  Newspaper, PlugZap, Puzzle, Radio, Router, Rss, Search, ServerCog,
  Share2, ShieldCheck, StickyNote, TerminalSquare, Video, WalletCards, Waypoints,
  Workflow,
} from 'lucide-react';
import type { ToolPresentationPayload } from '@/types/chat';

const DOMAIN_ICONS: Record<string, LucideIcon> = {
  audio: AudioLines,
  bind: Link2,
  bookmarks: Bookmark,
  books: BookOpen,
  browser: Globe2,
  calendar: CalendarDays,
  capabilities: ShieldCheck,
  channels: Radio,
  contacts: ContactRound,
  databases: Database,
  diagrams: Workflow,
  diary: BookHeart,
  digest: Newspaper,
  dns: Network,
  docker: Container,
  emails: Mail,
  external_mcp: PlugZap,
  feeds: Rss,
  files: FolderOpen,
  finance: WalletCards,
  graph: Share2,
  hal: ServerCog,
  heartbeat: HeartPulse,
  insights: Lightbulb,
  inventory: Boxes,
  mcp: PlugZap,
  media: Image,
  music: Music2,
  network: Router,
  notes: StickyNote,
  office: FileSpreadsheet,
  openclaw: Bot,
  photos: Camera,
  projects: KanbanSquare,
  proxy: Waypoints,
  runtime: TerminalSquare,
  search: Search,
  services: ServerCog,
  similar: Search,
  skills: Puzzle,
  video: Video,
  vpn: ShieldCheck,
  workboard: ClipboardList,
};

function nativeIcon(toolName: string): LucideIcon | undefined {
  const name = toolName.toLowerCase();
  if (['bash', 'exec', 'process'].includes(name)) return TerminalSquare;
  if (name === 'read') return FileText;
  if (['write', 'edit', 'apply_patch'].includes(name)) return FilePenLine;
  if (name.includes('memory')) return Brain;
  if (name.includes('search')) return Search;
  if (name.includes('browser') || name.includes('web')) return Globe2;
  if (name.includes('session') || name.includes('agent')) return Share2;
  if (name === 'cron') return CalendarDays;
  if (name === 'image') return Image;
  if (name === 'canvas') return FileCode2;
  if (name === 'gateway' || name === 'nodes') return ServerCog;
  if (name === 'message') return Mail;
  if (name === 'tts') return AudioLines;
  return undefined;
}

export function ToolDomainIcon({ payload, size = 14 }: {
  payload: ToolPresentationPayload;
  size?: number;
}) {
  const identity = payload.dispatched_tool ?? payload;
  const knownDomain = identity.canonical_name && (identity.origin === 'micelclaw_app' || identity.origin === 'micelclaw_system')
    && Object.hasOwn(DOMAIN_ICONS, identity.domain) ? DOMAIN_ICONS[identity.domain] : undefined;
  const knownNative = payload.origin === 'openclaw_native' && payload.canonical_name ? nativeIcon(payload.canonical_name) : undefined;
  const known = knownDomain ?? knownNative;
  const Icon = known ?? Code2;
  return <Icon size={size} strokeWidth={1.8} aria-hidden data-tool-icon={known ? 'catalog' : 'generic'}
    style={{ color: 'var(--text-muted)', flexShrink: 0 }} />;
}
