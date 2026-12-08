# @sb/telemetry

Server-side observability for the API, the worker and the storefront ([infrastructure §8](../../docs/architecture/08-infrastructure-and-operations.md#8-observability)). Node.js only: the admin never imports it.

| Export | Does |
| --- | --- |
| `startTelemetry` | OpenTelemetry for the process: W3C trace context, traces and metrics, OTLP/HTTP export when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, and the instrumentations it is given |
| `TELEMETRY_ENV_SHAPE` | The settings each app spreads into its environment schema: `OTEL_EXPORTER_OTLP_ENDPOINT`, `TRACE_SAMPLE_RATIO`, `METRIC_EXPORT_INTERVAL_MS`, `ERROR_TRACKING_DSN`, `RELEASE_COMMIT` |
| `createErrorReporter` | Reports unexpected errors to a Sentry-compatible tracker, with release, environment, tags and trace |
| `serializeError` · `toSafeError` | Errors without data values, for log lines and reports |
| `releaseName` | `storebuilder@<commit>`, the release shared by every service built from one commit |

## What it guarantees

- **Traces exist in every environment.** Without an endpoint nothing is exported, but spans are still started, continued from a caller's `traceparent` and propagated, so log lines and outgoing calls carry trace context.
- **Every request is counted.** Every span is recorded; the sampler decides only which are exported. `http.server.request.duration` (rate, errors and duration per route) is derived from server spans, so it counts every request whatever the sampling.
- **No data values leave the process.** Exported spans have their query strings and the parameters of failed queries redacted. Serialized errors keep only an allow-list of fields (codes, constraint, table, the parameterized query), never pg's `detail`, ioredis's command arguments or drizzle-orm's `params`. Error reports collect no request, user, header, cookie or body data.

## Using it

A server process starts telemetry before the modules it instruments are loaded: the API with `node --import ./dist/telemetry.js`, the storefront from Next.js's `instrumentation.ts`. Shut it down last, so buffered spans and metrics are exported:

```ts
const telemetry = startTelemetry({ service: 'api', version, environment, settings: env });
// ...
await telemetry.shutdown();
```

The error reporter is created from the same settings: `createErrorReporter({ dsn: env.ERROR_TRACKING_DSN, service, release: releaseName(env.RELEASE_COMMIT), environment })`.
