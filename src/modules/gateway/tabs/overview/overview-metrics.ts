// Port of summarizeConnectionPing from OpenClaw 2026.11.7 (e31bbf0),
// ui/src/pages/connection/connection-draft.ts, MIT. See LICENSES/OpenClaw-MIT.txt.
export const CONNECTION_PING_SAMPLE_LIMIT = 100;
export const SYSTEM_INFO_POLL_INTERVAL_MS = 10_000;

export function summarizeConnectionPing(samples: readonly number[]) {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (fraction: number) => sorted[Math.ceil(sorted.length * fraction) - 1];
  return {
    count: samples.length,
    averageMs: samples.reduce((total, sample) => total + sample, 0) / samples.length,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
  };
}

// Same sample semantics as collectGatewayStatusSamples in gateway-vitals.ts.
// Missing values start a new series, and a real zero is an observed value.
export function collectSamples<T>(samples: readonly T[], read: (sample: T) => number | undefined) {
  const result: number[] = [];
  for (const sample of samples) {
    const value = read(sample);
    if (value !== undefined && Number.isFinite(value)) result.push(value);
    else result.length = 0;
  }
  return result;
}

export function safeGatewayWebSocketUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if ((url.protocol !== 'wss:' && url.protocol !== 'ws:') || url.username || url.password || url.search || url.hash) return undefined;
    return url.href.replace(/\/$/, '');
  } catch { return undefined; }
}

export type SystemInfo = {
  machineName: string;
  hostname: string;
  osLabel: string;
  arch: string;
  lanAddress?: string;
  port?: number;
  nodeVersion: string;
  pid: number;
  uptimeMs: number;
  cpuCount: number;
  cpuModel?: string;
  loadAverage?: [number, number, number];
  memoryTotalBytes: number;
  memoryFreeBytes: number;
  eventLoop?: {
    intervalMs: number;
    delayP99Ms: number;
    delayMaxMs: number;
    utilization: number;
    cpuCoreRatio: number;
    cpuBreakdown?: {
      mainThreadCoreRatio?: number;
      workerCoreRatio?: number;
      otherThreadsCoreRatio?: number;
      hostUtilization?: number;
      hostCpuCount?: number;
    };
  };
  processMemory?: { rssBytes: number; heapUsedBytes: number };
  disks?: Array<{ path: string; totalBytes: number; availableBytes: number }>;
};
