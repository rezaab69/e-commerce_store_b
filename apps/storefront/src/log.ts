// Structured log lines of the storefront server (infrastructure §8): one JSON object per line on
// standard error, which the platform collects. Errors Next.js catches itself go to error tracking
// through `onRequestError` (src/instrumentation.ts).
import { serializeError } from '@sb/telemetry';

export function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  fields: Readonly<Record<string, unknown>> = {},
  error?: unknown,
): void {
  process.stderr.write(
    `${JSON.stringify({
      level,
      service: 'storefront',
      event,
      ...fields,
      ...(error === undefined ? {} : { err: serializeError(error) }),
    })}\n`,
  );
}
