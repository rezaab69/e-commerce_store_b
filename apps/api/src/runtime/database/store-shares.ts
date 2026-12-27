// Tenant fairness (NFR-SCAL-04; P7.7.2): how many of a process's database connections one store may
// hold at once. A rate limit bounds how often a store is asked, not how much of the process its
// requests take: a store whose requests are slow, or come all at once, would fill the pool, and
// every other store's would wait behind them. Here they wait behind each other alone.
import { appError } from '@sb/core';

import { AppErrorException } from '../http/problem-filter.ts';

/** As long as the pool itself waits for a connection. */
const MAX_WAIT_MS = 5_000;

interface Share {
  held: number;
  /** In the order they came. */
  readonly waiting: Set<() => void>;
}

export class StoreShares {
  readonly #limit: number;
  readonly #maxWaitMs: number;
  /** Only stores that hold a connection now. */
  readonly #shares = new Map<string, Share>();

  constructor(limit: number, maxWaitMs = MAX_WAIT_MS) {
    this.#limit = limit;
    this.#maxWaitMs = maxWaitMs;
  }

  /** Runs `work` once the store has a connection to spare; `429` when that takes too long. */
  async run<T>(storeId: string, work: () => Promise<T>): Promise<T> {
    const share = this.#shares.get(storeId) ?? { held: 0, waiting: new Set() };
    this.#shares.set(storeId, share);
    if (share.held >= this.#limit) await this.#turn(share);
    else share.held += 1;
    try {
      return await work();
    } finally {
      const [next] = share.waiting;
      if (next !== undefined) {
        // Handed on, still held.
        share.waiting.delete(next);
        next();
      } else {
        share.held -= 1;
        if (share.held === 0) this.#shares.delete(storeId);
      }
    }
  }

  #turn(share: Share): Promise<void> {
    return new Promise((resolve, reject) => {
      const go = (): void => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        share.waiting.delete(go);
        reject(
          new AppErrorException(
            appError('rate_limited', 'This store is asked too much at once. Try again shortly.', {
              meta: { retryAfterSeconds: 1 },
            }),
          ),
        );
      }, this.#maxWaitMs);
      share.waiting.add(go);
    });
  }
}
