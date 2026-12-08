// Error tracking (infrastructure §8): unexpected errors go to a Sentry-compatible tracker, grouped
// by release and environment and tagged with service, route and store, and linked to their trace.
//
// It is built on @sentry/core's server client alone, without the SDK's automatic instrumentation
// (@sentry/node 11 would also bring its bundler plugins and a CLI under a non-permissive licence
// into production installs). So nothing is captured unless the process reports it, and what it
// reports is first reduced by `toSafeError`: no request, no user, no data values (security §6
// and §10). Every kind of data collection is switched off as well, as a second line.
import { context } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import {
  type BaseTransportOptions,
  createStackParser,
  createTransport,
  type DataCollection,
  dedupeIntegration,
  type ErrorEvent,
  linkedErrorsIntegration,
  Scope,
  type Transport,
} from '@sentry/core';
import { nodeStackLineParser, ServerRuntimeClient } from '@sentry/core/server';

import { toSafeError } from './safe-error.ts';

export type ErrorTags = Readonly<Record<string, string | number | undefined>>;

export interface ErrorReport {
  /** Searchable labels: route, store, queue. Undefined values are left out. */
  readonly tags?: ErrorTags;
  /** The trace the error happened in, which links the report to it. */
  readonly traceId?: string | undefined;
  readonly spanId?: string | undefined;
  /** `fatal` for errors that end the process. */
  readonly level?: 'error' | 'fatal';
}

export interface ErrorReporter {
  /** Queues a report of `error`; sending happens in the background. */
  report(error: unknown, details?: ErrorReport): void;
  /** Waits until queued reports are sent, for at most `timeoutMs`; false if some were not. */
  flush(timeoutMs: number): Promise<boolean>;
}

/** The reporter of a process without a tracker: errors are only logged. */
export const NO_ERROR_REPORTER: ErrorReporter = Object.freeze({
  report: () => undefined,
  flush: () => Promise.resolve(true),
});

export interface ErrorReporterOptions {
  /** `ERROR_TRACKING_DSN`; without one, nothing is reported. */
  readonly dsn: string | undefined;
  readonly service: string;
  /** `releaseName(RELEASE_COMMIT)`. */
  readonly release: string;
  readonly environment: string;
  /** Replaces the HTTP transport, for tests. */
  readonly transport?: (options: BaseTransportOptions) => Transport;
}

const NOTHING_COLLECTED: DataCollection = Object.freeze({
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
});

const SEND_TIMEOUT_MS = 10_000;

export function createErrorReporter(options: ErrorReporterOptions): ErrorReporter {
  if (options.dsn === undefined) return NO_ERROR_REPORTER;
  const client = new ServerRuntimeClient({
    dsn: options.dsn,
    release: options.release,
    environment: options.environment,
    platform: 'node',
    runtime: { name: 'node', version: process.version },
    // Repeated errors are sent once; causes are sent with the error they caused.
    integrations: [dedupeIntegration(), linkedErrorsIntegration()],
    stackParser: createStackParser(nodeStackLineParser()),
    transport: options.transport ?? fetchTransport,
    dataCollection: NOTHING_COLLECTED,
    maxBreadcrumbs: 0,
    sendClientReports: false,
    beforeSend: withoutPersonalData,
  });
  client.init();

  return {
    report(error, details = {}) {
      const scope = new Scope();
      scope.setLevel(details.level ?? 'error');
      scope.setTags(withoutUndefined({ service: options.service, ...details.tags }));
      if (details.traceId !== undefined) {
        scope.setPropagationContext({
          traceId: details.traceId,
          // Sentry samples nothing here (its tracing is off); the value only has to be stable.
          sampleRand: Number.parseInt(details.traceId.slice(-8), 16) / 2 ** 32,
          ...(details.spanId === undefined ? {} : { propagationSpanId: details.spanId }),
        });
      }
      // The integrations read the original exception from the hint (linked errors follow its
      // causes): it is the reduced copy, never the error itself.
      const safe = toSafeError(error);
      client.captureException(safe, { originalException: safe }, scope);
    },
    flush: async (timeoutMs) => client.flush(timeoutMs),
  };
}

/** Event fields that could hold personal data; nothing here sets them, and none is ever sent. */
const PERSONAL_FIELDS: ReadonlySet<string> = new Set(['request', 'user', 'extra', 'breadcrumbs']);

function withoutPersonalData(event: ErrorEvent): ErrorEvent {
  return Object.fromEntries(
    Object.entries(event).filter(([field]) => !PERSONAL_FIELDS.has(field)),
  ) as ErrorEvent;
}

function withoutUndefined(tags: ErrorTags): Record<string, string | number> {
  const result: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(tags)) {
    if (value !== undefined) result[name] = value;
  }
  return result;
}

/** Sends envelopes with `fetch`, outside any trace: reports neither create spans nor carry context. */
function fetchTransport(options: BaseTransportOptions): Transport {
  return createTransport(options, (request) =>
    context.with(suppressTracing(context.active()), async () => {
      const response = await fetch(options.url, {
        method: 'POST',
        // A copy is backed by a plain ArrayBuffer, which every typing of `fetch` accepts.
        body: typeof request.body === 'string' ? request.body : request.body.slice(),
        ...(options.headers === undefined ? {} : { headers: options.headers }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      return {
        statusCode: response.status,
        headers: {
          'x-sentry-rate-limits': response.headers.get('x-sentry-rate-limits'),
          'retry-after': response.headers.get('retry-after'),
        },
      };
    }),
  );
}
