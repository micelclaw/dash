/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · terminal-connection.ts offset replay and terminal-panel-session-boot.ts.
 */
import type { WsEvent, WsSendResult } from '@/types/websocket';

type TerminalTarget = { conversationId: string; sessionId: string; terminalId: string };
type Action = 'attach' | 'input' | 'resize' | 'detach';
type Transport = {
  on: (event: string, callback: (event: WsEvent) => void) => () => void;
  send: (action: `chat.terminal.${Action}`, data: Record<string, unknown>) => WsSendResult;
  current: () => boolean;
};
export type TerminalStatus = 'attaching' | 'recovering' | 'ready' | 'closed' | 'denied' | 'error' | 'disconnected';
type Sink = {
  status: (state: TerminalStatus) => void;
  replay: (buffer: string, complete: () => void, current: () => boolean) => void;
  write: (data: string) => void;
  clear: () => void;
  oversizedInput: () => void;
};
type TerminalFrame = { seq: number; data: string };
type Attachment = {
  id: string;
  snapshot: boolean;
  ready: boolean;
  sequence: number;
  early: TerminalFrame[];
  earlyChars: number;
  sentGrid?: string;
  timeout?: ReturnType<typeof setTimeout>;
};

const maxBufferChars = 256 * 1024;
const maxEarlyFrames = 256;
const maxFrameChars = 128 * 1024;
const maxInputChars = 16_384;
const attachWatchdogMs = 35_000;

function validSequence(sequence: unknown, min: number): sequence is number {
  return typeof sequence === 'number' && Number.isSafeInteger(sequence) && sequence >= min;
}

/** Owns exactly one viewer on the existing Dash Shell socket. Never opens a PTY. */
export function attachChatTerminal(transport: Transport, target: TerminalTarget, sink: Sink) {
  let active: Attachment | undefined;
  let disposed = false;
  let recovered = false;
  let grid: { cols: number; rows: number } | undefined;
  const matches = (request: Attachment | undefined): request is Attachment =>
    Boolean(request && active === request && !disposed && transport.current());
  const send = (action: Action, request: Attachment, data: Record<string, unknown> = {}) =>
    transport.send(`chat.terminal.${action}`, { request_id: request.id, ...data }).accepted;

  function remove(request: Attachment, detach: boolean) {
    clearTimeout(request.timeout);
    active = undefined;
    request.early.length = 0;
    if (detach) send('detach', request);
  }

  function finish(request: Attachment, state: TerminalStatus, detach = false) {
    if (!matches(request)) return;
    remove(request, detach);
    sink.status(state);
    if (state === 'denied') sink.clear();
  }

  function begin(recovering: boolean) {
    if (disposed || !transport.current()) return;
    const request: Attachment = {
      id: crypto.randomUUID(), snapshot: false, ready: false, sequence: 0, early: [], earlyChars: 0,
    };
    active = request;
    sink.status(recovering ? 'recovering' : 'attaching');
    request.timeout = setTimeout(() => finish(request, 'error', true), attachWatchdogMs);
    if (!send('attach', request, { conversation_id: target.conversationId, session_id: target.sessionId, terminal_id: target.terminalId })) {
      finish(request, 'disconnected');
    }
  }

  function recover(request: Attachment, detach: boolean) {
    if (!matches(request)) return;
    if (recovered) return finish(request, 'disconnected', detach);
    recovered = true;
    remove(request, detach);
    begin(true);
  }

  function resize(request: Attachment) {
    if (!matches(request) || !request.ready || !grid) return;
    const signature = `${grid.cols}:${grid.rows}`;
    if (request.sentGrid === signature) return;
    if (!send('resize', request, grid)) return finish(request, 'disconnected', true);
    request.sentGrid = signature;
  }

  function append(request: Attachment, frame: TerminalFrame) {
    // The sequence is the end offset in UTF-16 code units, not bytes.
    if (frame.seq <= request.sequence) return;
    const start = frame.seq - frame.data.length;
    if (start > request.sequence) return recover(request, true);
    const suffix = frame.data.slice(request.sequence - start);
    request.sequence = frame.seq;
    sink.write(suffix);
  }

  function addressedRequest(event: WsEvent) {
    const request = active;
    return matches(request) && event.data.request_id === request.id &&
      event.data.terminal_id === target.terminalId ? request : undefined;
  }

  const offState = transport.on('chat.terminal.state', event => {
    const request = addressedRequest(event);
    if (!request) return;
    const { state, reason, buffer, seq } = event.data;
    if (state === 'ready') {
      if (request.snapshot) return;
      if (typeof buffer !== 'string' || buffer.length > maxBufferChars || !validSequence(seq, buffer.length)) {
        finish(request, 'error', true);
        return;
      }
      request.snapshot = true;
      request.sequence = seq;
      sink.replay(buffer, () => {
        if (!matches(request)) return;
        clearTimeout(request.timeout);
        for (const frame of request.early.splice(0)) {
          append(request, frame);
          if (!matches(request)) return;
        }
        request.ready = true;
        sink.status('ready');
        resize(request);
      }, () => matches(request));
    } else if (state === 'disconnected' && (reason === 'sequence-gap' || reason === 'output-limit')) {
      recover(request, false);
    } else if (state === 'closed' || state === 'denied' || state === 'error' || state === 'disconnected') {
      finish(request, state);
    }
  });
  const offData = transport.on('chat.terminal.data', event => {
    const request = addressedRequest(event);
    if (!request) return;
    const { seq, data } = event.data;
    if (typeof data !== 'string' || data.length > maxFrameChars || !validSequence(seq, data.length)) {
      recover(request, true);
      return;
    }
    if (request.ready) return append(request, { seq, data });
    request.earlyChars += data.length;
    if (request.earlyChars > maxBufferChars || request.early.length >= maxEarlyFrames) return recover(request, true);
    request.early.push({ seq, data });
  });

  // Listeners must exist before the attach frame: a live frame can beat its snapshot.
  begin(false);

  return {
    input(data: string) {
      const request = active;
      if (!matches(request) || !request.ready || !data) return;
      if (data.length > maxInputChars) return sink.oversizedInput();
      if (!send('input', request, { data })) finish(request, 'disconnected', true);
    },
    resize(cols: number, rows: number) {
      if (!Number.isSafeInteger(cols) || !Number.isSafeInteger(rows)) return;
      grid = { cols: Math.max(2, Math.min(500, cols)), rows: Math.max(2, Math.min(300, rows)) };
      if (active) resize(active);
    },
    dispose() {
      disposed = true;
      offState();
      offData();
      if (active) remove(active, true);
    },
  };
}
