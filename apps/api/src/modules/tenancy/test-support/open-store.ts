import type { Uuid } from '@sb/core';

import { inertTransaction } from '../../../test-support/inert-transaction.ts';
import { createTenancyUseCases } from '../application/use-cases.ts';
import { tenancyTestbed, type TenancyTestbed } from './testbed.ts';

/** A testbed with one store, on trial. */
export async function testbedWithStore(): Promise<{
  readonly bed: TenancyTestbed;
  readonly storeId: Uuid;
}> {
  const bed = tenancyTestbed();
  // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_username -- the identifier of a test bed's user, not a credential
  const userId = '0190f8a4-3b2c-7d6e-8f00-00000000000a' as Uuid;
  const useCases = createTenancyUseCases(bed.deps);
  await useCases.createAccountOrganization.execute(inertTransaction(), {
    userId,
    email: 'ada@example.com',
    name: 'Ada Lovelace',
    now: bed.clock.now(),
  });
  const [organization] = bed.store.organizations.values();
  if (organization === undefined) throw new Error('no organization');
  const created = await useCases.createStore.execute(userId, organization.id, {
    name: 'Northwind Lamps',
    handle: 'northwind',
    countryCode: 'DE',
    currencyCode: 'EUR',
    timezone: 'Europe/Berlin',
    defaultLocale: 'de',
  });
  if (!created.ok) throw new Error(created.error.message);
  return { bed, storeId: created.value.id };
}
