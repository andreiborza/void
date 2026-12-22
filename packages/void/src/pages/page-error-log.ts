import { reportError } from '../runtime/error-handler.ts';
import { logger } from '../runtime/log/index.ts';
import { requestPageErrorId } from './page-error.ts';
import type { PageError } from './types.ts';

const reportedCauses = new WeakSet<Error>();

/** Marks a wrapper around an error that was already reported, so `logPageError` only logs it. */
export function markCauseReported(wrapper: Error): Error {
  reportedCauses.add(wrapper);
  return wrapper;
}

/**
 * One structured line per server failure, carrying the id the error page shows. `error.handler.ts`
 * gets the error too, unless `source` is `null`.
 */
export function logPageError(
  request: Request,
  status: number,
  error: unknown,
  message = 'page request failed',
  source: 'request' | 'stream' | null = 'request',
): void {
  const errorId = requestPageErrorId(request);
  logger.error(message, {
    id: errorId,
    origin: 'server' satisfies PageError['origin'],
    status,
    path: new URL(request.url).pathname,
    error,
  });
  if (source && !(error instanceof Error && reportedCauses.has(error))) {
    reportError(error, { source, request, errorId });
  }
}
