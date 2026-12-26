// The redirect use cases (CNT-004; API design §10.2), in the store's unit of work. A change of any
// kind records one `redirects.changed`, which drops every cached answer about the store's redirects.
import {
  type AppError,
  appError,
  type Clock,
  type IdGenerator,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import {
  csvRows,
  oldAddress,
  REDIRECT_PROBLEMS,
  redirectOf,
  type RedirectPair,
} from '../domain/redirects.ts';

export interface RedirectRecord extends RedirectPair {
  readonly id: Uuid;
  readonly kind: 'auto' | 'manual';
  readonly createdAt: Date;
}

export interface RedirectListQuery {
  /** Rows to fetch: the page and one more. */
  readonly limit: number;
  /** The old address of the last redirect of the previous page. */
  readonly after: string | null;
  readonly search: string | null;
}

export interface RedirectRepository {
  /** By the old address. */
  list(query: RedirectListQuery): Promise<readonly RedirectRecord[]>;
  count(): Promise<number>;
  find(id: Uuid): Promise<RedirectRecord | null>;
  /** Where the old address leads. */
  target(from: string): Promise<string | null>;
  /** `false` when the old address has a redirect already. */
  insert(redirect: RedirectRecord): Promise<boolean>;
  delete(id: Uuid): Promise<boolean>;
  /** Adds them, or gives an old address that has one the new target; how many were there. */
  save(pairs: readonly RedirectPair[], kind: 'auto' | 'manual', now: Date): Promise<number>;
  /**
   * After resources moved: an address that shows something again has no redirect, and what led to
   * an old address leads to the new one.
   */
  follow(moves: readonly RedirectPair[], now: Date): Promise<void>;
}

export interface RedirectDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly redirects: () => RedirectRepository;
  readonly events: { changed(now: Date): Promise<void> };
}

/** As the contracts' limits, which a test compares. */
export const REDIRECT_LIMITS = Object.freeze({ store: 100_000, import: 5_000 });

const TOO_MANY = appError(
  'conflict',
  `A store has at most ${String(REDIRECT_LIMITS.store)} redirects. Delete some first.`,
);

export interface RedirectImportResult {
  readonly created: number;
  readonly updated: number;
  readonly problems: readonly {
    readonly line: number;
    readonly code: string;
    readonly message: string;
  }[];
}

function isHeading(cells: readonly string[]): boolean {
  return /^(?:from|old|redirect from|source)/i.test(cells[0]?.trim() ?? '');
}

export class RedirectUseCases {
  readonly #deps: RedirectDependencies;

  constructor(deps: RedirectDependencies) {
    this.#deps = deps;
  }

  list(query: RedirectListQuery): Promise<readonly RedirectRecord[]> {
    return this.#deps.redirects().list(query);
  }

  async create(from: string, to: string): Promise<Result<RedirectRecord, AppError>> {
    const pair = redirectOf(from, to);
    if (typeof pair === 'string') {
      const path = pair === 'invalid_from' ? 'from' : 'to';
      return {
        ok: false,
        error: validationError([{ path, code: pair, message: REDIRECT_PROBLEMS[pair] }]),
      };
    }
    const repository = this.#deps.redirects();
    if ((await repository.count()) >= REDIRECT_LIMITS.store) return { ok: false, error: TOO_MANY };
    const now = this.#deps.clock.now();
    const redirect: RedirectRecord = {
      ...pair,
      id: this.#deps.ids.next(),
      kind: 'manual',
      createdAt: now,
    };
    if (!(await repository.insert(redirect))) {
      const message = 'This address has a redirect already.';
      return {
        ok: false,
        error: appError('conflict', message, {
          issues: [{ path: 'from', code: 'taken', message }],
        }),
      };
    }
    await this.#deps.events.changed(now);
    return ok(redirect);
  }

  async delete(id: Uuid): Promise<Result<RedirectRecord, AppError>> {
    const repository = this.#deps.redirects();
    const redirect = await repository.find(id);
    if (redirect === null || !(await repository.delete(id))) {
      return { ok: false, error: notFoundError('Redirect') };
    }
    await this.#deps.events.changed(this.#deps.clock.now());
    return ok(redirect);
  }

  /** The rows that can be used; the others are named. The last row of an old address wins. */
  async import(csv: string): Promise<Result<RedirectImportResult, AppError>> {
    const all = csvRows(csv);
    const rows = all[0] !== undefined && isHeading(all[0].cells) ? all.slice(1) : all;
    if (rows.length > REDIRECT_LIMITS.import) {
      const message = `At most ${String(REDIRECT_LIMITS.import)} rows at once.`;
      return { ok: false, error: validationError([{ path: 'csv', code: 'too_many', message }]) };
    }
    const pairs = new Map<string, RedirectPair>();
    const problems: { line: number; code: string; message: string }[] = [];
    for (const { line, cells } of rows) {
      const pair = redirectOf(cells[0] ?? '', cells[1] ?? '');
      if (typeof pair === 'string') {
        problems.push({ line, code: pair, message: REDIRECT_PROBLEMS[pair] });
      } else {
        pairs.set(pair.from, pair);
      }
    }
    const repository = this.#deps.redirects();
    if ((await repository.count()) + pairs.size > REDIRECT_LIMITS.store) {
      return { ok: false, error: TOO_MANY };
    }
    if (pairs.size === 0) return ok({ created: 0, updated: 0, problems });
    const now = this.#deps.clock.now();
    const updated = await repository.save([...pairs.values()], 'manual', now);
    await this.#deps.events.changed(now);
    return ok({ created: pairs.size - updated, updated, problems });
  }

  /** Where an address that shows nothing leads; `null` for none. */
  target(path: string): Promise<string | null> {
    const from = oldAddress(path);
    return from === null ? Promise.resolve(null) : this.#deps.redirects().target(from);
  }
}

/**
 * Keeps old addresses alive when resources get another handle (CNT-004), in the unit of work of that
 * change. Exported by `index.ts` for the catalog.
 */
export class MovedAddresses {
  readonly #deps: RedirectDependencies;

  constructor(deps: RedirectDependencies) {
    this.#deps = deps;
  }

  /** `from` and `to` are paths with their handles as they are, such as `/products/lamp`. */
  async moved(moves: readonly RedirectPair[]): Promise<void> {
    const pairs = moves.flatMap(({ from, to }) => {
      const pair = redirectOf(from, encodeURI(to));
      return typeof pair === 'string' ? [] : [pair];
    });
    if (pairs.length === 0) return;
    const now = this.#deps.clock.now();
    const repository = this.#deps.redirects();
    await repository.follow(pairs, now);
    await repository.save(pairs, 'auto', now);
    await this.#deps.events.changed(now);
  }
}
