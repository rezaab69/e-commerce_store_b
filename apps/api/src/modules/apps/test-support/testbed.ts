// The apps module over memory, for its unit tests.
import type { Permission } from '@sb/contracts';
import { appError, createUuidV7Generator, err, manualClock, ok, type Uuid } from '@sb/core';

import type {
  ApiTokenDependencies,
  ApiTokenRecord,
  ApiTokenRepository,
  TokenManager,
  UsageRow,
} from '../application/ports.ts';

export const STORE = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e0f' as Uuid;
export const OWNER = '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid;

class MemoryApiTokens implements ApiTokenRepository {
  readonly records = new Map<Uuid, ApiTokenRecord & { revoked?: true }>();
  readonly used: UsageRow[] = [];

  lock(): Promise<void> {
    return Promise.resolve();
  }

  list(): Promise<readonly ApiTokenRecord[]> {
    return Promise.resolve([...this.records.values()].filter(({ revoked }) => revoked !== true));
  }

  async find(id: Uuid): Promise<ApiTokenRecord | null> {
    return (await this.list()).find((token) => token.id === id) ?? null;
  }

  async working(tokenHash: string, now: Date): Promise<ApiTokenRecord | null> {
    const works = (until: Date | null) => until === null || until > now;
    return (
      (await this.list()).find(
        (token) =>
          works(token.expiresAt) &&
          (token.tokenHash === tokenHash ||
            (token.previousTokenHash === tokenHash && works(token.previousExpiresAt))),
      ) ?? null
    );
  }

  insert(token: ApiTokenRecord): Promise<void> {
    this.records.set(token.id, token);
    return Promise.resolve();
  }

  update(token: ApiTokenRecord): Promise<void> {
    this.records.set(token.id, token);
    return Promise.resolve();
  }

  async revoke(id: Uuid): Promise<boolean> {
    const token = await this.find(id);
    // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- whether the token exists; a test double without secrets
    if (token !== null) this.records.set(id, { ...token, revoked: true });
    return token !== null;
  }

  names(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>> {
    return Promise.resolve(
      new Map(
        [...this.records.values()].flatMap(({ id, name }) =>
          ids.includes(id) ? [[id, name]] : [],
        ),
      ),
    );
  }

  usage(id: Uuid, from: string): Promise<readonly UsageRow[]> {
    return Promise.resolve(this.used.filter((row) => row.apiTokenId === id && row.day >= from));
  }

  addUsage(rows: readonly UsageRow[]): Promise<void> {
    this.used.push(...rows);
    return Promise.resolve();
  }
}

export function managerWith(...permissions: readonly Permission[]): TokenManager {
  return { userId: OWNER, permissions: new Set<Permission>(['apps:manage', ...permissions]) };
}

interface AppsTestbed {
  readonly clock: ReturnType<typeof manualClock>;
  readonly tokens: MemoryApiTokens;
  readonly plan: { included: boolean };
  readonly deps: ApiTokenDependencies;
  readonly hash: (token: string) => string;
}

export function appsTestbed(): AppsTestbed {
  const clock = manualClock('2026-12-28T10:00:00.000Z');
  const tokens = new MemoryApiTokens();
  const plan = { included: true };
  let made = 0;
  const hash = (token: string) => `hash of ${token}`;
  const deps: ApiTokenDependencies = {
    clock,
    ids: createUuidV7Generator(),
    tokens: () => tokens,
    secrets: {
      create: () => {
        made += 1;
        const token = `sbt_${String(made).padStart(43, '0')}`;
        return { token, hash: hash(token) };
      },
      hash,
    },
    assertIncluded: () =>
      Promise.resolve(
        plan.included ? ok(undefined) : err(appError('plan_limit_exceeded', 'Not in the plan.')),
      ),
  };
  return { clock, tokens, plan, deps, hash };
}
