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

// `unknown` lets a handler be async without a lint error at the call site.
export type ErrorHandler = (error: unknown, context: ErrorContext) => unknown;

// On `globalThis`, so every bundled copy of this module shares the handler: page adapters and the
// jobs of a framework app each load their own.
const ERROR_HANDLER_KEY: unique symbol = Symbol.for('void.errorHandler.v1');
type ErrorHandlerStore = { [ERROR_HANDLER_KEY]?: ErrorHandler | null };

/**
 * Identity function that provides type inference for the default export of `error.handler.ts`.
 * At runtime it simply returns the function passed to it.
 */
export function defineErrorHandler(handler: ErrorHandler): ErrorHandler {
  return handler;
}

/**
 * @internal Generated code passes the default export of `error.handler.ts`, or `null` without that
 * file, so a dev server drops the handler of a deleted file.
 */
export function setErrorHandler(handler: ErrorHandler | null): void {
  if (handler !== null && typeof handler !== 'function') {
    throw new TypeError('error.handler.ts must default-export defineErrorHandler().');
  }
  (globalThis as ErrorHandlerStore)[ERROR_HANDLER_KEY] = handler;
}

/** @internal Call where Void logs an error of the app instead of rethrowing it. */
export function reportError(error: unknown, context: ErrorContext): void {
  const handler = (globalThis as ErrorHandlerStore)[ERROR_HANDLER_KEY];
  if (!handler) {
    return;
  }
  const work = (async () => {
    try {
      await handler(error, context);
    } catch (failure) {
      // Never back to the handler: one that always fails would loop.
      console.error('[void] error.handler.ts failed:', failure);
    }
  })();
  try {
    waitUntil(work);
  } catch {
    // Outside a request there is no invocation to keep alive.
  }
}
