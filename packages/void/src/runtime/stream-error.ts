import { AsyncLocalStorage } from 'node:async_hooks';
import { reportError } from './error-handler.ts';

/** @internal See `trackResponseBody()`. */
export type TrackedResponseBody = {
  /** Whether the reader left. Nothing can be sent anymore, and a failure isn't the app's. */
  readonly cancelled: boolean;
  /** Call it when the body is cancelled, before the cancellation reaches the body's own work. */
  cancel(): void;
  /** Logs and reports a failure of the app, unless the body was cancelled. */
  fail(error: unknown): void;
};

/**
 * @internal For every helper whose response body can fail after the response has started, when
 * nothing else can see the error. Call it in the request: a body is read outside the request's
 * async context, and the report runs in this one. A usage limit is an expected answer, so
 * `error.handler.ts` doesn't get it.
 */
export function trackResponseBody(message: string): TrackedResponseBody {
  const inRequestScope = AsyncLocalStorage.snapshot();
  let cancelled = false;
  return {
    get cancelled() {
      return cancelled;
    },
    cancel() {
      cancelled = true;
    },
    fail(error) {
      if (cancelled) {
        return;
      }
      console.error(message, error);
      // By name, because an app can bundle more than one copy of the class.
      if (!(error instanceof Error && error.name === 'UsageLimit')) {
        inRequestScope(() => reportError(error, { source: 'stream' }));
      }
    },
  };
}
