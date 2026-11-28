/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · components/chat-audio-waveform.ts.
 */
const bucketCount = 96;
const bucketWidth = 5;
const waveformMaxDuration = 5 * 60;
const waveformSampleRate = 16_000;

export async function decodeChatAudioWaveform(blob: Blob, duration: number, signal: AbortSignal) {
  if (!Number.isFinite(duration) || duration <= 0 || duration > waveformMaxDuration ||
    typeof OfflineAudioContext === 'undefined') return undefined;
  const data = await blob.arrayBuffer();
  signal.throwIfAborted();
  const reader = new OfflineAudioContext(1, 1, waveformSampleRate);
  const buffer = await reader.decodeAudioData(data);
  if (signal.aborted || Math.abs(buffer.duration - duration) > 1.2) return undefined;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel));
  const peaks = Array.from({ length: bucketCount }, (_, bucket) => {
    const start = Math.floor(bucket * buffer.length / bucketCount);
    const end = Math.min(buffer.length, Math.max(start + 1, Math.floor((bucket + 1) * buffer.length / bucketCount)));
    let peak = 0;
    for (const channel of channels) {
      for (let index = start; index < end; index++) peak = Math.max(peak, Math.abs(channel[index] ?? 0));
    }
    return peak;
  });
  const max = Math.max(...peaks);
  return max > 0 ? peaks.map(peak => peak / max) : peaks;
}

export function resampleChatAudioWaveform(peaks: readonly number[], width: number) {
  const count = width > 0 ? Math.max(1, Math.min(peaks.length, Math.floor(width / bucketWidth))) : peaks.length;
  return Array.from({ length: count }, (_, index) => {
    const start = Math.floor(index * peaks.length / count);
    const end = Math.floor((index + 1) * peaks.length / count);
    return peaks.slice(start, end).reduce((sum, peak) => sum + peak, 0) / (end - start);
  });
}
