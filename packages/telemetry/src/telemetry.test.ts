import { once } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  context,
  diag,
  propagation,
  ROOT_CONTEXT,
  type Span,
  SpanKind,
  SpanStatusCode,
  trace,
  TraceFlags,
} from '@opentelemetry/api';
import {
  AggregationTemporality,
  DataPointType,
  InMemoryMetricExporter,
  PeriodicExportingMetricReader,
  type ResourceMetrics,
} from '@opentelemetry/sdk-metrics';
import { InMemorySpanExporter, type ReadableSpan } from '@opentelemetry/sdk-trace';
import { afterEach, describe, expect, it } from 'vitest';

import type { TelemetrySettings } from './settings.ts';
import { startTelemetry, type Telemetry, type TelemetryOptions } from './telemetry.ts';

const SETTINGS: TelemetrySettings = { TRACE_SAMPLE_RATIO: 1, METRIC_EXPORT_INTERVAL_MS: 60_000 };

interface Harness {
  readonly telemetry: Telemetry;
  readonly spans: () => ReadableSpan[];
  readonly metrics: () => Promise<ResourceMetrics[]>;
}

let running: Telemetry | undefined;

afterEach(async () => {
  await running?.shutdown();
  running = undefined;
});

function start(overrides: Partial<TelemetryOptions> = {}): Harness {
  const spanExporter = new InMemorySpanExporter();
  const metricExporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  const telemetry = startTelemetry({
    service: 'api',
    version: '1.2.3',
    environment: 'test',
    settings: SETTINGS,
    spanExporter,
    exportImmediately: true,
    metricReader: new PeriodicExportingMetricReader({
      exporter: metricExporter,
      exportIntervalMillis: 60_000,
    }),
    ...overrides,
  });
  running = telemetry;
  return {
    telemetry,
    spans: () => spanExporter.getFinishedSpans(),
    metrics: async () => {
      await telemetry.forceFlush();
      return metricExporter.getMetrics();
    },
  };
}

function serverSpan(name: string, attributes: Record<string, string | number>): Span {
  return trace
    .getTracer('test')
    .startSpan(name, { kind: SpanKind.SERVER, attributes }, ROOT_CONTEXT);
}

/** The data points of `http.server.request.duration`, by their attributes. */
async function requestDurations(
  harness: Harness,
): Promise<{ attributes: unknown; count: number }[]> {
  const exported = await harness.metrics();
  const metric = exported
    .at(-1)
    ?.scopeMetrics.flatMap((scope) => scope.metrics)
    .find((candidate) => candidate.descriptor.name === 'http.server.request.duration');
  if (metric?.dataPointType !== DataPointType.HISTOGRAM) return [];
  return metric.dataPoints.map(({ attributes, value }) => ({ attributes, count: value.count }));
}

