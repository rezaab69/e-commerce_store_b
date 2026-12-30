// A store's API tokens (API-004; ADR-026): made, renamed, rotated and revoked by staff who may manage
// apps, in the open unit of work. Nobody gives a token what they may not do themselves.
import {
  API_TOKENS_MAX,
  type ApiTokenPermission,
  type Deprecation,
  PERMISSIONS,
} from '@sb/contracts';
import { appError, err, notFoundError, ok, type Uuid } from '@sb/core';

import type {
  ApiTokenDependencies,
  ApiTokenRecord,
  Outcome,
  TokenManager,
  UsageCounts,
} from './ports.ts';

const HOUR_MS = 60 * 60 * 1_000;
const DAY_MS = 24 * HOUR_MS;

const NOT_FOUND = notFoundError('API token');

const TOO_MANY = appError(
  'conflict',
  `A store has at most ${String(API_TOKENS_MAX)} API tokens. Revoke one first.`,
);

const EXPIRED = appError('conflict', 'This API token has expired. Create a new one.');

/** A token with the secret that is told this once. */
export interface TokenWithSecret {
  readonly token: ApiTokenRecord;
  readonly secret: string;
}

interface OperationUsage extends UsageCounts {
  readonly operationId: string;
  readonly lastUsedOn: string;
  readonly deprecated: Deprecation | null;
}

export interface TokenUsage {
  readonly from: string;
  readonly to: string;
  readonly days: readonly (UsageCounts & { readonly day: string })[];
  readonly operations: readonly OperationUsage[];
}

const NOTHING: UsageCounts = { requests: 0, refused: 0, rateLimited: 0, failed: 0 };

const sum = (a: UsageCounts, b: UsageCounts): UsageCounts => ({
  requests: a.requests + b.requests,
  refused: a.refused + b.refused,
  rateLimited: a.rateLimited + b.rateLimited,
  failed: a.failed + b.failed,
});

/** In the catalog's order and without repeats, as roles are shown. */
const inOrder = (permissions: readonly ApiTokenPermission[]): readonly ApiTokenPermission[] =>
  PERMISSIONS.filter((permission): permission is ApiTokenPermission =>
    permissions.some((given) => given === permission),
  );

/** The day of a moment, in UTC. */
export const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

const hasExpired = ({ expiresAt }: ApiTokenRecord, now: Date): boolean =>
  expiresAt !== null && expiresAt.getTime() <= now.getTime();

/** What tokens are called, the revoked ones included, for what they did. In the open unit of work. */
type NameSource = (ids: readonly Uuid[]) => Promise<ReadonlyMap<Uuid, string>>;

export class ApiTokenNames {
  readonly #sources: readonly NameSource[];

  /** In the open unit of work: the store's API tokens, and its installations of apps. */
  constructor(...sources: readonly NameSource[]) {
    this.#sources = sources;
  }

  async byIds(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>> {
    if (ids.length === 0) return new Map();
    const names = new Map<Uuid, string>();
    for (const source of this.#sources) {
      for (const [id, name] of await source(ids)) names.set(id, name);
    }
    return names;
  }
}

export class ApiTokens {
  readonly #deps: ApiTokenDependencies;
  readonly #deprecations: ReadonlyMap<string, Deprecation>;

  /** `deprecations`: the operations that will go, by `operationId`. */
  constructor(deps: ApiTokenDependencies, deprecations: ReadonlyMap<string, Deprecation>) {
    this.#deps = deps;
    this.#deprecations = deprecations;
  }

  list(): Promise<readonly ApiTokenRecord[]> {
    return this.#deps.tokens().list();
  }

  async create(
    storeId: Uuid,
    manager: TokenManager,
    request: {
      readonly name: string;
      readonly permissions: readonly ApiTokenPermission[];
      readonly expiresInDays: number | null;
    },
  ): Outcome<TokenWithSecret> {
    const { clock, ids, secrets } = this.#deps;
    const included = await this.#deps.assertIncluded(storeId);
    if (!included.ok) return included;
    const allowed = this.#allowed(manager, request.permissions);
    if (!allowed.ok) return allowed;
    const tokens = this.#deps.tokens();
    await tokens.lock();
    if ((await tokens.list()).length >= API_TOKENS_MAX) return err(TOO_MANY);
    const { token: secret, hash } = secrets.create();
    const now = clock.now();
    const token: ApiTokenRecord = {
      id: ids.next(),
      name: request.name,
      permissions: inOrder(request.permissions),
      tokenHash: hash,
      hint: secret.slice(-4),
      previousTokenHash: null,
      previousExpiresAt: null,
      createdBy: manager.userId,
      createdAt: now,
      updatedAt: now,
      lastUsedAt: null,
      expiresAt:
        request.expiresInDays === null
          ? null
          : new Date(now.getTime() + request.expiresInDays * DAY_MS),
    };
    await tokens.insert(token);
    return ok({ token, secret });
  }

