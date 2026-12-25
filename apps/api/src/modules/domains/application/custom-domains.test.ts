import { AsyncLocalStorage } from 'node:async_hooks';

import { createUuidV7Generator, type Uuid } from '@sb/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DAY_MS, GRACE_MS } from '../domain/connection.ts';
import { CUSTOM_DOMAINS_MAX, CustomDomains, type StoreDomain } from './custom-domains.ts';
import { DomainChecks } from './domain-checks.ts';
import type { DomainProvider } from './domain-provider.ts';

const ids = createUuidV7Generator();
const STORE = ids.next();
const OTHER = ids.next();
const START = new Date('2026-12-24T12:00:00.000Z');

/** Two stores' domains in memory, with DNS and the edge as each test says. */
function testbed() {
  let now = START;
  let current: Uuid = STORE;
  const scope = new AsyncLocalStorage<Uuid>();
  const currentStore = () => scope.getStore() ?? current;
  let rows: StoreDomain[] = [STORE, OTHER].map((storeId, index) => ({
    id: ids.next(),
    storeId,
    hostname: `store-${String(index)}.shops.net`,
    kind: 'platform',
    token: null,
    isPrimary: true,
    verification: 'verified',
    certificate: 'active',
    problem: null,
    failingSince: null,
    verifiedAt: START,
    nextCheckAt: null,
    lastCheckedAt: null,
    createdAt: START,
  }));
  const events: string[] = [];
  const record = (type: string) => (domain: StoreDomain) => {
    events.push(`${type} ${domain.hostname}`);
    return Promise.resolve();
  };
  const own = () => rows.filter(({ storeId }) => storeId === currentStore());
  const clock = { now: () => now };
  const allowed = vi.fn(() => Promise.resolve(true));
  const provider = {
    edge: vi.fn(),
    ownership: vi.fn<DomainProvider['ownership']>(() => Promise.resolve('proven')),
    inspect: vi.fn<DomainProvider['inspect']>(() =>
      Promise.resolve({ routed: true, certificate: 'active' }),
    ),
  };
  const domains = {
    list: () => Promise.resolve(own()),
    lock: (id: Uuid) => Promise.resolve(own().find((row) => row.id === id) ?? null),
    insert: (domain: StoreDomain) => {
      if (own().some(({ hostname }) => hostname === domain.hostname)) return Promise.resolve(false);
      rows.push(domain);
      return Promise.resolve(true);
    },
    save: (domain: StoreDomain) => {
      rows = rows.map((row) => (row.id === domain.id ? domain : row));
      return Promise.resolve();
    },
    delete: (id: Uuid) => {
      rows = rows.filter((row) => row.id !== id);
      return Promise.resolve();
    },
    verifiedElsewhere: (hostname: string) =>
      Promise.resolve(
        rows.some(
          (row) =>
            row.hostname === hostname &&
            row.storeId !== currentStore() &&
            row.verification === 'verified',
        ),
      ),
  };
  const eventSink = {
    verified: record('verified'),
    removed: record('removed'),
    primaryChanged: record('primary'),
  };
  const custom = new CustomDomains({
    clock,
    ids,
    domains,
    events: eventSink,
    rules: { platformDomains: ['shops.net'], blocked: [], allowLocalhost: false },
    allowed,
    createToken: () => 'secret',
    checkSoon: () => Promise.resolve(),
  });
  const onFailure = vi.fn();
  const checks = new DomainChecks({
    clock,
    due: {
      claim: (at) =>
        Promise.resolve(
          rows
            .filter(({ nextCheckAt }) => nextCheckAt !== null && nextCheckAt <= at)
            .map((row) => ({ ...row, token: row.token ?? '' })),
        ),
    },
    provider,
    // Several stores' domains are looked at at once, each in its own scope.
    inStore: (storeId, fn) => scope.run(storeId, fn),
    domains,
    events: eventSink,
    custom,
    onFailure,
  });
  return {
    custom,
    checks,
    provider,
    allowed,
    events,
    onFailure,
    as: (storeId: Uuid) => {
      current = storeId;
    },
    after: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
    primary: () => own().find(({ isPrimary }) => isPrimary)?.hostname,
    of: (hostname: string) => own().find((row) => row.hostname === hostname),
  };
}

let bed: ReturnType<typeof testbed>;
beforeEach(() => {
  bed = testbed();
});

async function connected(hostname: string): Promise<StoreDomain> {
  const added = await bed.custom.add(STORE, hostname);
  if (!added.ok) throw new Error(added.error.message);
  await bed.checks.run();
  return added.value;
}

const codeOf = async (result: ReturnType<CustomDomains['add']>) => {
  const answer = await result;
  return answer.ok ? null : (answer.error.issues[0]?.code ?? answer.error.code);
};

