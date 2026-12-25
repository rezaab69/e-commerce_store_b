import { type EventEnvelope, listDomains } from '@sb/contracts';
import { appError, createUuidV7Generator, encodeTypeId, err, ok } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import { collectAuditNotes } from '../../../runtime/audit/audit-notes.ts';
import { AppErrorException } from '../../../runtime/http/problem-filter.ts';
import type { StoreDomain } from '../application/custom-domains.ts';
import { LocalDomains } from '../infrastructure/local-domains.ts';
import { ClosedStoreDomainsSubscriber } from './closed-store.subscriber.ts';
import { DomainChecksProcessor } from './domain-jobs.processor.ts';
import { domainBody, DomainsController } from './domains.controller.ts';
import { EdgeAddresses } from './edge-addresses.ts';

const NOW = new Date('2026-12-24T12:00:00.000Z');
const ids = createUuidV7Generator();

const DOMAIN: StoreDomain = {
  id: ids.next(),
  storeId: ids.next(),
  hostname: 'www.brand.com',
  kind: 'custom',
  token: 'secret',
  isPrimary: false,
  verification: 'pending',
  certificate: 'pending',
  problem: 'ownership_missing',
  failingSince: NOW,
  verifiedAt: null,
  nextCheckAt: NOW,
  lastCheckedAt: NOW,
  createdAt: NOW,
};

describe('a domain in the Admin API', () => {
  it('comes with the records to create, for a name and for a domain itself', () => {
    const body = domainBody(DOMAIN, {
      hostname: 'shops.net',
      addresses: ['203.0.113.7', '2001:db8::7'],
    });
    expect(body.records.map(({ type, name, value }) => [type, name, value])).toEqual([
      ['TXT', '_storebuilder.www.brand.com', 'storebuilder-verification=secret'],
      ['CNAME', 'www.brand.com', 'shops.net'],
      ['A', 'www.brand.com', '203.0.113.7'],
      ['AAAA', 'www.brand.com', '2001:db8::7'],
    ]);
    expect(body).toMatchObject({ status: 'pending', problem: 'ownership_missing' });
    const free = { ...DOMAIN, kind: 'platform', token: null, verifiedAt: NOW } as const;
    expect(domainBody(free, { hostname: 'shops.net', addresses: [] })).toMatchObject({
      records: [],
      verifiedAt: NOW.toISOString(),
    });
  });
});

describe('the domain routes', () => {
  const answer = () => Promise.resolve(ok(DOMAIN));
  const domains = {
    list: vi.fn(() => Promise.resolve([DOMAIN])),
    add: vi.fn(answer),
    get: vi.fn(answer),
    remove: vi.fn(answer),
    check: vi.fn(answer),
    makePrimary: vi.fn(answer),
  };
  const routes = new DomainsController(
    domains as never,
    { current: () => ({ hostname: 'shops.net', addresses: [] }) } as never,
    { context: { storeId: DOMAIN.storeId } } as never,
  );
  const input = (parts: object) => parts as never;
  const params = { domainId: encodeTypeId('dom', DOMAIN.id) };

  it('answer as their contracts say', async () => {
    const list = await routes.listDomains();
    expect(listDomains.responses[200].parse(list)).toEqual(list);
    expect(await routes.getDomain(input({ params }))).toEqual(list.data[0]);
    expect(domains.get).toHaveBeenCalledWith(DOMAIN.id);
  });

  it('tell the audit log which domain was changed', async () => {
    const note = { hostname: 'www.brand.com' };
    const changes = [
      () => routes.createDomain(input({ body: note })),
      () => routes.verifyDomain(input({ params })),
      () => routes.makeDomainPrimary(input({ params })),
      () => routes.deleteDomain(input({ params })),
    ];
    for (const change of changes) {
      expect((await collectAuditNotes<unknown>(change)).notes).toEqual(note);
    }
    expect(domains.add).toHaveBeenCalledWith(DOMAIN.storeId, 'www.brand.com');
    expect(domains.remove).toHaveBeenCalledWith(DOMAIN.id);
  });

  it('answer with the reason of a refusal', async () => {
    domains.makePrimary.mockResolvedValueOnce(err(appError('conflict', 'Not verified')) as never);
    await expect(routes.makeDomainPrimary(input({ params }))).rejects.toBeInstanceOf(
      AppErrorException,
    );
  });
});

describe('where records lead', () => {
  it('stays as it was while DNS does not answer', async () => {
    const edge = vi.fn(() =>
      Promise.resolve({ hostname: 'shops.net', addresses: ['203.0.113.7'] }),
    );
    const addresses = new EdgeAddresses({ edge }, 'shops.net');
    expect(addresses.current().addresses).toEqual([]);
    addresses.onApplicationBootstrap();
    await addresses.refresh();
    edge.mockResolvedValueOnce({ hostname: 'shops.net', addresses: [] });
    await addresses.refresh();
    expect(addresses.current().addresses).toEqual(['203.0.113.7']);
    addresses.onApplicationShutdown();
  });
});

describe('the worker’s part', () => {
  it('releases the domains of a store that closes, and of no other', async () => {
    const releaseAll = vi.fn(() => Promise.resolve(1));
    const subscriber = new ClosedStoreDomainsSubscriber({ releaseAll });
    const event = (to: string) =>
      ({
        data: { storeId: encodeTypeId('store', DOMAIN.storeId), from: 'active', to },
      }) as unknown as EventEnvelope;
    await subscriber.handle(event('suspended'));
    expect(releaseAll).not.toHaveBeenCalled();
    await subscriber.handle(event('closed'));
    expect(releaseAll).toHaveBeenCalledOnce();
  });

  it('runs the checks', async () => {
    const run = () => Promise.resolve({ checked: 3 });
    expect(await new DomainChecksProcessor({ run }).process()).toEqual({ checked: 3 });
  });
});

describe('the stand-in of a developer’s machine', () => {
  it('connects any name, and fails as its beginning says', async () => {
    const local = new LocalDomains('stores.localhost');
    const names = ['www.brand.localhost', 'unproven.localhost', 'mismatched.localhost'];
    expect(await Promise.all(names.map((name) => local.ownership(name)))).toEqual([
      'proven',
      'missing',
      'mismatch',
    ]);
    expect(await local.inspect('unrouted.localhost')).toMatchObject({ routed: false });
    expect(await local.inspect('www.brand.localhost')).toMatchObject({ certificate: 'active' });
    expect((await local.edge()).hostname).toBe('stores.localhost');
  });
});
