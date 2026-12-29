import type { Uuid } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { testbedWithStore } from '../test-support/open-store.ts';
import type { TenancyTestbed } from '../test-support/testbed.ts';
import { type NoticeDependencies, SendStoreNotice, type StoreNoticeEmail } from './notices.ts';

const ada = '0190f8a4-3b2c-7d6e-8f00-00000000000a' as Uuid;
const date = new Date('2027-01-10T08:00:00.000Z');

let bed: TenancyTestbed;
let storeId: Uuid;
let sent: StoreNoticeEmail[];
let status: 'trialing' | 'active' | 'past_due' | 'canceled';
let owners: { userId: Uuid; email: string; locale: string; owner: boolean }[];
let notice: SendStoreNotice;

beforeEach(async () => {
  ({ bed, storeId } = await testbedWithStore());
  sent = [];
  status = 'past_due';
  owners = [{ userId: ada, email: 'ada@example.com', locale: 'fa', owner: true }];
  const deps: NoticeDependencies = {
    store: bed.store,
    staff: { withPermission: () => Promise.resolve(owners) },
    subscriptions: {
      statusOf: () => Promise.resolve(status),
      billingEmail: () => Promise.resolve('accounts@example.com'),
    },
    sender: {
      send: (email) => {
        sent.push(email);
        return Promise.resolve();
      },
    },
    links: {
      plan: () => 'https://admin/plan',
      home: () => 'https://admin/home',
      webhooks: () => 'https://admin/webhooks',
    },
  };
  notice = new SendStoreNotice(deps);
});

const change = (changes: Partial<ReturnType<typeof current>>) =>
  bed.store.stores.set(storeId, { ...current(), ...changes });
const current = () => {
  const store = bed.store.stores.get(storeId);
  if (store === undefined) throw new Error('No store');
  return store;
};

describe('the notices of a store (BIL-005, TEN-009)', () => {
  it('writes to the billing address, in the language of an owner', async () => {
    const outcome = await notice.execute({ storeId, kind: 'overdue', plan: 'Growth', date });

    expect(outcome).toBe('sent');
    expect(sent).toMatchObject([
      {
        to: 'accounts@example.com',
        locale: 'fa',
        plan: 'Growth',
        date,
        link: 'https://admin/plan',
      },
    ]);
  });

  it.each(['trial_ending', 'renewal_ready', 'renewal_due', 'stopped'] as const)(
    'leaves out %s when it is no longer true',
    async (kind) => {
      expect(await notice.execute({ storeId, kind, plan: 'Growth', date })).toBe('outdated');
      expect(sent).toEqual([]);
    },
  );

  it('asks nobody to pay for a store that is closed, or that staff stopped', async () => {
    change({ status: 'closed', closedAt: date });
    expect(await notice.execute({ storeId, kind: 'overdue', plan: '', date })).toBe('outdated');
    change({ status: 'suspended', suspendedBy: 'platform', closedAt: null });
    expect(await notice.execute({ storeId, kind: 'overdue', plan: '', date })).toBe('outdated');
  });

  it('tells every owner when the data of a closed store is deleted', async () => {
    owners = [...owners, { ...owners[0]!, email: 'eve@example.com', locale: 'en' }];
    change({ status: 'closed', closedAt: date });
    await notice.execute({ storeId, kind: 'closed', plan: '', date });

    expect(sent.map(({ to, date: until }) => [to, until.toISOString()])).toEqual([
      ['ada@example.com', '2027-02-09T08:00:00.000Z'],
      ['eve@example.com', '2027-02-09T08:00:00.000Z'],
    ]);
  });

  it('tells every owner that a webhook was switched off, whatever the plan', async () => {
    const webhook = { name: 'ERP', host: 'erp.example.com' };
    status = 'active';
    expect(await notice.execute({ storeId, kind: 'webhook_off', plan: '', date, webhook })).toBe(
      'sent',
    );
    expect(sent).toMatchObject([
      { to: 'ada@example.com', webhook, date, link: 'https://admin/webhooks' },
    ]);
  });

  it('says nothing of a store that was reopened', async () => {
    expect(await notice.execute({ storeId, kind: 'closed', plan: '', date })).toBe('outdated');
  });
});
