import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { logPageError } from '../../src/pages/page-error-log.ts';
import { withRuntimeEnv, withRuntimeRequest } from '../../src/runtime/env/runtime.ts';
import { onError, waitUntil } from '../../src/runtime/handler/index.ts';
import type { ErrorListener } from '../../src/runtime/handler/index.ts';

const stops: Array<() => void> = [];

function listen(listener: ErrorListener): void {
  stops.push(onError(listener));
}

afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop();
  }
  vi.restoreAllMocks();
});

describe('onError', () => {
  it('passes a failed request with the id that its log line shows', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const listener = vi.fn();
    listen(listener);
    const failure = new Error('loader failed');
    const request = new Request('https://example.com/posts');

    logPageError(request, 500, failure);

    const { id } = JSON.parse(log.mock.calls[0][0] as string) as { id: string };
    expect(listener).toHaveBeenCalledExactlyOnceWith(failure, {
      source: 'request',
      request,
      errorId: id,
    });
  });

  it('keeps the invocation alive until an async listener has sent the error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const kept: Array<Promise<unknown>> = [];
    const sent: Array<unknown> = [];
    listen(async (error) => {
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
      sent.push(error);
    });
    const failure = new Error('publish failed');

    await withRuntimeEnv({}, async () => waitUntil(Promise.reject(failure)), {
      waitUntil: (promise: Promise<unknown>) => void kept.push(promise),
    });
    // The first promise settles only after it has added the listener's.
    await kept[0];
    await Promise.all(kept);

    expect(sent).toEqual([failure]);
  });

  it('logs a listener that fails, still calls the others, and does not report it again', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = vi.fn(() => Promise.reject(new Error('monitoring is down')));
    const listener = vi.fn();
    listen(broken);
    listen(listener);
    const kept: Array<Promise<unknown>> = [];

    await withRuntimeEnv({}, async () => waitUntil(Promise.reject(new Error('publish failed'))), {
      waitUntil: (promise: Promise<unknown>) => void kept.push(promise),
    });
    await kept[0];
    await Promise.all(kept);

    expect(broken).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith('[void] onError() listener failed:', expect.any(Error));
  });

  it('is not called for background work whose failure reaches the caller', async () => {
    const listener = vi.fn();
    listen(listener);
    const failure = new Error('publish failed');

    await expect(withRuntimeRequest({}, () => waitUntil(Promise.reject(failure)))).rejects.toBe(
      failure,
    );
    expect(listener).not.toHaveBeenCalled();
  });
});
