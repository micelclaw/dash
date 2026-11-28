/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-message-timestamp-view.tsx and normalization-core/format.ts.
 */
import { useSyncExternalStore } from 'react';
import { useI18n } from '@/i18n';

const minute = 60_000;
const day = 24 * 60 * minute;
const clockPeriod = 15_000;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  timer ??= setInterval(() => { for (const notify of listeners) notify(); }, clockPeriod);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { clearInterval(timer); timer = undefined; }
  };
}

const clockSnapshot = () => Math.floor(Date.now() / clockPeriod) * clockPeriod;
const relativeTime = {
  es: new Intl.RelativeTimeFormat('es', { numeric: 'auto', style: 'narrow' }),
  en: new Intl.RelativeTimeFormat('en', { numeric: 'auto', style: 'narrow' }),
};

export function ChatMessageTimestamp({ timestamp }: { timestamp: number }) {
  const { locale } = useI18n();
  const now = useSyncExternalStore(subscribe, clockSnapshot);
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return null;
  const age = now - timestamp;
  const title = date.toLocaleString(locale, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  let label: string;
  if (age < -2 * minute || age >= 7 * day) {
    label = date.toLocaleDateString(locale, { month: 'short', day: 'numeric',
      ...(date.getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }) });
  } else {
    const seconds = Math.round(Math.max(0, age) / 1_000);
    const minutes = Math.round(seconds / 60);
    const hours = Math.round(minutes / 60);
    const format = relativeTime[locale];
    label = seconds < 60 ? locale === 'es' ? 'Ahora mismo' : 'Just now'
      : minutes < 60 ? format.format(-minutes, 'minute')
      : hours < 48 ? format.format(-hours, 'hour') : format.format(-Math.round(hours / 24), 'day');
    label = label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
  }
  return <time className="chat-group-timestamp" dateTime={date.toISOString()} aria-live="off" title={title}>{label}</time>;
}
