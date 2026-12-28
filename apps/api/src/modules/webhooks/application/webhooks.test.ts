import { WEBHOOKS_MAX } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { managerWith, STORE, webhooksTestbed } from '../test-support/testbed.ts';
import { Webhooks } from './webhooks.ts';

const MANAGER = managerWith('orders:read', 'products:read');
const REQUEST = {
  name: 'ERP',
  url: 'https://erp.example.com/hooks',
  topics: ['product.updated', 'order.placed', 'order.placed'],
};
const NOBODY = '0193a9c4-1a2b-7c3d-8e4f-00000000dead' as Uuid;

let bed: ReturnType<typeof webhooksTestbed>;
let webhooks: Webhooks;

beforeEach(() => {
  bed = webhooksTestbed();
  webhooks = new Webhooks(bed.deps);
});

async function made(request = REQUEST) {
  const result = await webhooks.create(STORE, MANAGER, request);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

describe('creating a webhook', () => {
  it('answers the secret and keeps it sealed, with each topic once', async () => {
    const { webhook, secret } = await made();

    expect(webhook.topics).toEqual(['order.placed', 'product.updated']);
    expect(webhook.disabledReason).toBeNull();
    expect(secret).toMatch(/^whsec_/);
    expect(bed.webhooks.records.get(webhook.id)).toEqual(webhook);
  });

  it('needs the plan, an address that may be asked for, and room', async () => {
    bed.plan.included = false;
    expect(await webhooks.create(STORE, MANAGER, REQUEST)).toMatchObject({
      error: { code: 'plan_limit_exceeded' },
    });
    bed.plan.included = true;
    expect(
      await webhooks.create(STORE, MANAGER, { ...REQUEST, url: 'https://private.example' }),
    ).toMatchObject({ error: { code: 'validation_error' } });
    for (let count = 0; count < WEBHOOKS_MAX; count += 1) await made();
    expect(await webhooks.create(STORE, MANAGER, REQUEST)).toMatchObject({
      error: { code: 'conflict' },
    });
  });

  it('sends nobody events whose data they may not read', async () => {
    const topics = ['order.placed', 'customer.created'];
    expect(await webhooks.create(STORE, MANAGER, { ...REQUEST, topics })).toMatchObject({
      error: { code: 'forbidden', meta: { permission: 'customers:read' } },
    });
  });
});

describe('changing a webhook', () => {
  it('leaves what is not named, and needs the permission of what is added', async () => {
    const { webhook } = await made();

    expect(await webhooks.update(webhook.id, managerWith(), { name: 'New' })).toMatchObject({
      value: { name: 'New', url: REQUEST.url, topics: webhook.topics },
    });
    expect(
      await webhooks.update(webhook.id, MANAGER, { topics: ['customer.created'] }),
    ).toMatchObject({ error: { code: 'forbidden' } });
  });

  it('needs the permission of every topic to send them to another address', async () => {
    const { webhook } = await made();
    const url = 'https://other.example.com/';

    expect(await webhooks.update(webhook.id, managerWith('orders:read'), { url })).toMatchObject({
      error: { code: 'forbidden', meta: { permission: 'products:read' } },
    });
    expect(await webhooks.update(webhook.id, MANAGER, { url })).toMatchObject({ value: { url } });
    expect(
      await webhooks.update(webhook.id, MANAGER, { url: 'https://private.example' }),
    ).toMatchObject({ error: { code: 'validation_error' } });
  });

  it('cancels what waits when it is switched off, and starts anew when it is on again', async () => {
    const { webhook } = await made();
    await webhooks.test(STORE, webhook.id);
    bed.webhooks.records.set(webhook.id, { ...webhook, failingSince: bed.clock.now() });

    expect(await webhooks.update(webhook.id, MANAGER, { enabled: false })).toMatchObject({
      value: { disabledReason: 'switched_off' },
    });
    expect(bed.deliveries.records).toMatchObject([{ status: 'cancelled', nextAttemptAt: null }]);
    expect(await webhooks.update(webhook.id, MANAGER, { enabled: true })).toMatchObject({
      value: { disabledReason: null, failingSince: null },
    });
  });

  it('knows no other webhook', async () => {
    expect(await webhooks.update(NOBODY, MANAGER, {})).toMatchObject({
      error: { code: 'not_found' },
    });
    expect(await webhooks.rotateSecret(NOBODY, MANAGER)).toMatchObject({
      error: { code: 'not_found' },
    });
    expect(await webhooks.delete(NOBODY)).toMatchObject({ error: { code: 'not_found' } });
    expect(await webhooks.test(STORE, NOBODY)).toMatchObject({ error: { code: 'not_found' } });
    expect(await webhooks.deliveries(NOBODY, { after: null, limit: 1 })).toMatchObject({
      error: { code: 'not_found' },
    });
  });
});

describe('rotating the secret', () => {
  it('keeps the one before for a day', async () => {
    const { webhook, secret } = await made();
    const rotated = await webhooks.rotateSecret(webhook.id, MANAGER);

    expect(rotated).toMatchObject({
      value: { webhook: { previousSecret: { until: new Date('2026-12-29T10:00:00.000Z') } } },
    });
    expect(rotated.ok && rotated.value.secret).not.toBe(secret);
    expect(await webhooks.rotateSecret(webhook.id, managerWith())).toMatchObject({
      error: { code: 'forbidden' },
    });
  });
});

describe('trying out, the log and sending again', () => {
  it('queues a test at once', async () => {
    const { webhook } = await made();
    const tested = await webhooks.test(STORE, webhook.id);

    expect(tested).toMatchObject({ value: { topic: 'webhook.test', status: 'queued' } });
    expect(JSON.parse(tested.ok ? tested.value.payload : '')).toMatchObject({
      type: 'webhook.test',
      actor: { type: 'system', id: null },
    });
    expect(bed.asked).toEqual([{ webhookId: webhook.id, at: undefined }]);
  });

  it('sends the same event and body again, as a delivery of its own', async () => {
    const { webhook } = await made();
    const first = await webhooks.test(STORE, webhook.id);
    if (!first.ok) throw new Error('no test');
    const again = await webhooks.replay(webhook.id, first.value.id);

    expect(again).toMatchObject({
      value: {
        eventId: first.value.eventId,
        payload: first.value.payload,
        replayOf: first.value.id,
        attempts: 0,
      },
    });
    expect(await webhooks.deliveries(webhook.id, { after: null, limit: 5 })).toMatchObject({
      value: [{ replayOf: first.value.id }, { replayOf: null }],
    });
    expect(await webhooks.replay(webhook.id, NOBODY)).toMatchObject({
      error: { code: 'not_found' },
    });
  });

  it('sends nothing while the webhook is switched off', async () => {
    const { webhook } = await made();
    await webhooks.update(webhook.id, MANAGER, { enabled: false });

    expect(await webhooks.test(STORE, webhook.id)).toMatchObject({ error: { code: 'conflict' } });
  });

  it('deletes the log with the webhook', async () => {
    const { webhook } = await made();
    await webhooks.test(STORE, webhook.id);

    expect(await webhooks.delete(webhook.id)).toMatchObject({ value: { name: 'ERP' } });
    expect(bed.deliveries.records).toEqual([]);
  });
});
