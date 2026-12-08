// Spans leave the process without query strings and without query parameters (security §6 and
// §10). Query strings carry tokens (password reset, email verification) and search terms; error
// text can carry the parameters of a failed query. Instrumentations of libraries and frameworks
// (Next.js among them) record both, so the exporter itself redacts every span it sends.
import type { Attributes } from '@opentelemetry/api';
import type { ExportResult } from '@opentelemetry/core';
import type { ReadableSpan, SpanExporter, TimedEvent } from '@opentelemetry/sdk-trace';

import { redactQueryParameters } from './safe-error.ts';

export const REDACTED = '[redacted]';

/** Attributes holding a URL or a request target: their query string is replaced. */
const URL_ATTRIBUTES: ReadonlySet<string> = new Set([
  'url.full',
  'url.original',
  'http.url',
  'http.target',
]);
/** Attributes holding only a query string. */
const QUERY_ATTRIBUTES: ReadonlySet<string> = new Set(['url.query']);
/** Attributes holding error text, which may quote the parameters of a failed query. */
const ERROR_TEXT_ATTRIBUTES: ReadonlySet<string> = new Set([
  'exception.message',
  'exception.stacktrace',
]);

const QUERY_STRING = /\?[^#]*/;

function redactValue(key: string, value: unknown): unknown {
  if (typeof value !== 'string') return value;
  if (URL_ATTRIBUTES.has(key)) return value.replace(QUERY_STRING, `?${REDACTED}`);
  if (QUERY_ATTRIBUTES.has(key)) return REDACTED;
  if (ERROR_TEXT_ATTRIBUTES.has(key)) return redactQueryParameters(value);
  return value;
}

/** `attributes` with query strings and query parameters redacted; the same object if none were. */
export function redactAttributes(attributes: Attributes): Attributes {
  let redacted: Attributes | undefined;
  for (const [key, value] of Object.entries(attributes)) {
    const replacement = redactValue(key, value);
    if (replacement !== value) {
      redacted ??= { ...attributes };
      redacted[key] = replacement;
    }
  }
  return redacted ?? attributes;
}

function redactEvent(event: TimedEvent): TimedEvent {
  if (event.attributes === undefined) return event;
  const attributes = redactAttributes(event.attributes);
  return attributes === event.attributes ? event : { ...event, attributes };
}

/** `span` with redacted attributes, events and status; the same span if nothing needed it. */
export function redactSpan(span: ReadableSpan): ReadableSpan {
  const attributes = redactAttributes(span.attributes);
  const events = span.events.map(redactEvent);
  const statusMessage =
    span.status.message === undefined ? undefined : redactQueryParameters(span.status.message);
  if (
    attributes === span.attributes &&
    events.every((event, index) => event === span.events[index]) &&
    statusMessage === span.status.message
  ) {
    return span;
  }
  // A plain copy: the SDK's spans expose some fields as getters, which spreading would drop.
  return {
    name: span.name,
    kind: span.kind,
    spanContext: () => span.spanContext(),
    ...(span.parentSpanContext === undefined ? {} : { parentSpanContext: span.parentSpanContext }),
    startTime: span.startTime,
    endTime: span.endTime,
    status: statusMessage === undefined ? span.status : { ...span.status, message: statusMessage },
    attributes,
    links: span.links,
    events,
    duration: span.duration,
    ended: span.ended,
    resource: span.resource,
    instrumentationScope: span.instrumentationScope,
    droppedAttributesCount: span.droppedAttributesCount,
    droppedEventsCount: span.droppedEventsCount,
    droppedLinksCount: span.droppedLinksCount,
  };
}

/** Wraps the exporter that sends spans out of the process; every span is redacted on the way. */
export class RedactingSpanExporter implements SpanExporter {
  readonly #inner: SpanExporter;

  constructor(inner: SpanExporter) {
    this.#inner = inner;
  }

  export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    this.#inner.export(spans.map(redactSpan), resultCallback);
  }

  shutdown(): Promise<void> {
    return this.#inner.shutdown();
  }

  forceFlush(): Promise<void> {
    return this.#inner.forceFlush?.() ?? Promise.resolve();
  }
}
