import { type Context, context, ROOT_CONTEXT, SpanKind, trace } from '@opentelemetry/api';
import type { IORedisInstrumentationConfig } from '@opentelemetry/instrumentation-ioredis';
import type { Telemetry } from '@sb/telemetry';
import { SpanKind as QueueSpanKind } from 'bullmq';
import { describe, expect, it } from 'vitest';

import { testTelemetry } from '../../../test/telemetry.ts';
import { loadApiEnv } from '../../env.ts';
import { producerQueueOptions, QUEUE_PREFIX } from '../queue/job.ts';
import { apiInstrumentations, INSTRUMENTED_MODULES } from './instrumentations.ts';
import { processTelemetry, setProcessTelemetry } from './process-telemetry.ts';
import { queueTelemetry } from './queue-telemetry.ts';

describe('queueTelemetry', () => {
  it('is one instance for the process, with a context manager and a meter', () => {
    const telemetry = queueTelemetry();

    expect(queueTelemetry()).toBe(telemetry);
    expect(telemetry.contextManager).toBeDefined();
    expect(telemetry.meter).toBeDefined();
  });

  it('traces producing and consuming jobs', () => {
    testTelemetry().reset();
    const { tracer } = queueTelemetry();

    tracer
      .startSpan('add sample.sample.echo', { kind: QueueSpanKind.PRODUCER }, ROOT_CONTEXT)
      .end();
    tracer.startSpan('process sample', { kind: QueueSpanKind.CONSUMER }, ROOT_CONTEXT).end();

    expect(
      testTelemetry()
        .spans()
        .map(({ name, kind }) => [name, kind]),
    ).toEqual([
      ['add sample.sample.echo', SpanKind.PRODUCER],
      ['process sample', SpanKind.CONSUMER],
    ]);
  });

  it('runs BullMQ’s internal operations untraced, and what they do as well', () => {
    testTelemetry().reset();
    const { tracer } = queueTelemetry();

    const internal = tracer.startSpan('getNextJob sample', { kind: QueueSpanKind.INTERNAL });
    // BullMQ types its tracer's spans loosely; the context is OpenTelemetry's.
    const inside = internal.setSpanOnContext(context.active()) as Context;
    internal.setAttribute('bullmq.queue.name', 'sample');
    internal.setAttributes({ 'bullmq.worker.name': 'w' });
    internal.addEvent('polled');
    internal.recordException(new Error('ignored'));
    internal.end();
    trace.getTracer('test').startSpan('a Valkey command', {}, inside).end();
    tracer.startSpan('no kind').end();

    expect(testTelemetry().spans()).toEqual([]);
  });
});

describe('processTelemetry', () => {
  it('does nothing until the preload sets it, then is the one it set', async () => {
    await expect(processTelemetry().forceFlush()).resolves.toBeUndefined();
    await expect(processTelemetry().shutdown()).resolves.toBeUndefined();

    const started: Telemetry = {
      forceFlush: () => Promise.resolve(),
      shutdown: () => Promise.resolve(),
    };
    setProcessTelemetry(started);

    expect(processTelemetry()).toBe(started);
  });
});

describe('apiInstrumentations', () => {
  it('instruments PostgreSQL, Valkey and fetch, recording Valkey command names only', () => {
    const instrumentations = apiInstrumentations();
    const redis = instrumentations.find(
      ({ instrumentationName }) => instrumentationName === '@opentelemetry/instrumentation-ioredis',
    );
    const serializer = (redis?.getConfig() as IORedisInstrumentationConfig | undefined)
      ?.dbStatementSerializer;

    expect(instrumentations.map(({ instrumentationName }) => instrumentationName)).toEqual([
      '@opentelemetry/instrumentation-pg',
      '@opentelemetry/instrumentation-ioredis',
      '@opentelemetry/instrumentation-undici',
    ]);
    expect(serializer?.('set', ['session:secret', 'value'])).toBe('set');
    expect(INSTRUMENTED_MODULES).toEqual(['pg', 'pg-pool', 'ioredis']);
    for (const instrumentation of instrumentations) instrumentation.disable();
  });
});

describe('producerQueueOptions', () => {
  it('connects to Valkey under the queue prefix, carrying the producer’s trace', () => {
    const env = loadApiEnv({ envFile: 'missing.env', source: { APP_ENV: 'test' } });

    expect(producerQueueOptions(env, 'sb-api-producer')).toEqual({
      connection: {
        url: env.VALKEY_URL,
        connectionName: 'sb-api-producer',
        maxRetriesPerRequest: null,
      },
      prefix: QUEUE_PREFIX,
      telemetry: queueTelemetry(),
    });
  });
});
