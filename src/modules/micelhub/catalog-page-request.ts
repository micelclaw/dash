/**
 * Pure helpers from OpenClaw 2026.11.7, e31bbf056de321127988ec5c1a36ff1b59297de0,
 * ui/src/lib/page-request.ts. Pure request owner; only the ES2020 deferred factory/types are adapted.
 *
 * MIT License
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
interface PageDeferred<T> { promise:Promise<T>; resolve:(value:T|PromiseLike<T>)=>void; reject:(reason?:unknown)=>void }
function withResolvers<T>():PageDeferred<T>{
  let resolve!:PageDeferred<T>['resolve'];let reject!:PageDeferred<T>['reject'];
  const promise=new Promise<T>((res,rej)=>{resolve=res;reject=rej;});return {promise,resolve,reject};
}

export type PageReadResult = { error: unknown } | null;

/** Requests publish into their display owner; completed payloads are never cached here. */
export function createPageRequest<Args, Value>(
  notify: () => void,
  options: {
    task: (args: Args, options: { signal: AbortSignal }) => Promise<Value>;
    onComplete: (value: Value) => void;
    onError: (error: unknown) => void;
  },
) {
  let active: {
    controller: AbortController;
    completion: PageDeferred<PageReadResult>;
  } | null = null;
  let read: Promise<PageReadResult> | null = null;
  const cancel = () => {
    const previous = active;
    active = null;
    read = null;
    previous?.controller.abort();
    // Retired UI reads must not hold a replacement scope until transport settles.
    previous?.completion.resolve(null);
  };
  return {
    get pending() {
      return active !== null;
    },
    get read() {
      return read;
    },
    cancel,
    reset: () => {
      cancel();
      notify();
    },
    async run(args: Args): Promise<void> {
      cancel();
      const request = {
        controller: new AbortController(),
        completion: withResolvers<PageReadResult>(),
      };
      active = request;
      read = request.completion.promise;
      notify();
      let publish: () => void;
      let result: PageReadResult = null;
      try {
        const value = await options.task(args, { signal: request.controller.signal });
        publish = () => options.onComplete(value);
      } catch (error) {
        result = { error };
        publish = () => options.onError(error);
      }
      if (active !== request) {
        return;
      }
      // Completion may immediately start a successor through the refresh policy.
      active = null;
      try {
        publish();
      } catch (error) {
        result = { error };
        throw error;
      } finally {
        request.completion.resolve(result);
        notify();
      }
    },
  };
}

export function createPageRequestDelay(delay: number) {
  let cancelled = false;
  const completion = delay ? withResolvers<void>() : undefined;
  const timer = completion ? setTimeout(completion.resolve, delay) : undefined;
  return {
    ready: completion?.promise,
    isCancelled: () => cancelled,
    cancel: () => {
      cancelled = true;
      clearTimeout(timer);
      completion?.resolve();
    },
  };
}
