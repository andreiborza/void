/**
 * Request-scoped state and background work, as app code sees them.
 *
 * Page modules import from `void` beside their loaders, so this module also loads in the
 * browser and imports nothing. It reads the request scope that `request-scope.ts` keeps on
 * `globalThis`. Only that server-only module opens a request, so without it there is none.
 */

import type { ErrorHandler } from './error-handler.ts';

/** A value that lives for one request. */
export interface RequestLocal<T> {
  /** This request's value. Runs `init` on the first read. Throws outside a request. */
  get(): T;
  /** Replaces this request's value. Throws outside a request. */
  set(value: T): void;
}

/**
 * @internal The `globalThis` key of the request scope's AsyncLocalStorage. One process or
 * isolate can evaluate the runtime more than once (Vite's SSR module runner beside a bundled
 * copy), and every copy must share one store. Change the key when the scope's shape changes.
 */
export const REQUEST_SCOPE_SYMBOL: unique symbol = Symbol.for('void.runtimeRequestScope.v3');

/** @internal What every copy of this module reads from the current scope. */
export type RequestResources = Map<object, unknown>;

/** @internal What every copy of this module uses from the current scope. */
export type RequestScopeView = {
  resources: RequestResources;
  /** Tracks `promise` for this request and hands it to the entry point's `waitUntil`. */
  waitUntil(promise: Promise<unknown>): void;
  /** The request a Node server passed in, for `currentRequestSignal()`. */
  request?: Request | undefined;
  /** The `error.handler.ts` of the bundle that opened this request, if it isn't the app's own. */
  errorHandler?: ErrorHandler | undefined;
  /** Set for `error.handler.ts` and the work it starts. */
  inErrorHandler?: true;
};

type ScopeStore = {
  getStore(): RequestScopeView | undefined;
  run<T>(scope: RequestScopeView, fn: () => T): T;
};

/** @internal The error for a request local or background work with no request running. */
export function outsideRequestError(caller: string): Error {
  return new Error(
    `${caller} ran outside a request. Requests begin when Void receives an HTTP request, ` +
      'cron run, queue batch, email, WebSocket message or Durable Object call. In tests, ' +
      'call it inside testEnv.run().',
  );
}

function scopeStore(): ScopeStore | undefined {
  return (globalThis as { [REQUEST_SCOPE_SYMBOL]?: ScopeStore })[REQUEST_SCOPE_SYMBOL];
}

function currentScope(): RequestScopeView | undefined {
  return scopeStore()?.getStore();
}

/** @internal Whether `error.handler.ts`, or work it started, is running. */
export function inErrorHandler(): boolean {
  return currentScope()?.inErrorHandler === true;
}

/**
 * @internal Aborted when the visitor of the current request leaves. Only set on Node targets, whose
 * server aborts with a string. Elsewhere an abort is an `AbortError`, which needs no signal to tell.
 */
export function currentRequestSignal(): AbortSignal | undefined {
  return currentScope()?.request?.signal;
}

/** @internal The handler that the current request's entry point brought. */
export function requestErrorHandler(): ErrorHandler | undefined {
  return currentScope()?.errorHandler;
}

/** @internal Run `error.handler.ts` in the current request, marked for `inErrorHandler()`. */
export function runErrorHandler<T>(fn: () => T): T {
  const store = scopeStore();
  const scope = store?.getStore();
  // Inherits from the request's scope, so both share request locals and background work.
  return store && scope
    ? store.run(Object.create(scope, { inErrorHandler: { value: true } }) as RequestScopeView, fn)
    : fn();
}

/** @internal This request's resources, or `undefined` outside a request. */
export function currentRequestResources(): RequestResources | undefined {
  return currentScope()?.resources;
}

function requireScope(caller: string): RequestScopeView {
  const scope = currentScope();
  if (!scope) {
    throw outsideRequestError(caller);
  }
  return scope;
}

/** @internal Read `key` from a request's resources, creating it with `init` on first use. */
export function readRequestResource<T>(resources: RequestResources, key: object, init: () => T): T {
  if (resources.has(key)) {
    return resources.get(key) as T;
  }
  const value = init();
  resources.set(key, value);
  return value;
}

/** Create a value that lives for one request. Declare it once, at module scope. */
export function requestLocal<T>(init: () => T): RequestLocal<T> {
  const local: RequestLocal<T> = {
    get() {
      return readRequestResource(requireScope('requestLocal.get()').resources, local, init);
    },
    set(value) {
      requireScope('requestLocal.set()').resources.set(local, value);
    },
  };
  return local;
}

/**
 * Keep this request's invocation alive until `promise` settles, without delaying the response.
 * The work starts when you create the promise. A rejection is logged, not thrown. Works in any
 * code that runs during a request. Throws outside a request.
 */
export function waitUntil(promise: Promise<unknown>): void {
  requireScope('waitUntil()').waitUntil(promise);
}
