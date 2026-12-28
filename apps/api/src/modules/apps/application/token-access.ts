// Lets requests with an API token into a store (API design §4; ADR-026). Every request asks the
// database, so that a revoked token is refused at once. What this process let in lately is
// remembered for one thing only: to know the client before anything is asked, for its rate limit and
// for counting what it calls (`identify`).
import { API_TOKEN_PATTERN, type Permission } from '@sb/contracts';
import { appError, type Clock, err, ok, type Uuid } from '@sb/core';

import { ExpiringCache } from '../../../runtime/cache/expiring-cache.ts';
import type { ApiTokenRecord, Outcome } from './ports.ts';

const REMEMBERED_MS = 5 * 60 * 1_000;

const TOKEN_REFUSED = appError(
  'unauthenticated',
  'The API token is unknown, expired or revoked, or it is of another store.',
);

export interface TokenAccessDependencies {
  readonly clock: Clock;
  readonly hash: (token: string) => string;
  /** The working token of the store with this hash, in a unit of work of its own. */
  readonly find: (storeId: Uuid, tokenHash: string) => Promise<ApiTokenRecord | null>;
  readonly assertIncluded: (storeId: Uuid) => Outcome<void>;
}

export interface AdmittedToken {
  readonly tokenId: Uuid;
  readonly permissions: ReadonlySet<Permission>;
}

export class ApiTokenAccess {
  readonly #deps: TokenAccessDependencies;
  readonly #known: ExpiringCache<string, Uuid>;

  constructor(deps: TokenAccessDependencies) {
    this.#deps = deps;
    this.#known = new ExpiringCache(deps.clock, REMEMBERED_MS);
  }

  /** The token this process let into the store lately; asks nobody. */
  known(storeId: Uuid, token: string): Uuid | null {
    if (!API_TOKEN_PATTERN.test(token)) return null;
    return this.#known.peek(this.#keyOf(storeId, token)) ?? null;
  }

  /** `unauthenticated` for a token that does not work here, `plan_limit_exceeded` without the plan. */
  async admit(storeId: Uuid, token: string): Outcome<AdmittedToken> {
    if (!API_TOKEN_PATTERN.test(token)) return err(TOKEN_REFUSED);
    const found = await this.#deps.find(storeId, this.#deps.hash(token));
    if (found === null) return err(TOKEN_REFUSED);
    const included = await this.#deps.assertIncluded(storeId);
    if (!included.ok) return included;
    await this.#known.get(this.#keyOf(storeId, token), () => Promise.resolve(found.id));
    return ok({ tokenId: found.id, permissions: new Set(found.permissions) });
  }

  #keyOf(storeId: Uuid, token: string): string {
    return `${storeId}|${this.#deps.hash(token)}`;
  }
}
