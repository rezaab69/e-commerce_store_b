// What visitors chose about being measured (SFR-011; P6.5.1), kept as proof for as long as a claim
// about it could be made. A record names nobody: only a random identifier that the visitor's own
// browser keeps with the choice.
import type { Clock, Uuid } from '@sb/core';

export interface ConsentChoice {
  readonly consentId: Uuid;
  readonly analytics: boolean;
  readonly marketing: boolean;
  readonly region: 'opt_in' | 'opt_out';
  readonly version: number;
}

/** Of the store of the open unit of work. */
export interface ConsentRepository {
  append(choice: ConsentChoice, now: Date): Promise<void>;
  /** Deletes records older than `before`, at most `limit`; answers how many. */
  removeBefore(before: Date, limit: number): Promise<number>;
}

/** Two years: past the choice's own half year, for as long as authorities ask about it. */
const CONSENT_RETENTION_DAYS = 730;
export const CONSENT_CLEANUP_BATCH = 1_000;

const DAY_MS = 24 * 60 * 60 * 1_000;

export class ConsentRecords {
  readonly #deps: { readonly clock: Clock; readonly records: () => ConsentRepository };

  constructor(deps: { readonly clock: Clock; readonly records: () => ConsentRepository }) {
    this.#deps = deps;
  }

  record(choice: ConsentChoice): Promise<void> {
    return this.#deps.records().append(choice, this.#deps.clock.now());
  }

  cleanUp(): Promise<number> {
    const before = this.#deps.clock.now().getTime() - CONSENT_RETENTION_DAYS * DAY_MS;
    return this.#deps.records().removeBefore(new Date(before), CONSENT_CLEANUP_BATCH);
  }
}
