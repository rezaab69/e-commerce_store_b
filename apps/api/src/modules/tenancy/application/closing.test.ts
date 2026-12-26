import { appError, err, ok, type Uuid } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import type { StoreStatus, StoreSuspender } from '../domain/lifecycle.ts';
import { testbedWithStore } from '../test-support/open-store.ts';
import type { TenancyTestbed } from '../test-support/testbed.ts';
import {
  CloseStore,
  type ClosingDependencies,
  FollowSubscription,
  ReopenStore,
  StaffStoreActions,
  statusFollowing,
} from './closing.ts';

const DAY = 24 * 3_600_000;

let bed: TenancyTestbed;
let storeId: Uuid;
let subscription: Awaited<ReturnType<ClosingDependencies['subscriptions']['statusOf']>>;
let taking: boolean;
let stopped: number;
let storeLimit: number | null;
let deps: ClosingDependencies;

const store = () => {
  const found = bed.store.stores.get(storeId);
  if (found === undefined) throw new Error('No store');
  return found;
};
const put = (status: StoreStatus, suspendedBy: StoreSuspender | null = null) =>
  bed.store.stores.set(storeId, {
    ...store(),
    status,
    suspendedBy,
    closedAt: status === 'closed' ? bed.clock.now() : null,
  });

beforeEach(async () => {
  ({ bed, storeId } = await testbedWithStore());
  subscription = 'trialing';
  taking = false;
  stopped = 0;
  storeLimit = 1;
  deps = {
    store: bed.store,
    clock: bed.clock,
    entitlements: { organizationStoreLimit: () => Promise.resolve(storeLimit) },
    subscriptions: {
      statusOf: () => Promise.resolve(subscription),
      stop: () => {
        if (taking) return Promise.resolve(err(appError('conflict', 'Paying')));
        stopped += 1;
        return Promise.resolve(ok(undefined));
      },
    },
  };
});

describe('a store follows its subscription (BIL-005)', () => {
  it.each([
    // A trial that was paid for is a running store; a trial that goes on changes nothing.
    ['trial', null, 'active', 'active'],
    ['trial', null, 'trialing', null],
    ['trial', null, 'past_due', 'past_due'],
    ['trial', null, 'canceled', 'suspended'],
    ['active', null, 'active', null],
    ['active', null, 'trialing', null],
    ['active', null, 'past_due', 'past_due'],
    ['active', null, 'canceled', 'suspended'],
    ['past_due', null, 'active', 'active'],
    ['past_due', null, 'past_due', null],
    ['past_due', null, 'canceled', 'suspended'],
    ['suspended', 'billing', 'active', 'active'],
    ['suspended', 'billing', 'past_due', null],
    ['suspended', 'billing', 'canceled', null],
    // No payment lifts what staff decided.
    ['suspended', 'platform', 'active', null],
    ['closed', null, 'active', null],
    ['closed', null, 'canceled', null],
  ] as const)('%s (%s) with a subscription that is %s: %s', (status, suspendedBy, at, to) => {
    expect(statusFollowing({ status, suspendedBy }, at)).toBe(to);
  });

  it('moves the store and says who stopped it, however often it is asked', async () => {
    const follow = new FollowSubscription(deps);
    subscription = 'canceled';
    await follow.execute(storeId);
    await follow.execute(storeId);

    expect(store()).toMatchObject({ status: 'suspended', suspendedBy: 'billing' });
    subscription = 'active';
    await follow.execute(storeId);
    expect(store()).toMatchObject({ status: 'active', suspendedBy: null });
  });
});

