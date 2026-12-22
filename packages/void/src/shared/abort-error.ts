export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

/**
 * Whether `error` only says that `signal` was aborted. The cause counts too: Void's `fetch()` rejects
 * with an error of its own around the reason, and Hono wraps a thrown value that isn't an `Error`.
 */
export function isAbortOf(signal: AbortSignal, error: unknown): boolean {
  if (!signal.aborted) {
    return false;
  }
  const reason: unknown = signal.reason;
  const isAbort = (value: unknown) =>
    value === reason ||
    (value instanceof Error &&
      // `@hono/node-server` aborts with the text of the error that a cancelled upload throws.
      (String(value) === reason ||
        value.message === reason ||
        // Libraries have their own class for it. Anthropic's is an `APIUserAbortError`. OpenAI's,
        // and Anthropic's before it set a name, can only be told by the message.
        String(value.name).includes('Abort') ||
        value.message === 'Request was aborted.'));
  return isAbort(error) || (error instanceof Error && isAbort(error.cause));
}
