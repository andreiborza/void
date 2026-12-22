import { reportError } from './error-handler.ts';

/**
 * @internal For every helper whose response body can fail after the response has started, when
 * nothing else can see the error. Call it in the request's async context, and not for a visitor who
 * left. A usage limit is an expected answer, so `error.handler.ts` doesn't get it.
 */
export function reportStreamError(message: string, error: unknown): void {
  console.error(message, error);
  // By name, because an app can bundle more than one copy of the class.
  if (!(error instanceof Error && error.name === 'UsageLimit')) {
    reportError(error, { source: 'stream' });
  }
}
