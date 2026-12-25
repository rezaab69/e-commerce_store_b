// A store's own domains (DOM-002 to DOM-004; P5.7.2 to P5.7.4): a merchant adds a hostname and gets
// the DNS records to create, the worker looks for them (`domain-checks.ts`), and a domain that is
// verified and has its certificate can become the primary one, which every other hostname of the
// store redirects to. Everything here runs in the store's unit of work.
import {
  appError,
  type AppError,
  type Clock,
  err,
  type IdGenerator,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import { type ConnectionState, toBeChecked } from '../domain/connection.ts';
import { connectableHostname, type HostnameRules, hostnameTaken } from '../domain/hostname.ts';

/** The most domains of one store, beside its free address. */
export const CUSTOM_DOMAINS_MAX = 20;

export interface StoreDomain extends ConnectionState {
  readonly id: Uuid;
  readonly storeId: Uuid;
  readonly hostname: string;
  readonly kind: 'platform' | 'custom';
  /** What the TXT record holds; `null` for the free address, which needs none. */
  readonly token: string | null;
  readonly lastCheckedAt: Date | null;
  readonly createdAt: Date;
}

/** The domains of the current unit's store. */
export interface DomainStore {
  /** The free address first, then in the order they were added. */
  list(): Promise<readonly StoreDomain[]>;
  /** One, locked until the unit ends. */
  lock(id: Uuid): Promise<StoreDomain | null>;
  /** `false` when the store has the hostname already. */
  insert(domain: StoreDomain): Promise<boolean>;
  /** Writes the domain's state. */
  save(domain: StoreDomain, now: Date): Promise<void>;
  delete(id: Uuid): Promise<void>;
  /** Whether another store is verified at `hostname`. */
  verifiedElsewhere(hostname: string): Promise<boolean>;
}

export interface DomainEvents {
  verified(domain: StoreDomain, now: Date): Promise<void>;
  removed(domain: StoreDomain, now: Date): Promise<void>;
  primaryChanged(domain: StoreDomain, now: Date): Promise<void>;
}

export interface CustomDomainDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly domains: DomainStore;
  readonly events: DomainEvents;
  readonly rules: HostnameRules;
  /** Whether the store's plan includes its own domains (`domains.custom`). */
  readonly allowed: () => Promise<boolean>;
  /** A secret no one can guess, for the TXT record. */
  readonly createToken: () => string;
  /** Has the worker look at what is due, once the unit has committed. */
  readonly checkSoon: () => Promise<void>;
}

export class CustomDomains {
  readonly #deps: CustomDomainDependencies;

  constructor(dependencies: CustomDomainDependencies) {
    this.#deps = dependencies;
  }

  list(): Promise<readonly StoreDomain[]> {
    return this.#deps.domains.list();
  }

  async get(id: Uuid): Promise<Result<StoreDomain, AppError>> {
    const found = (await this.#deps.domains.list()).find((domain) => domain.id === id);
    return found === undefined ? err(notFoundError('Domain')) : ok(found);
  }

  async add(storeId: Uuid, input: string): Promise<Result<StoreDomain, AppError>> {
    const { clock, ids, domains, rules, allowed, createToken, checkSoon } = this.#deps;
    if (!(await allowed())) {
      return err(
        appError('plan_limit_exceeded', 'Your plan does not include your own domain.', {
          meta: { entitlement: 'domains.custom' },
        }),
      );
    }
    const hostname = connectableHostname(input, rules);
    if (!hostname.ok) return hostname;
    const existing = await domains.list();
    if (existing.filter(({ kind }) => kind === 'custom').length >= CUSTOM_DOMAINS_MAX) {
      return err(
        appError('conflict', `A store has at most ${String(CUSTOM_DOMAINS_MAX)} domains.`),
      );
    }
    if (await domains.verifiedElsewhere(hostname.value)) return err(hostnameTaken());
    const now = clock.now();
    const domain: StoreDomain = {
      ...toBeChecked(now),
      id: ids.next(),
      storeId,
      hostname: hostname.value,
      kind: 'custom',
      token: createToken(),
      lastCheckedAt: null,
      createdAt: now,
    };
    if (!(await domains.insert(domain))) {
      return err(
        appError('conflict', 'This store has this domain already.', {
          issues: [{ path: 'hostname', code: 'exists', message: 'Added to this store already.' }],
        }),
      );
    }
    await checkSoon();
    return ok(domain);
  }

  /** Looks at the domain's records again now; one that was given up starts over. */
  async check(id: Uuid): Promise<Result<StoreDomain, AppError>> {
    const { clock, domains, checkSoon } = this.#deps;
    const found = await this.#custom(id);
    if (!found.ok) return found;
    const now = clock.now();
    const domain: StoreDomain =
      found.value.verification === 'failed'
        ? { ...found.value, ...toBeChecked(now) }
        : { ...found.value, nextCheckAt: now };
    await domains.save(domain, now);
    await checkSoon();
    return ok(domain);
  }

  /** Makes a domain the one the store is served at; the others redirect to it. */
  async makePrimary(id: Uuid): Promise<Result<StoreDomain, AppError>> {
    const { domains } = this.#deps;
    const domain = await domains.lock(id);
    if (domain === null) return err(notFoundError('Domain'));
    if (domain.verification !== 'verified' || domain.certificate !== 'active') {
      return err(
        appError(
          'conflict',
          'The domain is not ready: it must be verified and have a certificate.',
        ),
      );
    }
    return ok(domain.isPrimary ? domain : await this.#setPrimary(domain));
  }

  async remove(id: Uuid): Promise<Result<StoreDomain, AppError>> {
    const found = await this.#custom(id);
    if (!found.ok) return found;
    await this.#release(found.value);
    return found;
  }

  /** Removes every domain of its own from a store that closed (DOM-004). */
  async releaseAll(): Promise<number> {
    const custom = (await this.#deps.domains.list()).filter(({ kind }) => kind === 'custom');
    for (const domain of custom) await this.#release(domain);
    return custom.length;
  }

  /** Serves the store at its free address again; for a primary domain that can no longer be. */
  async fallBack(): Promise<void> {
    const free = (await this.#deps.domains.list()).find(({ kind }) => kind === 'platform');
    if (free !== undefined && !free.isPrimary) await this.#setPrimary(free);
  }

  async #release(domain: StoreDomain): Promise<void> {
    const { clock, domains, events } = this.#deps;
    if (domain.isPrimary) await this.fallBack();
    await domains.delete(domain.id);
    if (domain.verification === 'verified') await events.removed(domain, clock.now());
  }

  async #setPrimary(domain: StoreDomain): Promise<StoreDomain> {
    const { clock, domains, events } = this.#deps;
    const now = clock.now();
    // One primary per store: the old one steps back first.
    for (const other of await domains.list()) {
      if (other.isPrimary && other.id !== domain.id) {
        await domains.save({ ...other, isPrimary: false }, now);
      }
    }
    const primary = { ...domain, isPrimary: true };
    await domains.save(primary, now);
    await events.primaryChanged(primary, now);
    return primary;
  }

  async #custom(id: Uuid): Promise<Result<StoreDomain, AppError>> {
    const found = await this.#deps.domains.lock(id);
    if (found === null) return err(notFoundError('Domain'));
    return found.kind === 'custom'
      ? ok(found)
      : err(appError('conflict', 'The free address of a store always stays.'));
  }
}
