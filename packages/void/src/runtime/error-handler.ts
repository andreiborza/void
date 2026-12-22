import {
  inErrorHandler,
  requestErrorHandler,
  runErrorHandler,
  waitUntil,
} from './request-local.ts';

/** Where a failure that Void handled came from. */
export type ErrorContext =
  /** A route, page or middleware threw. */
  | {
      source: 'request';
      request: Request;
      /** The id that the error page and Void's log line show. */
      errorId: string;
    }
  /**
   * A response body failed after the response had started: a deferred prop, a streamed render, or
   * a body from a helper such as `eventStream()`, `ai.stream()` or `ImageResponse`.
   */
  | {
      source: 'stream';
      /** Set for a page. A helper doesn't know which request its response answers. */
      request?: Request;
      errorId?: string;
    }
  /** A `void/live` connection or control request failed. */
  | { source: 'live'; request: Request }
  /** A queue consumer threw, and the batch is retried. */
  | {
      source: 'queue';
      /** The name from `queues/`, on every target. */
      queue: string;
    }
  /** A scheduled job threw. */
  | {
      source: 'cron';
      /** The cron expression that ran. */
      cron: string;
      /** The job's file, such as `crons/cleanup.ts`. */
      job: string;
    }
  /** A promise passed to `waitUntil()` rejected. */
  | { source: 'waitUntil' };

// `unknown` lets a handler be async without a lint error at the call site.
export type ErrorHandler = (error: unknown, context: ErrorContext) => unknown;

// On `globalThis`, so every bundled copy of this module, such as a page adapter's, finds the app's
// handler. Only the app's own bundle sets it. The deployed jobs of a framework app are a second
// bundle with its own copy of `error.handler.ts` and of its request locals, so they pass theirs to
// the request they open.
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
  (globalThis as ErrorHandlerStore)[ERROR_HANDLER_KEY] = handler && checkErrorHandler(handler);
}

/** @internal Throws when the Worker starts, instead of on the first error. */
export function checkErrorHandler(handler: ErrorHandler): ErrorHandler {
  if (typeof handler !== 'function') {
    throw new TypeError('error.handler.ts must default-export defineErrorHandler().');
  }
  return handler;
}

/** @internal Call once for each error of the app that Void catches. */
export function reportError(error: unknown, context: ErrorContext): void {
  const handler = requestErrorHandler() ?? (globalThis as ErrorHandlerStore)[ERROR_HANDLER_KEY];
  // A failure of the handler's own work is only logged. While a monitoring service is down, each
  // report would otherwise fail and cause the next one.
  if (!handler || inErrorHandler()) {
    return;
  }
  const work = runErrorHandler(async () => {
    try {
      await handler(error, context);
    } catch (failure) {
      console.error('[void] error.handler.ts failed:', failure);
    }
  });
  try {
    waitUntil(work);
  } catch {
    // Outside a request there is no invocation to keep alive.
  }
}

/**
 * @internal For a helper whose response body can fail after the response has started, when nothing
 * else can see the error. Call it in the request's async context, see `captureAsyncContext()`.
 */
export function reportStreamError(message: string, error: unknown): void {
  console.error(message, error);
  // A usage limit is an expected answer. By name, because an app can bundle more than one copy of
  // the class.
  if (!(error instanceof Error && error.name === 'UsageLimit')) {
    reportError(error, { source: 'stream' });
  }
}
