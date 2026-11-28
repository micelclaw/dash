// Adapted from OpenClaw MIT e31bbf056: talk/audio.ts and
// composer-dictation-session.ts under ui/src/pages/chat/.

export function floatToG711Ulaw(samples: Float32Array): Uint8Array {
  const bytes = new Uint8Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    const pcm16 = Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
    let sign = 0;
    let magnitude = pcm16;
    if (magnitude < 0) {
      sign = 0x80;
      magnitude = -magnitude;
    }
    magnitude = Math.min(magnitude, 32635) + 0x84;

    let exponent = 7;
    let mask = 0x4000;
    while ((magnitude & mask) === 0 && exponent > 0) {
      exponent -= 1;
      mask >>= 1;
    }
    const mantissa = (magnitude >> (exponent + 3)) & 0x0f;
    bytes[i] = ~(sign | (exponent << 4) | mantissa) & 0xff;
  }
  return bytes;
}

export class RealtimeTalkPcmInputPump {
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sink: GainNode | null = null;

  start(
    media: MediaStream,
    context: AudioContext,
    onSamples: (samples: Float32Array) => void,
  ): void {
    this.stop();
    this.source = context.createMediaStreamSource(media);
    this.processor = context.createScriptProcessor(4096, 1, 1);
    this.sink = context.createGain();
    this.sink.gain.value = 0;
    this.processor.onaudioprocess = (event) => onSamples(event.inputBuffer.getChannelData(0));
    this.source.connect(this.processor);
    // Keep the processor in the rendered graph without turning capture into a
    // local microphone monitor that can feed speakers back into barge-in.
    this.processor.connect(this.sink);
    this.sink.connect(context.destination);
  }

  stop(): void {
    if (this.processor) {
      this.processor.onaudioprocess = null;
      this.processor.disconnect();
      this.processor = null;
    }
    this.sink?.disconnect();
    this.sink = null;
    this.source?.disconnect();
    this.source = null;
  }
}

function insertComposerDictation(
  value: string,
  transcript: string,
  selectionStart: number,
  selectionEnd: number,
): { value: string; caret: number } {
  const spoken = transcript.trim();
  if (!spoken) {
    return { value, caret: selectionEnd };
  }
  const start = Math.max(0, Math.min(selectionStart, value.length));
  const end = Math.max(start, Math.min(selectionEnd, value.length));
  const before = value.slice(0, start);
  const after = value.slice(end);
  const leadingSpace = before && !/\s$/.test(before) && !/^\s|^[,.;:!?)]/.test(spoken) ? " " : "";
  const trailingSpace =
    after && !/^\s|^[,.;:!?)]/.test(after) && !/[\s([{]$/.test(spoken) ? " " : "";
  const inserted = `${leadingSpace}${spoken}${trailingSpace}`;
  return {
    value: `${before}${inserted}${after}`,
    caret: before.length + inserted.length,
  };
}

type DictationSelection = { start: number; end: number; value: string };

/**
 * Places a transcript in a draft. The captured selection holds unless a late final
 * finds the draft edited after Stop; with a newer recording's preview painted over
 * the draft, the next result chains from the captured draft instead.
 */
export function placeComposerDictation(
  transcript: string,
  captured: DictationSelection | null,
  live: DictationSelection,
  late?: true,
  preservePreview?: true,
): { value: string; caret: number; changed: boolean; captured: DictationSelection | null } {
  const selection =
    captured && (preservePreview || !late || captured.value === live.value) ? captured : live;
  const insertion = insertComposerDictation(
    selection.value,
    transcript,
    selection.start,
    selection.end,
  );
  return {
    ...insertion,
    changed: insertion.value !== selection.value,
    captured: preservePreview
      ? { start: insertion.caret, end: insertion.caret, value: insertion.value }
      : null,
  };
}

