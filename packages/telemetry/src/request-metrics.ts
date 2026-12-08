// Rate, errors and duration per route (infrastructure §8; NFR-OBS-02), derived from the server
// spans of HTTP requests: one histogram, `http.server.request.duration`, whose count is the rate
// and whose `error.type` marks failures. Deriving it from spans makes it the same for every
// server, whoever creates the span: the API's request pipeline or Next.js in the storefront.
//
// The sampler records every span, kept or not, so the metric counts every request even when
// traces are sampled; only kept spans are exported.
import { type Attributes, type Histogram, type Meter, SpanKind } from '@opentelemetry/api';
import type { ReadableSpan, SpanProcessor } from '@opentelemetry/sdk-trace';

/** The boundaries semantic conventions advise for HTTP durations, in seconds. */
const HTTP_SERVER_DURATION_BUCKETS = Object.freeze([
  0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10,
]);

/** The value of the first of `keys` that `attributes` has: current names, then older ones. */
function first(attributes: Attributes, keys: readonly string[]): unknown {
  for (const key of keys) {
    const value = attributes[key];
    if (value !== undefined) return value;
  }
  return undefined;
}

export class RequestMetricsProcessor implements SpanProcessor {
  readonly #duration: Histogram;

  constructor(meter: Meter) {
    this.#duration = meter.createHistogram('http.server.request.duration', {
      unit: 's',
      description: 'Duration of HTTP server requests, by route and status.',
      advice: { explicitBucketBoundaries: [...HTTP_SERVER_DURATION_BUCKETS] },
    });
  }

  onStart(): void {
    // Nothing is known about the request until its span ends.
  }

  onEnd(span: ReadableSpan): void {
    if (span.kind !== SpanKind.SERVER) return;
    // A request is measured once, by its first server span in this process.
    if (span.parentSpanContext !== undefined && span.parentSpanContext.isRemote !== true) return;
    const method = first(span.attributes, ['http.request.method', 'http.method']);
    if (typeof method !== 'string') return;
    const route = first(span.attributes, ['http.route', 'next.route']);
    const status = first(span.attributes, ['http.response.status_code', 'http.status_code']);
    const attributes: Attributes = { 'http.request.method': method };
    // Route templates only: a raw path would carry identifiers and grow without bound.
    if (typeof route === 'string') attributes['http.route'] = route;
    if (typeof status === 'number') {
      attributes['http.response.status_code'] = status;
      if (status >= 500) attributes['error.type'] = String(status);
    } else {
      attributes['error.type'] = '_OTHER';
    }
    const [seconds, nanoseconds] = span.duration;
    this.#duration.record(seconds + nanoseconds / 1e9, attributes);
  }

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}
