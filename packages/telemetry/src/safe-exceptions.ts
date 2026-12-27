// A trace never ends the process it describes. What a request fails with may be any value: the
// Meilisearch client aborts a request that took too long with a symbol. The SDK's spans put such
// a value into a text, which throws for a symbol, inside a diagnostics channel, where Node.js makes
// it an uncaught exception. Every span gets something it can record instead.
import type { Exception, TimeInput } from '@opentelemetry/api';
import type { Span, SpanProcessor } from '@opentelemetry/sdk-trace';

/** What a span can record of any thrown value. */
export function recordable(thrown: unknown): Exception {
  if (typeof thrown === 'string' && thrown !== '') return thrown;
  if (thrown instanceof Error) return thrown;
  // Not its content, which nobody has checked for personal data.
  return typeof thrown === 'symbol'
    ? (thrown.description ?? 'symbol')
    : `A value that is no error was thrown (${typeof thrown})`;
}

/** Comes before the processors that export. */
export class SafeExceptionProcessor implements SpanProcessor {
  onStart(span: Span): void {
    const record = span.recordException.bind(span);
    Object.assign(span, {
      recordException: (thrown: unknown, time?: TimeInput) => {
        record(recordable(thrown), time);
      },
    });
  }

  onEnd(): void {
    // Nothing: the span is recorded.
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }
}
