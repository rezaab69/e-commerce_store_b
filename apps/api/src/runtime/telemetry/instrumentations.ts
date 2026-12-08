// The libraries the API and the worker instrument (infrastructure §8): PostgreSQL, Valkey and
// outgoing `fetch` calls. Their spans join the trace of the request or job that runs them. The
// HTTP server span is the request pipeline's own (runtime/http/http-app.ts), and BullMQ's spans
// come from its telemetry option (queue-telemetry.ts).
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import type { TelemetryOptions } from '@sb/telemetry';

/**
 * The modules the import hook intercepts, so that their instrumentations can patch them when the
 * application's ES modules import them; every other module loads untouched. `fetch` needs no hook:
 * its instrumentation listens on Node.js diagnostics channels.
 */
export const INSTRUMENTED_MODULES = Object.freeze(['pg', 'pg-pool', 'ioredis']);

export function apiInstrumentations(): NonNullable<TelemetryOptions['instrumentations']> {
  return [
    // Queries join the request or job running them; pool housekeeping outside one is not traced.
    // Statements are parameterized, and their values are never recorded.
    new PgInstrumentation({ requireParentSpan: true }),
    // The command name only: keys and arguments can hold identifiers and personal data (a rate
    // limit keyed by IP address, a session key).
    new IORedisInstrumentation({
      requireParentSpan: true,
      dbStatementSerializer: (command) => command,
    }),
    new UndiciInstrumentation(),
  ];
}