  /** What the token has already stays, also when the one who renames it may not do it. */
  async update(
    id: Uuid,
    manager: TokenManager,
    request: {
      readonly name?: string | undefined;
      readonly permissions?: readonly ApiTokenPermission[] | undefined;
    },
  ): Outcome<ApiTokenRecord> {
    const tokens = this.#deps.tokens();
    await tokens.lock();
    const token = await tokens.find(id);
    // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- whether the token exists; compares with no secret
    if (token === null) return err(NOT_FOUND);
    const added = (request.permissions ?? []).filter(
      (permission) => !token.permissions.includes(permission),
    );
    const allowed = this.#allowed(manager, added);
    if (!allowed.ok) return allowed;
    const updated: ApiTokenRecord = {
      ...token,
      name: request.name ?? token.name,
      permissions: inOrder(request.permissions ?? token.permissions),
      updatedAt: this.#deps.clock.now(),
    };
    await tokens.update(updated);
    return ok(updated);
  }

  /** Whoever rotates a token learns its secret, so they must be allowed what it may do. */
  async rotate(id: Uuid, manager: TokenManager, overlapHours: number): Outcome<TokenWithSecret> {
    const { clock, secrets } = this.#deps;
    const tokens = this.#deps.tokens();
    await tokens.lock();
    const token = await tokens.find(id);
    // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- whether the token exists; compares with no secret
    if (token === null) return err(NOT_FOUND);
    const allowed = this.#allowed(manager, token.permissions);
    if (!allowed.ok) return allowed;
    const now = clock.now();
    if (hasExpired(token, now)) return err(EXPIRED);
    const { token: secret, hash } = secrets.create();
    const overlaps = overlapHours > 0;
    const rotated: ApiTokenRecord = {
      ...token,
      tokenHash: hash,
      hint: secret.slice(-4),
      previousTokenHash: overlaps ? token.tokenHash : null,
      previousExpiresAt: overlaps ? new Date(now.getTime() + overlapHours * HOUR_MS) : null,
      updatedAt: now,
    };
    await tokens.update(rotated);
    return ok({ token: rotated, secret });
  }

  /** Answers the name of the token that is gone, for the audit log. */
  async revoke(id: Uuid): Outcome<{ readonly name: string }> {
    const tokens = this.#deps.tokens();
    await tokens.lock();
    const token = await tokens.find(id);
    if (token === null || !(await tokens.revoke(id, this.#deps.clock.now()))) return err(NOT_FOUND);
    return ok({ name: token.name });
  }

  /** The last `days` days, today included. */
  async usage(id: Uuid, days: number): Outcome<TokenUsage> {
    const tokens = this.#deps.tokens();
    if ((await tokens.find(id)) === null) return err(NOT_FOUND);
    const today = this.#deps.clock.now().getTime();
    const period = Array.from({ length: days }, (_, index) =>
      dayOf(new Date(today - (days - 1 - index) * DAY_MS)),
    );
    const from = period[0] ?? dayOf(new Date(today));
    const byDay = new Map<string, UsageCounts>();
    const byOperation = new Map<string, UsageCounts & { readonly lastUsedOn: string }>();
    for (const row of await tokens.usage(id, from)) {
      byDay.set(row.day, sum(byDay.get(row.day) ?? NOTHING, row));
      const before = byOperation.get(row.operationId);
      byOperation.set(row.operationId, {
        ...sum(before ?? NOTHING, row),
        lastUsedOn:
          before !== undefined && before.lastUsedOn > row.day ? before.lastUsedOn : row.day,
      });
    }
    return ok({
      from,
      to: period.at(-1) ?? from,
      days: period.map((day) => ({ day, ...(byDay.get(day) ?? NOTHING) })),
      operations: [...byOperation]
        .map(([operationId, counts]) => ({
          operationId,
          ...counts,
          deprecated: this.#deprecations.get(operationId) ?? null,
        }))
        .toSorted((a, b) => b.requests - a.requests || (a.operationId < b.operationId ? -1 : 1)),
    });
  }

  #allowed(
    { permissions }: TokenManager,
    wanted: readonly ApiTokenPermission[],
  ): Awaited<Outcome<void>> {
    const missing = wanted.find((permission) => !permissions.has(permission));
    return missing === undefined
      ? ok(undefined)
      : err(
          appError('forbidden', 'You cannot give an API token what you may not do yourself.', {
            meta: { permission: missing },
          }),
        );
  }
}
