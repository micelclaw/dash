/**
 * Adapted from OpenClaw 2026.11.7, e31bbf056de321127988ec5c1a36ff1b59297de0.
 * ui/src/lib/skills-shared.ts: computeSkillMissing, computeSkillReasons and isSkillAvailable.
 * Transport casing/type imports and the injected translator adapt the helpers to Core/React.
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
import type { SkillStatus } from '@/services/gateway.service';

export type NativeSkillStatus = SkillStatus & {
  blocked_by_agent_filter?: boolean;
  blocked_by_allowlist?: boolean;
  clawhub?: { status?: string; reason?: string };
};

export function computeSkillReasons(skill: NativeSkillStatus, translate: (key: string) => string): string[] {
  const reasons = [
    [skill.disabled, 'skillStatus.disabled'],
    [skill.blocked_by_allowlist, 'skillStatus.blockedAllowlist'],
    [skill.blocked_by_agent_filter, 'skillStatus.blockedAgentFilter'],
  ] as const;
  return reasons.flatMap(([blocked, key]) => (blocked ? [translate(key)] : []));
}

export function computeSkillMissing(skill: SkillStatus): string[] {
  return [
    ...skill.missing.bins.map((b) => `bin:${b}`),
    ...(skill.missing.any_bins.length > 0
      ? [`bin:any of (${skill.missing.any_bins.join(", ")})`]
      : []),
    ...skill.missing.env.map((e) => `env:${e}`),
    ...skill.missing.config.map((c) => `config:${c}`),
    ...skill.missing.os.map((o) => `os:${o}`),
  ];
}

export function isSkillAvailable(skill: NativeSkillStatus): boolean {
  return skill.eligible && !skill.blocked_by_agent_filter;
}
