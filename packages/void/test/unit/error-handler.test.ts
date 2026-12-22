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

  it('does not get errors of a request whose visitor left', async () => {
    const handler = vi.fn();
    setErrorHandler(handler);
    const visitor = new AbortController();
    const request = new Request('https://app.example/', { signal: visitor.signal });
    // `@hono/node-server` aborts with a string, so the error has no name to go by.
    visitor.abort('Client connection prematurely closed.');
    const failure = await fetch('https://app.example/', { signal: request.signal }).catch(
      (error: unknown) => error,
    );

    await withRuntimeEnv({}, async () => {
      reportError(failure, { source: 'stream', request, errorId: 'id' });
    });

    expect(handler).not.toHaveBeenCalled();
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
