// Lets requests with an API token, or with the access token of an app, into a store (API design §4;
// ADR-026, ADR-027). Every request asks the
// database, so that a revoked token is refused at once. What this process let in lately is
// remembered for one thing only: to know the client before anything is asked, for its rate limit and
// for counting what it calls (`identify`).
import {
  API_TOKEN_PATTERN,
  APP_ACCESS_TOKEN_PATTERN,
  type ApiTokenPermission,
} from '@sb/contracts';
import { appError, type Clock, err, ok, type Uuid } from '@sb/core';

import { ExpiringCache } from '../../../runtime/cache/expiring-cache.ts';
import type { AdmittedProgram, ProgramAdmission } from '../../../runtime/tenant/program-access.ts';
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
  /** The app whose working access token has this hash, likewise. */
  readonly findApp: (storeId: Uuid, tokenHash: string) => Promise<AppInStore | null>;
  readonly assertIncluded: (storeId: Uuid) => Outcome<void>;
}

/** An app in the store, with what it may do there. */
export interface AppInStore {
  readonly installationId: Uuid;
  /** `custom` apps need `api.access`, as API tokens do. */
  readonly kind: 'custom' | 'partner';
  readonly permissions: readonly ApiTokenPermission[];
}

const KINDS = { token: API_TOKEN_PATTERN, app: APP_ACCESS_TOKEN_PATTERN } as const;

const isProgramToken = (token: string): boolean =>
  Object.values(KINDS).some((pattern) => pattern.test(token));

/** Who a request is from. The use of API tokens is counted; that of apps is their maker's affair. */
export interface KnownProgram {
  readonly tokenId: Uuid;
  readonly isApp: boolean;
}

export class ApiTokenAccess implements ProgramAdmission {
  readonly #deps: TokenAccessDependencies;
  readonly #known: ExpiringCache<string, KnownProgram>;

  constructor(deps: TokenAccessDependencies) {
    this.#deps = deps;
    this.#known = new ExpiringCache(deps.clock, REMEMBERED_MS);
  }

  /** The token this process let into the store lately; asks nobody. */
  known(storeId: Uuid, token: string): KnownProgram | null {
    if (!isProgramToken(token)) return null;
    return this.#known.peek(this.#keyOf(storeId, token)) ?? null;
  }

  /** `unauthenticated` for a token that does not work here, `plan_limit_exceeded` without the plan. */
  async admit(storeId: Uuid, token: string): Outcome<AdmittedProgram> {
    if (KINDS.app.test(token)) return this.#admitApp(storeId, token);
    if (!KINDS.token.test(token)) return err(TOKEN_REFUSED);
    const found = await this.#deps.find(storeId, this.#deps.hash(token));
    if (found === null) return err(TOKEN_REFUSED);
    const included = await this.#deps.assertIncluded(storeId);
    if (!included.ok) return included;
    await this.#remember(storeId, token, { tokenId: found.id, isApp: false });
    return ok({ tokenId: found.id, permissions: new Set(found.permissions) });
  }

  async #admitApp(storeId: Uuid, token: string): Outcome<AdmittedProgram> {
    const app = await this.#deps.findApp(storeId, this.#deps.hash(token));
    if (app === null) return err(TOKEN_REFUSED);
    if (app.kind === 'custom') {
      const included = await this.#deps.assertIncluded(storeId);
      if (!included.ok) return included;
    }
    await this.#remember(storeId, token, { tokenId: app.installationId, isApp: true });
    return ok({ tokenId: app.installationId, permissions: new Set(app.permissions) });
  }

  async #remember(storeId: Uuid, token: string, program: KnownProgram): Promise<void> {
    await this.#known.get(this.#keyOf(storeId, token), () => Promise.resolve(program));
  }

  #keyOf(storeId: Uuid, token: string): string {
    return `${storeId}|${this.#deps.hash(token)}`;
  }
}