describe('a store’s own domains (DOM-002, DOM-003)', () => {
  it('are verified, made primary, and the others lead to it', async () => {
    const { id } = await connected('https://www.brand.com/');
    expect(bed.provider.ownership).toHaveBeenCalledWith('www.brand.com', 'secret');
    expect(bed.of('www.brand.com')).toMatchObject({ verification: 'verified', isPrimary: false });
    expect((await bed.custom.makePrimary(id)).ok).toBe(true);
    // Again changes nothing.
    await bed.custom.makePrimary(id);
    expect(bed.primary()).toBe('www.brand.com');
    expect(bed.events).toEqual(['verified www.brand.com', 'primary www.brand.com']);
  });

  it('cannot be primary before they are ready', async () => {
    bed.provider.inspect.mockResolvedValue({ routed: false, certificate: 'pending' });
    const { id } = await connected('www.brand.com');
    expect(await bed.custom.makePrimary(id)).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    expect(await bed.custom.makePrimary(ids.next())).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });

  it('need the plan, a hostname that may be connected, and room', async () => {
    bed.allowed.mockResolvedValueOnce(false);
    expect(await codeOf(bed.custom.add(STORE, 'www.brand.com'))).toBe('plan_limit_exceeded');
    expect(await codeOf(bed.custom.add(STORE, 'x.shops.net'))).toBe('hostname_not_allowed');
    await connected('www.brand.com');
    expect(await codeOf(bed.custom.add(STORE, 'www.brand.com'))).toBe('exists');
    for (let index = 1; index < CUSTOM_DOMAINS_MAX; index += 1) {
      await bed.custom.add(STORE, `s${String(index)}.brand.com`);
    }
    expect(await codeOf(bed.custom.add(STORE, 'more.brand.com'))).toBe('conflict');
  });

  it('are removed, and the free address, which stays, takes over', async () => {
    const { id } = await connected('www.brand.com');
    await bed.custom.makePrimary(id);
    expect((await bed.custom.remove(id)).ok).toBe(true);
    expect(bed.primary()).toBe('store-0.shops.net');
    expect(bed.events.slice(2)).toEqual(['primary store-0.shops.net', 'removed www.brand.com']);
    const free = bed.of('store-0.shops.net');
    expect(await bed.custom.remove(free?.id ?? id)).toMatchObject({ error: { code: 'conflict' } });
    expect(await bed.custom.get(id)).toMatchObject({ error: { code: 'not_found' } });
  });
});

describe('the safeguards (DOM-004)', () => {
  it('refuse a hostname verified by another store, also when both asked first', async () => {
    bed.provider.ownership.mockResolvedValue('missing');
    await connected('www.brand.com');
    bed.as(OTHER);
    // Asked for by a store that proved nothing, it is still free.
    expect((await bed.custom.add(OTHER, 'www.brand.com')).ok).toBe(true);
    // The first store proves it while the other’s record is not there yet.
    bed.after(DAY_MS);
    bed.provider.ownership.mockResolvedValueOnce('proven');
    await bed.checks.run();
    bed.after(DAY_MS);
    bed.provider.ownership.mockResolvedValue('proven');
    await bed.checks.run();
    expect(bed.of('www.brand.com')).toMatchObject({ verification: 'failed', problem: 'taken' });
    const mine = bed.of('www.brand.com');
    await bed.custom.remove(mine?.id ?? STORE);
    expect(await codeOf(bed.custom.add(OTHER, 'www.brand.com'))).toBe('taken');
  });

  it('do not ask the edge for a name whose owner is not proven', async () => {
    bed.provider.ownership.mockResolvedValue('mismatch');
    await connected('www.brand.com');
    expect(bed.provider.inspect).not.toHaveBeenCalled();
  });

  it('release a domain whose proof is gone, and one can ask for it again', async () => {
    const { id } = await connected('www.brand.com');
    await bed.custom.makePrimary(id);
    bed.provider.ownership.mockResolvedValue('missing');
    bed.after(DAY_MS);
    await bed.checks.run();
    expect(bed.primary()).toBe('www.brand.com');
    bed.after(GRACE_MS);
    await bed.checks.run();
    expect(bed.of('www.brand.com')).toMatchObject({ verification: 'failed', nextCheckAt: null });
    expect(bed.primary()).toBe('store-0.shops.net');
    expect(bed.events.at(-1)).toBe('removed www.brand.com');
    bed.provider.ownership.mockResolvedValue('proven');
    expect(await bed.custom.check(id)).toMatchObject({ value: { verification: 'pending' } });
    await bed.checks.run();
    expect(bed.of('www.brand.com')).toMatchObject({ verification: 'verified' });
  });

  it('release the domains of a store that closed', async () => {
    await connected('www.brand.com');
    await connected('brand.com');
    expect(await bed.custom.releaseAll()).toBe(2);
    expect(await bed.custom.list()).toHaveLength(1);
  });
});

describe('the look at domains that are due', () => {
  it('goes on with the others when one fails, and skips one that was removed', async () => {
    await bed.custom.add(STORE, 'a.brand.com');
    const gone = await bed.custom.add(STORE, 'b.brand.com');
    await bed.custom.add(STORE, 'c.brand.com');
    bed.provider.ownership.mockImplementation(async (hostname) => {
      if (hostname === 'a.brand.com') throw new Error('broken');
      if (hostname === 'b.brand.com' && gone.ok) await bed.custom.remove(gone.value.id);
      return 'proven';
    });
    expect(await bed.checks.run()).toEqual({ checked: 3 });
    expect(bed.onFailure).toHaveBeenCalledTimes(1);
    expect(bed.of('c.brand.com')).toMatchObject({ verification: 'verified' });
    expect(bed.events).toEqual(['verified c.brand.com']);
  });
});
