// The identifiers that tie log lines, spans and error reports to one request or one job
// (infrastructure §8; NFR-OBS-01). They live in an AsyncLocalStorage, so every log line written
// while handling the request carries them, whichever service writes it. The store and the actor
// become known only once the request is authorized, so they are added to the current record.
import { AsyncLocalStorage } from 'node:async_hooks';

import { trace } from '@opentelemetry/api';

export interface Correlation {
  readonly requestId?: string;
  readonly traceId?: string;
  readonly spanId?: string;
  readonly jobId?: string;
  readonly queue?: string;
  /** The store the request or job acts on (system architecture §7.3, step 5). */
  readonly storeId?: string;
  /** The user, staff member, customer or API client acting (P1). */
  readonly actorId?: string;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const storage = new AsyncLocalStorage<Mutable<Correlation>>();
const NONE: Correlation = Object.freeze({});

/** Runs `fn` with a copy of `correlation` as the current correlation, including in what it awaits. */
export function runWithCorrelation<T>(correlation: Correlation, fn: () => T): T {
  return storage.run({ ...correlation }, fn);
}

/** The correlation of the request or job being handled; empty outside one. */
export function currentCorrelation(): Correlation {
  return storage.getStore() ?? NONE;
}

export interface CorrelationSubject {
  readonly storeId?: string;
  readonly actorId?: string;
}

/**
 * Adds the store and actor to the current request or job: to the log lines that follow, to its
 * error reports, and to its active span (`sb.store.id`, `sb.actor.id`). Outside a request or job it
 * does nothing. The unit of work calls it with the store; the tenant interceptor (P1.3.1) with both.
 */
export function annotateCorrelation(subject: CorrelationSubject): void {
  const current = storage.getStore();
  if (current === undefined) return;
  const span = trace.getActiveSpan();
  if (subject.storeId !== undefined) {
    current.storeId = subject.storeId;
    span?.setAttribute('sb.store.id', subject.storeId);
  }
  if (subject.actorId !== undefined) {
    current.actorId = subject.actorId;
    span?.setAttribute('sb.actor.id', subject.actorId);
  }
}
