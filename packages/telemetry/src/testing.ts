// Telemetry for tests, started as a process starts it but with spans and metrics kept in memory,
// so that tests run with trace context as production does and can read what was recorded.
// Imported from `@sb/telemetry/testing`; production code never uses it.
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  PeriodicExportingMetricReader,
  type ResourceMetrics,
} from '@opentelemetry/sdk-metrics';
import { InMemorySpanExporter, type ReadableSpan } from '@opentelemetry/sdk-trace';

import { startTelemetry, type Telemetry, type TelemetryOptions } from './telemetry.ts';

export type { ReadableSpan, ResourceMetrics };

export interface TestTelemetry extends Telemetry {
  /** The spans ended so far, as exported (redacted), oldest first. */
  spans(): ReadableSpan[];
  /** Forgets the spans ended so far. */
  reset(): void;
  /** Collects and returns the metrics recorded so far. */
  metrics(): Promise<ResourceMetrics[]>;
}

export function startTestTelemetry(
  options: Pick<TelemetryOptions, 'service' | 'instrumentations'>,
): TestTelemetry {
  const spans = new InMemorySpanExporter();
  const metrics = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  const telemetry = startTelemetry({
    ...options,
    version: '0.0.0',
    environment: 'test',
    settings: { TRACE_SAMPLE_RATIO: 1, METRIC_EXPORT_INTERVAL_MS: 60_000 },
    spanExporter: spans,
    exportImmediately: true,
    metricReader: new PeriodicExportingMetricReader({
      exporter: metrics,
      exportIntervalMillis: 60_000,
    }),
  });
  return {
    ...telemetry,
    spans: () => spans.getFinishedSpans(),
    reset: () => {
      spans.reset();
    },
    metrics: async () => {
      await telemetry.forceFlush();
      return metrics.getMetrics();
    },
  };
}
