// OpenTelemetry for a server process (infrastructure §8; NFR-OBS-01): W3C trace context, traces
// and metrics, exported over OTLP/HTTP when an endpoint is configured. Without one, traces are
// still started, continued and propagated, so log lines and outgoing calls carry trace context in
// every environment; nothing leaves the process.
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import {
  context,
  diag,
  type DiagLogger,
  DiagLogLevel,
  metrics,
  propagation,
  trace,
} from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { type Instrumentation, registerInstrumentations } from '@opentelemetry/instrumentation';
import { defaultResource, resourceFromAttributes } from '@opentelemetry/resources';
import {
  MeterProvider,
  type MetricReader,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import {
  BatchSpanProcessor,
  createAlwaysRecordSampler,
  ParentBasedSampler,
  SimpleSpanProcessor,
  type SpanExporter,
  type SpanProcessor,
  TraceIdRatioBasedSampler,
  TracerProvider,
} from '@opentelemetry/sdk-trace';

import { RequestMetricsProcessor } from './request-metrics.ts';
import { SafeExceptionProcessor } from './safe-exceptions.ts';
import type { TelemetrySettings } from './settings.ts';
import { RedactingSpanExporter } from './span-redaction.ts';

/** The instrumentation scope of the spans and metrics this package creates. */
export const TELEMETRY_SCOPE = '@sb/telemetry';

export type DiagnosticLevel = 'warn' | 'error';

export interface TelemetryOptions {
  /** `service.name`: `api`, `worker` or `storefront`. */
  readonly service: string;
  /** The package version; the release commit takes its place when the pipeline sets one. */
  readonly version: string;
  /** `APP_ENV`. */
  readonly environment: string;
  readonly settings: TelemetrySettings;
  /** Library instrumentations to enable, such as pg's. */
  readonly instrumentations?: readonly Instrumentation[];
  /** Replaces the OTLP span exporter, for tests. Spans are redacted on the way all the same. */
  readonly spanExporter?: SpanExporter;
  /** Exports each span when it ends instead of in batches, for tests. */
  readonly exportImmediately?: boolean;
  /** Replaces the OTLP metric reader, for tests. */
  readonly metricReader?: MetricReader;
  /** Receives the SDK's own warnings and errors, such as a failed export. */
  readonly onDiagnostic?: (level: DiagnosticLevel, message: string) => void;
}

export interface Telemetry {
  /** Exports what is buffered: before a short-lived process exits, and in tests. */
  forceFlush(): Promise<void>;
  /** Exports what is buffered and stops; the last step of a graceful shutdown. */
  shutdown(): Promise<void>;
}

function signalUrl(endpoint: string, signal: 'traces' | 'metrics'): string {
  return new URL(`v1/${signal}`, endpoint.endsWith('/') ? endpoint : `${endpoint}/`).href;
}

/** An identical diagnostic is passed on at most once in this interval: exports retry often. */
const DIAGNOSTIC_REPEAT_INTERVAL_MS = 60_000;
const MAX_REMEMBERED_DIAGNOSTICS = 100;

function diagnostics(onDiagnostic: TelemetryOptions['onDiagnostic']): DiagLogger {
  const lastPassedOn = new Map<string, number>();
  const report =
    (level: DiagnosticLevel) =>
    (message: string, ...args: unknown[]): void => {
      const text = [message, ...args.map(describe)].join(' ');
      const now = performance.now();
      const last = lastPassedOn.get(text);
      if (last !== undefined && now - last < DIAGNOSTIC_REPEAT_INTERVAL_MS) return;
      if (lastPassedOn.size >= MAX_REMEMBERED_DIAGNOSTICS) lastPassedOn.clear();
      lastPassedOn.set(text, now);
      onDiagnostic?.(level, text);
    };
  const ignore = (): void => undefined;
  return {
    error: report('error'),
    warn: report('warn'),
    info: ignore,
    debug: ignore,
    verbose: ignore,
  };
}

function describe(value: unknown): string {
  if (value instanceof Error) return value.message;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/**
 * Starts telemetry for the process and registers it globally, where instrumentations and
 * `@opentelemetry/api` find it. Call it once, before the modules it instruments are loaded.
 *
 * @throws {Error} when telemetry is already running in this process.
 */
export function startTelemetry(options: TelemetryOptions): Telemetry {
  const { settings } = options;
  const endpoint = settings.OTEL_EXPORTER_OTLP_ENDPOINT;
  const resource = defaultResource().merge(
    resourceFromAttributes({
      'service.namespace': 'storebuilder',
      'service.name': options.service,
      'service.version': settings.RELEASE_COMMIT ?? options.version,
      'service.instance.id': randomUUID(),
      'deployment.environment.name': options.environment,
    }),
  );

  const readers: MetricReader[] = [];
  if (options.metricReader !== undefined) readers.push(options.metricReader);
  else if (endpoint !== undefined) {
    readers.push(
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter({ url: signalUrl(endpoint, 'metrics') }),
        exportIntervalMillis: settings.METRIC_EXPORT_INTERVAL_MS,
      }),
    );
  }
  const meterProvider = new MeterProvider({ resource, readers });

  const exporter =
    options.spanExporter ??
    (endpoint === undefined
      ? undefined
      : new OTLPTraceExporter({ url: signalUrl(endpoint, 'traces') }));
  const spanProcessors: SpanProcessor[] = [
    new SafeExceptionProcessor(),
    new RequestMetricsProcessor(meterProvider.getMeter(TELEMETRY_SCOPE)),
  ];
  if (exporter !== undefined) {
    const redacting = new RedactingSpanExporter(exporter);
    spanProcessors.push(
      options.exportImmediately === true
        ? new SimpleSpanProcessor({ exporter: redacting })
        : new BatchSpanProcessor({ exporter: redacting }),
    );
  }
  const tracerProvider = new TracerProvider({
    resource,
    // Every span is recorded, so span-derived metrics count every request; only the sampled
    // ones are exported. A caller's sampling decision is followed.
    sampler: createAlwaysRecordSampler(
      new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(settings.TRACE_SAMPLE_RATIO) }),
    ),
    spanProcessors,
  });

  diag.setLogger(diagnostics(options.onDiagnostic), {
    logLevel: DiagLogLevel.WARN,
    suppressOverrideMessage: true,
  });
  const contextManager = new AsyncLocalStorageContextManager().enable();
  if (!context.setGlobalContextManager(contextManager)) {
    contextManager.disable();
    throw new Error('Telemetry is already running in this process');
  }
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(tracerProvider);
  metrics.setGlobalMeterProvider(meterProvider);
  const disableInstrumentations = registerInstrumentations({
    instrumentations: [...(options.instrumentations ?? [])],
    tracerProvider,
    meterProvider,
  });

  let stopped: Promise<void> | undefined;
  return {
    forceFlush: async () => {
      await Promise.all([tracerProvider.forceFlush(), meterProvider.forceFlush()]);
    },
    shutdown: () => {
      stopped ??= (async () => {
        disableInstrumentations();
        await Promise.allSettled([tracerProvider.shutdown(), meterProvider.shutdown()]);
        trace.disable();
        metrics.disable();
        propagation.disable();
        context.disable();
        diag.disable();
      })();
      return stopped;
    },
  };
}
