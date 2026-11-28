/**
 * Adapted from OpenClaw 2026.11.7, e31bbf056de321127988ec5c1a36ff1b59297de0.
 * ui/src/pages/skills/skill-status.tsx: SkillStateStatus.
 * Ported from Solid to React; Core casing, i18n and Micelclaw tokens are the integration deltas.
 *
 * MIT License
 *
 * Copyright (c) 2026 OpenClaw Foundation
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { useI18n } from '@/i18n';
import { computeSkillMissing, computeSkillReasons, isSkillAvailable, type NativeSkillStatus } from './native-skill-status';

export interface NativeSkillVerdict {
  ok: boolean;
  decision: string;
  security_status?: string | null;
  reasons?: string[];
}

/** Same state calculation as the pinned SkillStateStatus; no scan result is inferred. */
export function resolveNativeSkillState(
  skill: NativeSkillStatus | { disabled: boolean },
  verdict: NativeSkillVerdict | null | undefined,
  translate: (key: string) => string,
) {
  const invalid = 'clawhub' in skill && skill.clawhub?.status === 'invalid' ? skill.clawhub.reason : null;
  const available = 'eligible' in skill ? isSkillAvailable(skill) : !skill.disabled;
  const flagged = verdict && (!verdict.ok || verdict.decision !== 'pass');
  const blocked = flagged && verdict.security_status === 'malicious';
  const tone = invalid || blocked ? 'danger' : flagged ? 'warn' : skill.disabled ? 'muted' : available ? 'ok' : 'warn';
  const label = flagged
    ? translate(blocked ? 'skillsPage.verdict.blocked' : 'skillsPage.verdict.review')
    : invalid ? translate('skillsPage.invalidLink')
      : translate(skill.disabled ? 'skillsPage.tabs.disabled'
        : available ? 'eligible' in skill ? 'skillsPage.tabs.ready' : 'skillsPage.enabled'
          : 'skillsPage.tabs.needsSetup');
  const details = 'missing' in skill
    ? [...computeSkillReasons(skill, translate), ...computeSkillMissing(skill)]
    : [translate('skillDiscovery.libraryStatus')];
  return { tone, label, tooltip: [label, invalid, ...(flagged ? verdict.reasons ?? [] : []), ...details].filter(Boolean).join(' · ') };
}

const messages: Record<string, string> = {
  'skillStatus.disabled': 'micelhub.nativeDisabled',
  'skillStatus.blockedAllowlist': 'micelhub.nativeBlockedAllowlist',
  'skillStatus.blockedAgentFilter': 'micelhub.nativeBlockedAgentFilter',
  'skillsPage.verdict.blocked': 'micelhub.nativeVerdictBlocked',
  'skillsPage.verdict.review': 'micelhub.nativeVerdictReview',
  'skillsPage.invalidLink': 'micelhub.nativeInvalidLink',
  'skillsPage.tabs.disabled': 'micelhub.nativeDisabled',
  'skillsPage.tabs.ready': 'micelhub.nativeReady',
  'skillsPage.enabled': 'micelhub.enabled',
  'skillsPage.tabs.needsSetup': 'micelhub.nativeNeedsSetup',
  'skillDiscovery.libraryStatus': 'micelhub.nativeLibraryStatus',
};
const tones: Record<string, string> = { danger: 'var(--error)', warn: 'var(--amber)', muted: 'var(--text-dim)', ok: 'var(--success, #22c55e)' };

export function NativeSkillStateStatus({ skill, verdict }: {
  skill: NativeSkillStatus | { disabled: boolean }; verdict?: NativeSkillVerdict | null;
}) {
  const { t } = useI18n();
  const status = resolveNativeSkillState(skill, verdict, key => t(messages[key] ?? key));
  return <span className="inline-flex shrink-0 items-center align-middle" style={{ color: tones[status.tone] }}
    role="img" tabIndex={0} aria-label={status.tooltip} title={status.tooltip} data-native-skill-state={status.tone}>
    <span className="h-2 w-2 rounded-full bg-current" aria-hidden="true" />
  </span>;
}
