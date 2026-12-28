// What API tokens call, counted (P8.1.3, P8.1.4): in memory, and added to the database twice a
// minute, so that no request waits for its own counting. A process that is killed loses at most half
// a minute of counts; one that stops writes them first.
import type { Clock, Uuid } from '@sb/core';

import { dayOf } from './api-tokens.ts';
import type { UsageRow } from './ports.ts';

/** Days × operations of the tokens in use; beyond it, counts are dropped until they can be written. */
const MAX_ROWS = 20_000;

export interface UsageBatch {
  readonly rows: readonly UsageRow[];
  readonly lastUsed: ReadonlyMap<Uuid, Date>;
}

interface StoreCounts {
  readonly rows: Map<string, UsageRow>;
  readonly lastUsed: Map<Uuid, Date>;
}

const later = (a: Date | undefined, b: Date): Date => (a !== undefined && a > b ? a : b);

export class UsageRecorder {
  readonly #clock: Clock;
  readonly #write: (storeId: Uuid, batch: UsageBatch) => Promise<void>;
  readonly #onFailure: (error: unknown) => void;
  #stores = new Map<Uuid, StoreCounts>();
  #size = 0;
  #writing: Promise<void> = Promise.resolve();

  constructor(
    clock: Clock,
    write: (storeId: Uuid, batch: UsageBatch) => Promise<void>,
    onFailure: (error: unknown) => void,
  ) {
    this.#clock = clock;
    this.#write = write;
    this.#onFailure = onFailure;
  }

  record(storeId: Uuid, apiTokenId: Uuid, operationId: string, status: number): void {
    const now = this.#clock.now();
    this.#add(storeId, {
      apiTokenId,
      day: dayOf(now),
      operationId,
      requests: 1,
      refused: status >= 400 && status < 500 && status !== 429 ? 1 : 0,
      rateLimited: status === 429 ? 1 : 0,
      failed: status >= 500 ? 1 : 0,
    });
    // A token that was refused as such, being revoked since, was not used.
    if (status === 401) return;
    const lastUsed = this.#stores.get(storeId)?.lastUsed;
    lastUsed?.set(apiTokenId, later(lastUsed.get(apiTokenId), now));
  }

  /** Writes what was counted; one at a time. What could not be written is counted on. */
  flush(): Promise<void> {
    this.#writing = this.#writing.then(() => this.#flush());
    return this.#writing;
  }

  async #flush(): Promise<void> {
    const stores = this.#stores;
    this.#stores = new Map();
    this.#size = 0;
    for (const [storeId, { rows, lastUsed }] of stores) {
      try {
        await this.#write(storeId, { rows: [...rows.values()], lastUsed });
      } catch (error) {
        this.#onFailure(error);
        for (const row of rows.values()) this.#add(storeId, row);
        const again = this.#stores.get(storeId)?.lastUsed;
        for (const [id, at] of lastUsed) again?.set(id, later(again.get(id), at));
      }
    }
  }

  #add(storeId: Uuid, row: UsageRow): void {
    const key = `${row.apiTokenId}|${row.day}|${row.operationId}`;
    let store = this.#stores.get(storeId);
    const before = store?.rows.get(key);
    if (before === undefined) {
      if (this.#size >= MAX_ROWS) return;
      this.#size += 1;
    }
    if (store === undefined) {
      store = { rows: new Map(), lastUsed: new Map() };
      this.#stores.set(storeId, store);
    }
    store.rows.set(
      key,
      before === undefined
        ? row
        : {
            ...row,
            requests: before.requests + row.requests,
            refused: before.refused + row.refused,
            rateLimited: before.rateLimited + row.rateLimited,
            failed: before.failed + row.failed,
          },
    );
  }
}