describe('startTelemetry', () => {
  it('exports spans with the service, version and environment of the process', () => {
    const { spans } = start({ settings: { ...SETTINGS, RELEASE_COMMIT: 'abc1234' } });

    trace.getTracer('test').startSpan('work').end();

    const [span] = spans();
    expect(span?.name).toBe('work');
    expect(span?.resource.attributes).toMatchObject({
      'service.namespace': 'storebuilder',
      'service.name': 'api',
      'service.version': 'abc1234',
      'deployment.environment.name': 'test',
    });
    expect(span?.resource.attributes['service.instance.id']).toEqual(expect.any(String));
  });

  it('continues the trace of a W3C traceparent header and propagates its own', () => {
    const { spans } = start();
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const parent = propagation.extract(ROOT_CONTEXT, {
      traceparent: `00-${traceId}-00f067aa0ba902b7-01`,
    });

    const carrier: Record<string, string> = {};
    const span = trace.getTracer('test').startSpan('handle', {}, parent);
    context.with(trace.setSpan(parent, span), () => {
      propagation.inject(context.active(), carrier);
    });
    span.end();

    expect(spans()[0]?.spanContext().traceId).toBe(traceId);
    expect(carrier.traceparent).toBe(`00-${traceId}-${span.spanContext().spanId}-01`);
  });

  it('records but does not export the traces it does not keep, and still counts them', async () => {
    const harness = start({ settings: { ...SETTINGS, TRACE_SAMPLE_RATIO: 0 } });

    const span = serverSpan('GET /readyz', {
      'http.request.method': 'GET',
      'http.route': '/readyz',
      'http.response.status_code': 200,
    });
    const recording = span.isRecording();
    span.end();

    expect(recording).toBe(true);
    expect(span.spanContext().traceFlags & TraceFlags.SAMPLED).toBe(0);
    expect(harness.spans()).toEqual([]);
    expect(await requestDurations(harness)).toEqual([
      {
        attributes: {
          'http.request.method': 'GET',
          'http.route': '/readyz',
          'http.response.status_code': 200,
        },
        count: 1,
      },
    ]);
  });

  it('redacts query strings before export', () => {
    const { spans } = start();

    serverSpan('GET /reset', {
      'http.request.method': 'GET',
      'url.full': 'https://api.example/auth/v1/reset?token=secret-token',
      'url.query': 'token=secret-token',
    }).end();

    expect(JSON.stringify(spans()[0]?.attributes)).not.toContain('secret-token');
  });

  it('exports to the OTLP endpoint over HTTP', async () => {
    const received: { url: string | undefined; type: string | undefined }[] = [];
    const collector = createServer((request: IncomingMessage, response) => {
      received.push({ url: request.url, type: request.headers['content-type'] });
      request.resume();
      request.on('end', () => response.end());
    });
    collector.listen(0, '127.0.0.1');
    await once(collector, 'listening');
    const { port } = collector.address() as AddressInfo;
    try {
      const telemetry = startTelemetry({
        service: 'api',
        version: '1.2.3',
        environment: 'test',
        settings: { ...SETTINGS, OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${port}` },
      });
      running = telemetry;

      // A request: a span to export, and a data point for the request metric.
      serverSpan('GET /healthz', {
        'http.request.method': 'GET',
        'http.route': '/healthz',
        'http.response.status_code': 200,
      }).end();
      await telemetry.forceFlush();

      expect(received).toEqual(
        expect.arrayContaining([
          { url: '/v1/traces', type: 'application/x-protobuf' },
          { url: '/v1/metrics', type: 'application/x-protobuf' },
        ]),
      );
    } finally {
      collector.close();
    }
  });

  it('reports the SDK’s own warnings and errors', () => {
    const reported: string[] = [];
    start({ onDiagnostic: (level, message) => reported.push(`${level}: ${message}`) });

    diag.warn('export slow', 3);
    diag.error('export failed', new Error('connection refused'), { attempt: 2 });
    // Exports retry every few seconds: the same failure is passed on once a minute.
    diag.error('export failed', new Error('connection refused'), { attempt: 2 });
    diag.info('ignored');

    expect(reported).toEqual([
      'warn: export slow 3',
      'error: export failed connection refused {"attempt":2}',
    ]);
  });

  it('refuses to start twice, and starts again after a shutdown', async () => {
    const first = start();

    expect(() =>
      startTelemetry({ service: 'api', version: '1', environment: 'test', settings: SETTINGS }),
    ).toThrow('Telemetry is already running in this process');

    await first.telemetry.shutdown();
    await first.telemetry.shutdown();
    const second = start();
    trace.getTracer('test').startSpan('after restart').end();
    expect(second.spans().map(({ name }) => name)).toEqual(['after restart']);
  });
});

describe('request metrics', () => {
  it('counts each request once, by method, route and status, and marks server errors', async () => {
    const harness = start();
    const tracer = trace.getTracer('test');

    const request = serverSpan('GET /items/:id', {
      'http.request.method': 'GET',
      'http.route': '/items/:id',
      'http.response.status_code': 503,
    });
    // A nested server span in the same process is not a second request.
    tracer
      .startSpan(
        'inner',
        { kind: SpanKind.SERVER, attributes: { 'http.request.method': 'GET' } },
        trace.setSpan(ROOT_CONTEXT, request),
      )
      .end();
    request.end();
    // Older attribute names, as Next.js writes them.
    serverSpan('GET /healthz', {
      'http.method': 'GET',
      'next.route': '/healthz',
      'http.status_code': 200,
    }).end();
    // Neither an HTTP span nor a server span is a request.
    serverSpan('process sample', { 'messaging.system': 'bullmq' }).end();
    tracer
      .startSpan('client', { kind: SpanKind.CLIENT, attributes: { 'http.method': 'GET' } })
      .end();

    expect(await requestDurations(harness)).toEqual(
      expect.arrayContaining([
        {
          attributes: {
            'http.request.method': 'GET',
            'http.route': '/items/:id',
            'http.response.status_code': 503,
            'error.type': '503',
          },
          count: 1,
        },
        {
          attributes: {
            'http.request.method': 'GET',
            'http.route': '/healthz',
            'http.response.status_code': 200,
          },
          count: 1,
        },
      ]),
    );
    expect(await requestDurations(harness)).toHaveLength(2);
  });

  it('marks a request that ended without a status', async () => {
    const harness = start();
    const span = serverSpan('GET', { 'http.request.method': 'GET' });
    span.setStatus({ code: SpanStatusCode.ERROR });
    span.end();

    expect(await requestDurations(harness)).toEqual([
      { attributes: { 'http.request.method': 'GET', 'error.type': '_OTHER' }, count: 1 },
    ]);
  });
});