describe('closing a store (TEN-009)', () => {
  it('takes the handle as confirmation, and stops the subscription', async () => {
    const close = new CloseStore(deps);
    const refused = await close.execute(storeId, 'another');
    expect(refused).toMatchObject({ ok: false, error: { code: 'validation_error' } });
    expect(store().status).toBe('trial');

    const closed = await close.execute(storeId, ` ${store().handle.toUpperCase()} `);
    expect(closed).toMatchObject({ ok: true, value: { status: 'closed' } });
    expect(stopped).toBe(1);
  });

  it('waits for a payment the bank is taking', async () => {
    taking = true;
    const closed = await new CloseStore(deps).execute(storeId, store().handle);
    expect(closed).toMatchObject({ ok: false, error: { code: 'conflict' } });
  });
});

describe('reopening a store (TEN-009)', () => {
  it.each([
    [null, 'active', { status: 'active', suspendedBy: null }],
    [null, 'trialing', { status: 'active', suspendedBy: null }],
    [null, 'past_due', { status: 'past_due', suspendedBy: null }],
    ['billing', 'canceled', { status: 'suspended', suspendedBy: 'billing' }],
    ['billing', 'active', { status: 'active', suspendedBy: null }],
    ['platform', 'active', { status: 'suspended', suspendedBy: 'platform' }],
  ] as const)('that %s had stopped, with a subscription that is %s', async (by, at, expected) => {
    put('closed', by);
    subscription = at;

    const reopened = await new ReopenStore(deps).execute(storeId);

    expect(reopened).toMatchObject({ ok: true, value: expected });
  });

  it('counts against the stores the plan allows', async () => {
    const other = { ...store(), id: '0190f8a4-3b2c-7d6e-8f00-0000000000ff' as Uuid };
    bed.store.stores.set(other.id, other);
    put('closed');
    const reopen = new ReopenStore(deps);

    const refused = await reopen.execute(storeId);
    expect(refused).toMatchObject({ ok: false, error: { code: 'plan_limit_exceeded' } });
    storeLimit = null;
    expect((await reopen.execute(storeId)).ok).toBe(true);
  });

  it('is refused after 30 days, and for a store that is open', async () => {
    const reopen = new ReopenStore(deps);
    expect(await reopen.execute(storeId)).toMatchObject({ ok: false, error: { code: 'conflict' } });
    put('closed');
    bed.clock.advance(30 * DAY);
    expect(await reopen.execute(storeId)).toMatchObject({ ok: false, error: { code: 'conflict' } });
  });
});

describe('what platform staff do to a store (PLT-003)', () => {
  const actions = () => new StaffStoreActions(deps);

  it('suspends it for good, also when it had stopped for want of a payment', async () => {
    put('suspended', 'billing');
    expect((await actions().suspend(storeId)).ok).toBe(true);
    expect(store()).toMatchObject({ status: 'suspended', suspendedBy: 'platform' });
    // It is so already.
    expect((await actions().suspend(storeId)).ok).toBe(false);
  });

  it('reinstates it to where its subscription puts it', async () => {
    put('suspended', 'platform');
    expect(await actions().reinstate(storeId)).toMatchObject({ value: { status: 'active' } });
    put('suspended', 'platform');
    subscription = 'canceled';
    expect(await actions().reinstate(storeId)).toMatchObject({
      value: { status: 'suspended', suspendedBy: 'billing' },
    });
    // From there only a payment, or more trial, brings it back.
    expect(await actions().reinstate(storeId)).toMatchObject({ error: { code: 'conflict' } });
  });

  it('closes it, and stops its subscription', async () => {
    expect(await actions().close(storeId)).toMatchObject({ value: { status: 'closed' } });
    expect(stopped).toBe(1);
    expect((await actions().close(storeId)).ok).toBe(false);
  });

  it('does not close it while the bank takes a payment', async () => {
    taking = true;
    expect(await actions().close(storeId)).toMatchObject({ error: { code: 'conflict' } });
  });

  it('knows no store that is not there', async () => {
    const nobody = '0193c0a0-0000-7000-8000-000000000009' as Uuid;
    for (const act of ['suspend', 'reinstate', 'close'] as const) {
      expect(await actions()[act](nobody)).toMatchObject({ error: { code: 'not_found' } });
    }
  });
});
