import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { logPageError } from '../../src/pages/page-error-log.ts';
import { withRuntimeEnv, withRuntimeRequest } from '../../src/runtime/env/runtime.ts';
import { waitUntil } from '../../src/runtime/handler/index.ts';
import { setErrorHandler } from '../../src/runtime/on-error.ts';

afterEach(() => {
  setErrorHandler(null);
  vi.restoreAllMocks();
});

describe('error handler', () => {
  it('passes a failed request with the id that its log line shows', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = vi.fn();
    setErrorHandler(handler);
    const failure = new Error('loader failed');
    const request = new Request('https://example.com/posts');

    logPageError(request, 500, failure);

    const { id } = JSON.parse(log.mock.calls[0][0] as string) as { id: string };
    expect(handler).toHaveBeenCalledExactlyOnceWith(failure, {
      source: 'request',
      request,
      errorId: id,
    });
  });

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
