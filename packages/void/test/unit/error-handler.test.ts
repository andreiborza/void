import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { withRuntimeEnv, withRuntimeRequest } from '../../src/runtime/env/runtime.ts';
import { reportError, setErrorHandler } from '../../src/runtime/error-handler.ts';
import { waitUntil } from '../../src/runtime/handler/index.ts';

afterEach(() => {
  setErrorHandler(null);
  vi.restoreAllMocks();
});

describe('error handler', () => {
  it('keeps the invocation alive until an async handler has sent the error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const kept: Array<Promise<unknown>> = [];
    const sent: Array<unknown> = [];
    setErrorHandler(async (error) => {
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
      sent.push(error);
    });
    const failure = new Error('publish failed');

    await withRuntimeEnv({}, async () => waitUntil(Promise.reject(failure)), {
      waitUntil: (promise: Promise<unknown>) => void kept.push(promise),
    });
    // The first promise settles only after it has added the handler's.
    await kept[0];
    await Promise.all(kept);

    expect(sent).toEqual([failure]);
  });

  it('gets the failures of a request whose visitor left, but not the abort itself', async () => {
    const handler = vi.fn();
    setErrorHandler(handler);
    const visitor = new AbortController();
    const request = new Request('https://app.example/', { signal: visitor.signal });
    // `@hono/node-server` aborts with a string, which Hono wraps when a route throws it. For a
    // cancelled upload, it is the text of the error that reading the body throws.
    const reason = 'Error: aborted';
    visitor.abort(reason);
    const failure = new Error('read ECONNRESET');

    await withRuntimeEnv({}, async () => {
      for (const error of [
        reason,
        new Error(reason),
        // Void's `fetch()`, when the visitor leaves during the call.
        new Error('[GET] "/api/stats": <no response> Error: aborted', { cause: reason }),
        new Error('aborted'),
        new DOMException('Stopped', 'AbortError'),
        // The abort errors of Anthropic's and OpenAI's SDKs.
        Object.assign(new Error('Stopped'), { name: 'APIUserAbortError' }),
        new Error('Request was aborted.'),
        failure,
      ]) {
        reportError(error, { source: 'request', request, errorId: 'id' });
      }
    });

    expect(handler).toHaveBeenCalledOnce();
    expect(handler).toHaveBeenCalledWith(failure, expect.objectContaining({ request }));
  });

  it('logs a handler that fails, and does not report it again', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = vi.fn(() => Promise.reject(new Error('monitoring is down')));
    setErrorHandler(broken);
    const kept: Array<Promise<unknown>> = [];

    await withRuntimeEnv({}, async () => waitUntil(Promise.reject(new Error('publish failed'))), {
      waitUntil: (promise: Promise<unknown>) => void kept.push(promise),
    });
    await kept[0];
    await Promise.all(kept);

    expect(broken).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith('[void] error.handler.ts failed:', expect.any(Error));
  });

  it('is not called again when work it started with waitUntil() fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const offline = new Error('monitoring is down');
    let calls = 0;
    setErrorHandler(async () => {
      // Bounded, so a regression fails instead of hanging.
      if (++calls < 5) {
        await Promise.resolve();
        waitUntil(Promise.reject(offline));
      }
    });
    const kept: Array<Promise<unknown>> = [];

    await withRuntimeEnv({}, async () => waitUntil(Promise.reject(new Error('publish failed'))), {
      waitUntil: (promise: Promise<unknown>) => void kept.push(promise),
    });
    for (let index = 0; index < kept.length; index++) {
      await kept[index];
    }

    expect(calls).toBe(1);
    expect(log).toHaveBeenCalledWith('[void] waitUntil() work failed:', offline);
  });

  it('is not called for background work whose failure reaches the caller', async () => {
    const handler = vi.fn();
    setErrorHandler(handler);
    const failure = new Error('publish failed');

    await expect(withRuntimeRequest({}, () => waitUntil(Promise.reject(failure)))).rejects.toBe(
      failure,
    );
    expect(handler).not.toHaveBeenCalled();
  });
});
