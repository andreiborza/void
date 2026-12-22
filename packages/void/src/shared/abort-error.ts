export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

/**
 * Whether `error` only says that `signal` was aborted. A server can abort with any value, such as a
 * string, and Hono wraps a thrown value that isn't an `Error`, so the cause counts too.
 */
export function isAbortOf(signal: AbortSignal, error: unknown): boolean {
  if (!signal.aborted) {
    return false;
  }
  const isAbort = (value: unknown) => value === signal.reason || isAbortError(value);
  return isAbort(error) || (error instanceof Error && isAbort(error.cause));
}
