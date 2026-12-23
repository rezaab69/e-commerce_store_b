// Which providers answer (commerce flows §12): a circuit breaker per provider and mode. After a few
// calls in a row without an answer, shoppers are not offered its method for a while; then it is
// offered again, and the next call decides. Known to this process alone: each one learns within a
// few calls, and nothing depends on their agreeing.
import type { Clock } from '@sb/core';

import type { PaymentMode } from '../domain/method.ts';

/** Calls in a row without an answer until the provider counts as away. */
export const FAILURES_UNTIL_AWAY = 3;
/** How long it is not offered before it is tried again. */
export const AWAY_MS = 30_000;

interface ProviderAccountKind {
  readonly provider: string;
  readonly mode: PaymentMode;
}

export class ProviderHealth {
  readonly #clock: Clock;
  readonly #failures = new Map<string, { readonly count: number; readonly lastAt: number }>();

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  /** A refusal is an answer too. */
  report(of: ProviderAccountKind, answered: boolean): void {
    const key = keyOf(of);
    if (answered) {
      this.#failures.delete(key);
      return;
    }
    const count = (this.#failures.get(key)?.count ?? 0) + 1;
    this.#failures.set(key, { count, lastAt: this.#clock.now().getTime() });
  }

  isAway(of: ProviderAccountKind): boolean {
    const failures = this.#failures.get(keyOf(of));
    return (
      failures !== undefined &&
      failures.count >= FAILURES_UNTIL_AWAY &&
      this.#clock.now().getTime() < failures.lastAt + AWAY_MS
    );
  }
}

function keyOf({ provider, mode }: ProviderAccountKind): string {
  return `${provider}/${mode}`;
}
