import { waitUntil } from './request-local.ts';

/** Where a failure that Void handled came from. */
export type ErrorContext =
  /** A route, page or middleware threw, and Void answered with an error. */
  | {
      source: 'request';
      request: Request;
      /** The id that the error page and Void's log line show. */
      errorId: string;
    }
  /** A deferred prop or a streamed render failed after the response had started. */
  | { source: 'stream'; request: Request; errorId: string }
  /** A `void/live` connection or control request failed. */
  | { source: 'live'; request: Request }
  /** A queue consumer threw, and the batch is retried. */
  | { source: 'queue'; queue: string }
  /** A promise passed to `waitUntil()` rejected. */
  | { source: 'waitUntil' };

// `unknown` lets a listener be async without a lint error at the call site.
export type ErrorListener = (error: unknown, context: ErrorContext) => unknown;

// On `globalThis`, so every bundled copy of this module shares the listeners: page adapters and a
// Node `--import` file each load their own. Created on first use, so a browser bundle, which can
// include this module through `void`, drops it.
function errorListeners(): Set<ErrorListener> {
  const key = Symbol.for('void.errorListeners.v1');
  const shared = globalThis as { [key: symbol]: Set<ErrorListener> | undefined };
  return (shared[key] ??= new Set());
}

/**
 * Calls `listener` with each server error that Void handles itself, so app code can't catch it:
 * a route or page that fails, a rejected deferred prop, a failed queue batch or `waitUntil()`
 * promise. Use it to send errors to a monitoring service.
 *
 * The listener runs in the async context of the request or event that failed. Void keeps the
 * invocation alive until a promise it returns settles. It can't change the response.
 *
 * Call it at module level, not inside a handler. Returns a function that removes the listener.
 */
export function onError(listener: ErrorListener): () => void {
  const listeners = errorListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function notify(
  listener: ErrorListener,
  error: unknown,
  context: ErrorContext,
): Promise<void> {
  try {
    await listener(error, context);
  } catch (failure) {
    // Never back to the listeners: one that always fails would loop.
    console.error('[void] onError() listener failed:', failure);
  }
}

/** @internal Call where Void logs an error of the app instead of rethrowing it. */
export function reportError(error: unknown, context: ErrorContext): void {
  for (const listener of errorListeners()) {
    const work = notify(listener, error, context);
    try {
      waitUntil(work);
    } catch {
      // Outside a request there is no invocation to keep alive.
    }
  }
}
