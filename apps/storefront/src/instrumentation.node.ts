// The storefront server's telemetry (infrastructure §8), loaded by instrumentation.ts in the Node.js
// runtime. Once a tracer provider is registered, Next.js traces each request itself: its root span
// is the request, named by the route, continuing an incoming W3C `traceparent`. Outgoing `fetch`
// calls, to the API among them, carry the trace on through the undici instrumentation, so a
// storefront request and what it causes in the API and the database form one trace. Errors that
// Next.js reports (`onRequestError`) go to error tracking.
import { isSpanContextValid, trace } from '@opentelemetry/api';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { createErrorReporter, releaseName, startTelemetry } from '@sb/telemetry';

import packageJson from '../package.json' with { type: 'json' };
import { env } from './env.ts';

const SERVICE = 'storefront';

const telemetry = startTelemetry({
  service: SERVICE,
  version: packageJson.version,
  environment: env.APP_ENV,
  settings: env,
  instrumentations: [new UndiciInstrumentation()],
  onDiagnostic: (level, message) => {
    process.stderr.write(
      `${JSON.stringify({ level, service: SERVICE, event: 'telemetry.diagnostic', msg: message })}\n`,
    );
  },
});

// Next.js handles these signals itself: it closes the server, then exits. The last spans and
// metrics are exported meanwhile, which closing the connections normally leaves time for.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void telemetry.shutdown();
  });
}

const errors = createErrorReporter({
  dsn: env.ERROR_TRACKING_DSN,
  service: SERVICE,
  release: releaseName(env.RELEASE_COMMIT),
  environment: env.APP_ENV,
});

export interface RequestErrorContext {
  /** The route's file path, such as `/app/healthz/api` (a template: no identifiers). */
  readonly routePath: string;
  /** `render`, `route`, `action` or `proxy`. */
  readonly routeType: string;
}

/** Reports an error Next.js caught while handling a request, linked to the request's trace. */
export function reportRequestError(
  error: unknown,
  request: { readonly method: string },
  context: RequestErrorContext,
): void {
  const spanContext = trace.getActiveSpan()?.spanContext();
  const traceIds =
    spanContext !== undefined && isSpanContextValid(spanContext)
      ? { traceId: spanContext.traceId, spanId: spanContext.spanId }
      : {};
  errors.report(error, {
    tags: { route: context.routePath, routeType: context.routeType, method: request.method },
    ...traceIds,
  });
}
