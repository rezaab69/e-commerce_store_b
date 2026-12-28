import {
  type EventEnvelope,
  storeStatusChanged,
  subscriptionChanged,
  subscriptionReminderDue,
  webhookDisabled,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import { StoreNoticeSubscriber, SubscriptionStatusSubscriber } from './store-life.subscriber.ts';

const STORE = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;
const AT = '2027-01-10T10:00:00.000Z';

const event = (type: string, data: Record<string, unknown>): EventEnvelope => ({
  id: 'evt_01jd2m4q7r8s9t0v1w2x3y4z5a',
  type,
  version: 1,
  storeId: encodeTypeId(ID_PREFIXES.store, STORE),
  occurredAt: AT,
  actor: { type: 'system', id: null },
  data: { storeId: encodeTypeId(ID_PREFIXES.store, STORE), ...data },
});

describe('the life of a store in the worker (P7-WP3)', () => {
  it('follows the subscription as it is, not as the event told', async () => {
    const execute = vi.fn(() => Promise.resolve());
    const told = event(subscriptionChanged.type, { plan: 'growth', status: 'canceled' });
    await new SubscriptionStatusSubscriber({ execute }).handle(told);
    expect(execute).toHaveBeenCalledExactlyOnceWith(STORE);
  });

  it('asks for one email per reminder, and for one when a store closes', async () => {
    const add = vi.fn(() => Promise.resolve({ id: '1' }));
    const subscriber = new StoreNoticeSubscriber({ name: 'email', add });

    await subscriber.handle(
      event(subscriptionReminderDue.type, { kind: 'overdue', plan: 'Growth', date: AT }),
    );
    await subscriber.handle(event(storeStatusChanged.type, { from: 'active', to: 'closed' }));
    await subscriber.handle(event(storeStatusChanged.type, { from: 'active', to: 'past_due' }));

    await subscriber.handle(
      event(webhookDisabled.type, {
        webhookId: encodeTypeId(ID_PREFIXES.webhook, STORE),
        name: 'ERP',
        host: 'erp.example.com',
        failingSince: AT,
      }),
    );

    expect(add).toHaveBeenCalledTimes(3);
    expect(add).toHaveBeenLastCalledWith(
      'email.store_notice',
      {
        storeId: STORE,
        kind: 'webhook_off',
        plan: '',
        date: AT,
        webhook: { name: 'ERP', host: 'erp.example.com' },
      },
      expect.anything(),
    );
    expect(add).toHaveBeenNthCalledWith(
      1,
      'email.store_notice',
      { storeId: STORE, kind: 'overdue', plan: 'Growth', date: AT },
      expect.objectContaining({ jobId: 'store-notice-evt_01jd2m4q7r8s9t0v1w2x3y4z5a' }),
    );
    expect(add).toHaveBeenNthCalledWith(
      2,
      'email.store_notice',
      { storeId: STORE, kind: 'closed', plan: '', date: AT },
      expect.anything(),
    );
  });
});
