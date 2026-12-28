// What the apps module stores and asks of others (P8-WP1; ADR-026).
import type { ApiTokenPermission, Permission } from '@sb/contracts';
import type { AppError, Clock, IdGenerator, Result, Uuid } from '@sb/core';

export type Outcome<T> = Promise<Result<T, AppError>>;

export interface ApiTokenRecord {
  readonly id: Uuid;
  readonly name: string;
  readonly permissions: readonly ApiTokenPermission[];
  /** SHA-256 of the secret. */
  readonly tokenHash: string;
  readonly hint: string;
  readonly previousTokenHash: string | null;
  readonly previousExpiresAt: Date | null;
  readonly createdBy: Uuid;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly lastUsedAt: Date | null;
  readonly expiresAt: Date | null;
}

/** What a token was answered, by kind. */
export interface UsageCounts {
  readonly requests: number;
  readonly refused: number;
  readonly rateLimited: number;
  readonly failed: number;
}

export interface UsageRow extends UsageCounts {
  readonly apiTokenId: Uuid;
  /** `2027-01-15`, in UTC. */
  readonly day: string;
  readonly operationId: string;
}

/** The tokens of the open unit's store that nobody revoked. */
export interface ApiTokenRepository {
  /** Holds back other changes to the store's tokens until the unit ends, so that they are counted. */
  lock(): Promise<void>;
  /** Oldest first. */
  list(): Promise<readonly ApiTokenRecord[]>;
  find(id: Uuid): Promise<ApiTokenRecord | null>;
  /** The token whose secret, or whose secret before the last rotation, has the hash and works now. */
  working(tokenHash: string, now: Date): Promise<ApiTokenRecord | null>;
  insert(token: ApiTokenRecord): Promise<void>;
  update(token: ApiTokenRecord): Promise<void>;
  /** Whether there was one to revoke. */
  revoke(id: Uuid, now: Date): Promise<boolean>;
  /** The names of tokens, the revoked ones included. */
  names(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>>;
  usage(id: Uuid, from: string): Promise<readonly UsageRow[]>;
  /** Adds to what is counted already, and moves the last use of each token forward. */
  addUsage(rows: readonly UsageRow[], lastUsed: ReadonlyMap<Uuid, Date>): Promise<void>;
}

/** The person who changes a token. */
export interface TokenManager {
  readonly userId: Uuid;
  readonly permissions: ReadonlySet<Permission>;
}

export interface ApiTokenDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** The repository of the open unit's store. */
  readonly tokens: () => ApiTokenRepository;
  readonly secrets: {
    create(): { readonly token: string; readonly hash: string };
    hash(token: string): string;
  };
  /** `plan_limit_exceeded` when the store's plan has no `api.access`. */
  readonly assertIncluded: (storeId: Uuid) => Outcome<void>;
}
