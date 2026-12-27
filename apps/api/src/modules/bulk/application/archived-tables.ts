// How the records of every module reach the archive of a store (P7.6.2).
import type { Uuid } from '@sb/core';

export interface ArchivedPage {
  /** Each a JSON object. */
  readonly rows: readonly string[];
  /** Where the next page starts; `null` after the last. */
  readonly last: Uuid | null;
}

/** The records of every module, read in the open unit of work. */
export interface ArchivedTables {
  readonly names: readonly string[];
  page(name: string, after: Uuid | null, limit: number): Promise<ArchivedPage>;
}

/** Where the worker's system layer, which alone may read every module's tables, offers them. */
export class StoreArchive {
  #tables: ArchivedTables | null = null;

  readFrom(tables: ArchivedTables): void {
    this.#tables = tables;
  }

  get tables(): ArchivedTables {
    if (this.#tables === null) throw new Error('Nobody offered the tables of the archive');
    return this.#tables;
  }
}
