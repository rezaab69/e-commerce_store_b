import type { Exception } from '@opentelemetry/api';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { describe, expect, it } from 'vitest';

import { SafeExceptionProcessor } from './safe-exceptions.ts';

/** What a span exports after `thrown` was recorded on it. */
function recorded(thrown: unknown): unknown[] {
  const exporter = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new SafeExceptionProcessor(), new SimpleSpanProcessor({ exporter })],
  });
  const span = provider.getTracer('test').startSpan('request');
  // As an instrumentation of JavaScript does, whatever the type says.
  span.recordException(thrown as Exception);
  span.end();
  return exporter
    .getFinishedSpans()
    .flatMap(({ events }) => events.map(({ attributes }) => attributes?.['exception.message']));
}

describe('SafeExceptionProcessor', () => {
  it('records what is no error, a symbol above all, instead of throwing', () => {
    expect(recorded(Symbol('<timeout>'))).toEqual(['<timeout>']);
    expect(recorded(Symbol())).toEqual(['symbol']);
    expect(recorded(undefined)).toEqual(['A value that is no error was thrown (undefined)']);
    expect(recorded({ email: 'ana@example.com' })).toEqual([
      'A value that is no error was thrown (object)',
    ]);
  });

  it('leaves errors and texts as they are', () => {
    expect(recorded(new TypeError('no'))).toEqual(['no']);
    expect(recorded('no')).toEqual(['no']);
  });
});
