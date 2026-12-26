import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { type DomainRepository, type NewDomain, PlatformDomains } from './platform-domains.ts';
import { inertTransaction } from '../../../test-support/inert-transaction.ts';

const storeId = '0190f8a4-3b2c-7d6e-8f00-123456789abc' as Uuid;
const transaction = inertTransaction();
const now = new Date('2026-11-22T10:00:00.000Z');

function recordingRepository(): DomainRepository & { readonly rows: NewDomain[] } {
  const rows: NewDomain[] = [];
  return {
    rows,
    insert: (_transaction, domain) => {
      rows.push(domain);
      return Promise.resolve();
    },
    hasOwnDomain: () => Promise.resolve(false),
    primaryHostnames: (_transaction, storeIds) =>
      Promise.resolve(
        new Map(
          rows
            .filter((row) => row.isPrimary && storeIds.includes(row.storeId))
            .map((row) => [row.storeId, row.hostname]),
        ),
      ),
  };
}

describe('PlatformDomains (DOM-001)', () => {
  it('gives a store its free address under the stores domain, verified and primary', async () => {
    const repository = recordingRepository();
    const domains = new PlatformDomains(repository, 'stores.example.com');

    const hostname = await domains.register(transaction, { storeId, handle: 'lamps', now });

    expect(hostname).toBe('lamps.stores.example.com');
    expect(repository.rows).toEqual([
      {
        storeId,
        hostname: 'lamps.stores.example.com',
        kind: 'platform',
        isPrimary: true,
        verificationStatus: 'verified',
        tlsStatus: 'active',
        verifiedAt: now,
        now,
      },
    ]);
    await expect(domains.primaryHostnames(transaction, [storeId])).resolves.toEqual(
      new Map([[storeId, 'lamps.stores.example.com']]),
    );
  });

  it('asks nothing of the database for no stores', async () => {
    const domains = new PlatformDomains(recordingRepository(), 'stores.example.com');

    await expect(domains.primaryHostnames(transaction, [])).resolves.toEqual(new Map());
  });
});
