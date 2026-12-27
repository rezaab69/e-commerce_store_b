// Structured log lines of the site's server (infrastructure §8): one JSON object per line on
// standard error, which the platform collects.
export function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  fields: Readonly<Record<string, unknown>> = {},
  error?: unknown,
): void {
  const reason =
    error instanceof Error ? { err: { type: error.name, message: error.message } } : {};
  process.stderr.write(
    `${JSON.stringify({ level, service: 'web', event, ...fields, ...reason })}\n`,
  );
}
