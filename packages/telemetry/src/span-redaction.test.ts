import { SpanStatusCode } from '@opentelemetry/api';
import { ExportResultCode } from '@opentelemetry/core';
import {
  InMemorySpanExporter,
  type ReadableSpan,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { describe, expect, it } from 'vitest';

import { REDACTED, RedactingSpanExporter, redactAttributes, redactSpan } from './span-redaction.ts';

const FAILED_QUERY =
  'Failed query: select * from "users" where "email" = $1\nparams: ana@example.com';

/** Spans as the SDK makes them, recorded by a provider that is not registered globally. */
function record(build: (provider: TracerProvider) => void): ReadableSpan[] {
  const exporter = new InMemorySpanExporter();
  const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });
  build(provider);
  return exporter.getFinishedSpans();
}

describe('redactAttributes', () => {
  it('replaces the query string of URLs and request targets', () => {
    expect(
      redactAttributes({
        'url.full': 'https://api.example/auth/v1/reset?token=abc#top',
        'http.url': 'http://api/x?a=1',
        'http.target': '/search?q=ana',
        'url.original': '/p?x=1',
        'url.path': '/search',
      }),
    ).toEqual({
      'url.full': `https://api.example/auth/v1/reset?${REDACTED}#top`,
      'http.url': `http://api/x?${REDACTED}`,
      'http.target': `/search?${REDACTED}`,
      'url.original': `/p?${REDACTED}`,
      'url.path': '/search',
    });
  });

  it('replaces a query attribute and the parameters in error text', () => {
    expect(
      redactAttributes({
        'url.query': 'q=ana',
        'exception.message': FAILED_QUERY,
        'exception.stacktrace': `Error: ${FAILED_QUERY}\n    at handler (file.js:1:1)`,
      }),
    ).toEqual({
      'url.query': REDACTED,
      'exception.message':
        'Failed query: select * from "users" where "email" = $1\nparams: [redacted]',
      'exception.stacktrace':
        'Error: Failed query: select * from "users" where "email" = $1\nparams: [redacted]\n    at handler (file.js:1:1)',
    });
  });

  it('returns the same object when there is nothing to redact', () => {
    const attributes = { 'http.route': '/readyz', 'url.path': '/readyz', count: 2 };

    expect(redactAttributes(attributes)).toBe(attributes);
  });
});

describe('redactSpan', () => {
  it('returns a span that needs nothing redacted unchanged', () => {
    const [span] = record((provider) => {
      provider
        .getTracer('test')
        .startSpan('clean', { attributes: { 'url.path': '/' } })
        .end();
    });
    if (span === undefined) throw new Error('no span');

    expect(redactSpan(span)).toBe(span);
  });

  it('redacts attributes, event attributes and the status message, and keeps the rest', () => {
    const [span] = record((provider) => {
      const parent = provider.getTracer('test').startSpan('parent');
      const child = provider.getTracer('test').startSpan('query', {
        attributes: { 'url.full': 'https://x.example/a?b=c', 'db.system.name': 'postgresql' },
        links: [{ context: parent.spanContext() }],
      });
      child.addEvent('note', { detail: 'kept' });
      child.recordException({ name: 'DrizzleQueryError', message: FAILED_QUERY });
      child.setStatus({ code: SpanStatusCode.ERROR, message: FAILED_QUERY });
      child.end();
      parent.end();
    });
    if (span === undefined) throw new Error('no span');

    const redacted = redactSpan(span);

    expect(JSON.stringify([redacted.attributes, redacted.events, redacted.status])).not.toContain(
      'ana@example.com',
    );
    expect(redacted.attributes).toEqual({
      'url.full': `https://x.example/a?${REDACTED}`,
      'db.system.name': 'postgresql',
    });
    expect(redacted.events[0]).toBe(span.events[0]);
    expect(redacted.status.code).toBe(SpanStatusCode.ERROR);
    expect(redacted.spanContext()).toEqual(span.spanContext());
    expect(redacted).toMatchObject({
      name: 'query',
      kind: span.kind,
      startTime: span.startTime,
      endTime: span.endTime,
      duration: span.duration,
      ended: true,
      links: span.links,
      resource: span.resource,
      instrumentationScope: span.instrumentationScope,
      droppedAttributesCount: 0,
      droppedEventsCount: 0,
      droppedLinksCount: 0,
    });
  });

  it('keeps the parent of a child span', () => {
    const spans = record((provider) => {
      const tracer = provider.getTracer('test');
      tracer.startActiveSpan('parent', (parent) => {
        tracer.startSpan('child', { attributes: { 'url.query': 'q=1' } }).end();
        parent.end();
      });
    });
    const child = spans.find(({ name }) => name === 'child');
    if (child === undefined) throw new Error('no child span');

    expect(redactSpan(child).parentSpanContext).toEqual(child.parentSpanContext);
  });
});

describe('RedactingSpanExporter', () => {
  it('redacts what it exports and passes flushing and shutdown on', async () => {
    const inner = new InMemorySpanExporter();
    const exporter = new RedactingSpanExporter(inner);
    const [span] = record((provider) => {
      provider
        .getTracer('test')
        .startSpan('x', { attributes: { 'url.query': 'q=1' } })
        .end();
    });
    if (span === undefined) throw new Error('no span');

    const result = await new Promise((resolve) => {
      exporter.export([span], resolve);
    });

    expect(result).toEqual({ code: ExportResultCode.SUCCESS });
    expect(inner.getFinishedSpans().map(({ attributes }) => attributes)).toEqual([
      { 'url.query': REDACTED },
    ]);
    await exporter.forceFlush();
    await exporter.shutdown();
    // The inner exporter drops what it holds once it is shut down.
    expect(inner.getFinishedSpans()).toEqual([]);
  });

  it('flushes an exporter that cannot flush', async () => {
    const exporter = new RedactingSpanExporter({
      export: (_spans, done) => {
        done({ code: ExportResultCode.SUCCESS });
      },
      shutdown: () => Promise.resolve(),
    });

    await expect(exporter.forceFlush()).resolves.toBeUndefined();
  });
});
