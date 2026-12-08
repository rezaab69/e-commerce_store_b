// BullMQ's telemetry (system architecture §10.3; infrastructure §8). A job continues the trace of
// whatever enqueued it: the producer's context travels with the job, and processing the job is one
// consumer span, under which its queries and calls appear. BullMQ also traces its internal
// operations (polling for the next job, lock renewal, stalled-job checks), which would start a new
// trace every few seconds per queue; those run untraced, and so do the Valkey commands they issue.
// BullMQ's metrics come along: jobs completed, failed and retried, and job durations.
import type { Context } from '@opentelemetry/api';
import { suppressTracing } from '@sb/telemetry';
import { type Span, SpanKind, type Telemetry } from 'bullmq';
import { BullMQOtel } from 'bullmq-otel';

const UNTRACED: Span<Context> = Object.freeze({
  setSpanOnContext: (ctx: Context) => suppressTracing(ctx),
  setAttribute: () => undefined,
  setAttributes: () => undefined,
  addEvent: () => undefined,
  recordException: () => undefined,
  end: () => undefined,
});

const TRACED_KINDS: ReadonlySet<SpanKind> = new Set([SpanKind.PRODUCER, SpanKind.CONSUMER]);

let instance: Telemetry<Context> | undefined;

/**
 * The `telemetry` option of every BullMQ queue and worker of the process. It is created on first
 * use, after the preload has started telemetry, so that it finds the process's meter.
 */
export function queueTelemetry(): Telemetry<Context> {
  if (instance !== undefined) return instance;
  const otel = new BullMQOtel({ tracerName: 'bullmq', meterName: 'bullmq', enableMetrics: true });
  instance = {
    contextManager: otel.contextManager,
    ...(otel.meter === undefined ? {} : { meter: otel.meter }),
    tracer: {
      startSpan: (name, options, ctx?: Context) =>
        options !== undefined && TRACED_KINDS.has(options.kind)
          ? otel.tracer.startSpan(name, options, ctx)
          : UNTRACED,
    },
  };
  return instance;
}
