// Attempt counting in the memory of one process: the fallback while Valkey is unreachable
// (system architecture §15), and the limiter of unit tests. Each process counts on its own, so
// across several processes the limits are looser by that factor; memory stays bounded.
import type { Clock } from '@sb/core';

import type { AttemptLimiter, AttemptSubject, AttemptVerdict } from '../application/ports.ts';
import type { AttemptRule } from '../domain/abuse.ts';

interface Counter {
  count: number;
  /** Epoch milliseconds after which the counter no longer counts. */
  expiresAt: number;
}

export interface InProcessAttemptLimiterOptions {
  /** Counters kept at most; expired ones are dropped first, then the oldest. */
  readonly maxSubjects?: number;
}

export class InProcessAttemptLimiter implements AttemptLimiter {
  readonly #clock: Clock;
  readonly #maxSubjects: number;
  readonly #counters = new Map<string, Counter>();

  constructor(clock: Clock, options: InProcessAttemptLimiterOptions = {}) {
    this.#clock = clock;
    this.#maxSubjects = options.maxSubjects ?? 10_000;
  }

  /** How many counters are held. */
  get size(): number {
    return this.#counters.size;
  }

  hit(subject: AttemptSubject, rule: AttemptRule): Promise<AttemptVerdict> {
    const now = this.#clock.now().getTime();
    const key = keyOf('hits', subject);
    const counter = this.#live(key, now) ?? this.#start(key, now + rule.windowSeconds * 1_000);
    counter.count += 1;
    const allowed = counter.count <= rule.limit;
    return Promise.resolve({
      allowed,
      retryAfterSeconds: allowed ? 0 : Math.ceil((counter.expiresAt - now) / 1_000),
    });
  }

  failures(subject: AttemptSubject): Promise<number> {
    const now = this.#clock.now().getTime();
    return Promise.resolve(this.#live(keyOf('failures', subject), now)?.count ?? 0);
  }

  recordFailure(subject: AttemptSubject, memorySeconds: number): Promise<void> {
    const now = this.#clock.now().getTime();
    const key = keyOf('failures', subject);
    const counter = this.#live(key, now) ?? this.#start(key, now);
    counter.count += 1;
    // Each failure extends the memory, as the Valkey adapter's EXPIRE does.
    counter.expiresAt = now + memorySeconds * 1_000;
    return Promise.resolve();
  }

  clearFailures(subject: AttemptSubject): Promise<void> {
    this.#counters.delete(keyOf('failures', subject));
    return Promise.resolve();
  }

  #live(key: string, now: number): Counter | undefined {
    const counter = this.#counters.get(key);
    if (counter === undefined || counter.expiresAt > now) return counter;
    this.#counters.delete(key);
    return undefined;
  }

  #start(key: string, expiresAt: number): Counter {
    if (this.#counters.size >= this.#maxSubjects) this.#evict(this.#clock.now().getTime());
    const counter = { count: 0, expiresAt };
    this.#counters.set(key, counter);
    return counter;
  }

  #evict(now: number): void {
    for (const [key, counter] of this.#counters) {
      if (counter.expiresAt <= now) this.#counters.delete(key);
    }
    // Maps iterate in insertion order: the first keys are the oldest.
    for (const key of this.#counters.keys()) {
      if (this.#counters.size < this.#maxSubjects) break;
      this.#counters.delete(key);
    }
  }
}

function keyOf(kind: 'hits' | 'failures', subject: AttemptSubject): string {
  return `${kind}:${subject.action}:${subject.scope}:${subject.value}`;
}
