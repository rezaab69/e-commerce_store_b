// The identifiers that tie log lines to one request or one job (infrastructure §8). They live in
// an AsyncLocalStorage, so every log line written while handling the request carries them,
// whichever service writes it.
import { AsyncLocalStorage } from 'node:async_hooks';

export interface Correlation {
  readonly requestId?: string;
  readonly traceId?: string;
  readonly spanId?: string;
  readonly jobId?: string;
  readonly queue?: string;
}

const storage = new AsyncLocalStorage<Correlation>();
const NONE: Correlation = Object.freeze({});

/** Runs `fn` with `correlation` as the current correlation, including in what it awaits. */
export function runWithCorrelation<T>(correlation: Correlation, fn: () => T): T {
  return storage.run(correlation, fn);
}

/** The correlation of the request or job being handled; empty outside one. */
export function currentCorrelation(): Correlation {
  return storage.getStore() ?? NONE;
}
