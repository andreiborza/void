import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * @internal Returns a function that runs a callback in the current async context, for a response
 * body, which is read after the handler returned.
 */
export function captureAsyncContext(): <T>(fn: () => T) => T {
  try {
    return AsyncLocalStorage.snapshot();
  } catch {
    // Nitro bundles a stub that can't do this for a Worker without `nodejs_compat` or the
    // `void/nitro` module. No request scope is open there, so there is no context to keep.
    return (fn) => fn();
  }
}
