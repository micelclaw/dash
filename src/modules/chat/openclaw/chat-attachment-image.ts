/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-attachment-image.ts and chat-attachment-reads.ts.
 */

export function canResizeChatAttachment(file: File) {
  return file.type === 'image/png';
}

async function checkResizeSource(file: File, signal: AbortSignal) {
  signal.throwIfAborted();
  const header = new DataView(await file.slice(0, 33).arrayBuffer());
  signal.throwIfAborted();
  if (header.byteLength !== 33 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452) throw new Error('Invalid PNG header');
  const width = header.getUint32(16);
  const height = header.getUint32(20);
  if (width === 0 || height === 0 || width * height > 25_000_000) throw new Error('PNG exceeds the decode budget');
  // acTL precedes IDAT. Check metadata lengths without allocating the chunks
  // or silently turning an animated PNG into the first frame.
  for (let offset = 33; offset + 12 <= file.size;) {
    signal.throwIfAborted();
    const chunk = new DataView(await file.slice(offset, offset + 8).arrayBuffer());
    signal.throwIfAborted();
    const length = chunk.getUint32(0);
    const type = chunk.getUint32(4);
    if (length > file.size - offset - 12 || type === 0x49484452) break;
    if (type === 0x6163544c) throw new Error('Animated PNG cannot be resized');
    if (type === 0x49444154) return;
    offset += length + 12;
  }
  throw new Error('PNG image data is missing');
}

export type ChatAttachmentImageRequest = { file: File; maxBytes: number };

// Serialize decodes across panes. A queued task only starts its read watchdog
// after it obtains the worker slot.
let preparationQueue = Promise.resolve();

export async function resizeChatAttachmentImage(file: File, maxBytes: number, signal: AbortSignal) {
  await checkResizeSource(file, signal);
  const prepared = preparationQueue.then(() => {
    signal.throwIfAborted();
    return new Promise<File>((resolve, reject) => {
      const worker = new Worker(new URL('./chat-attachment-image.worker.ts', import.meta.url), { type: 'module' });
      const listeners = new AbortController();
      const listenerOptions = { once: true, signal: listeners.signal };
      const timer = setTimeout(() => finish(null), 15_000);
      function finish(result: File | null) {
        if (listeners.signal.aborted) return;
        clearTimeout(timer);
        listeners.abort();
        worker.terminate();
        if (signal.aborted) reject(signal.reason);
        else if (result && result.type === file.type && result.size > 0 && result.size <= maxBytes) resolve(result);
        else reject(new Error('Image preparation failed'));
      }
      signal.addEventListener('abort', () => finish(null), listenerOptions);
      worker.addEventListener('message', ({ data }: MessageEvent<File | null>) => finish(data), listenerOptions);
      worker.addEventListener('error', event => {
        event.preventDefault();
        finish(null);
      }, listenerOptions);
      worker.addEventListener('messageerror', () => finish(null), listenerOptions);
      try { worker.postMessage({ file, maxBytes } satisfies ChatAttachmentImageRequest); }
      catch { finish(null); }
    });
  });
  preparationQueue = prepared.then(() => {}, () => {});
  return prepared;
}
