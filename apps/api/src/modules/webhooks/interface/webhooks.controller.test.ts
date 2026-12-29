// The routes of webhooks over memory: what they answer, against the contracts. The same routes over
// HTTP, PostgreSQL and a real receiver are in webhooks.int.test.ts.
import {
  createWebhook,
  getWebhookDelivery,
  listWebhookDeliveries,
  listWebhooks,
  type Permission,
  replayWebhookDelivery,
  rotateWebhookSecret,
  testWebhook,
  updateWebhook,
} from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { QueueDeliveries } from '../application/queueing.ts';
import { Webhooks } from '../application/webhooks.ts';
import { managerWith, OWNER, STORE, webhooksTestbed } from '../test-support/testbed.ts';
import { WebhooksController } from './webhooks.controller.ts';

const input = (parts: object) => parts as never;
const refusal = (code: string) => ({ error: { code } });
const asPerson = (...permissions: readonly Permission[]) =>
  ({ storeId: STORE, actor: { kind: 'user', ...managerWith(...permissions) } }) as never;
const caller = asPerson('orders:read');

async function setup() {
  const bed = webhooksTestbed();
  const controller = new WebhooksController(new Webhooks(bed.deps));
  const body = { name: 'ERP', url: 'https://erp.example.com/hooks', topics: ['order.placed'] };
  const made = await controller.create(caller, input({ body }));
  const params = { webhookId: made.webhook.id };
  const event = { type: 'order.placed', data: { orderId: 'order_1' } };
  const happen = () =>
    new QueueDeliveries({ ...bed.deps, isIncluded: () => Promise.resolve(true) }).execute(
      STORE,
      OWNER,
      event as never,
    );
  return { bed, controller, made, params, happen };
}

describe('the routes of webhooks (P8-WP2)', () => {
  it('answer the secret when a webhook is made and rotated, and never again', async () => {
    const { controller, made, params } = await setup();
    expect(createWebhook.responses[201].parse(made)).toEqual(made);
    const rotated = await controller.rotateSecret(caller, input({ params }));
    expect(rotateWebhookSecret.responses[200].parse(rotated)).toEqual(rotated);
    expect(rotated.secret).not.toBe(made.secret);

    const listed = await controller.list();
    expect(listWebhooks.responses[200].parse(listed)).toEqual(listed);
    expect(listed.data).toMatchObject([{ name: 'ERP', enabled: true, lastDeliveredAt: null }]);
    expect(JSON.stringify(listed)).not.toContain('whsec_');
  });

  it('switch a webhook off and delete it, and know no other', async () => {
    const { controller, params } = await setup();
    const off = await controller.update(caller, input({ params, body: { enabled: false } }));
    expect(updateWebhook.responses[200].parse(off)).toEqual(off);
    expect(off).toMatchObject({ enabled: false, disabledReason: 'switched_off' });
    await expect(
      controller.test({ storeId: STORE } as never, input({ params })),
    ).rejects.toMatchObject(refusal('conflict'));

    await controller.delete(input({ params }));
    expect((await controller.list()).data).toEqual([]);
    await expect(controller.delete(input({ params }))).rejects.toMatchObject(refusal('not_found'));
    await expect(
      controller.delete(input({ params: { webhookId: 'wh_none' } })),
    ).rejects.toMatchObject(refusal('not_found'));
  });

  it('list what was sent in pages, and send it again', async () => {
    const { bed, controller, params, happen } = await setup();
    const tried = await controller.test({ storeId: STORE } as never, input({ params }));
    expect(testWebhook.responses[202].parse(tried)).toEqual(tried);
    await happen();

    const query = { limit: 1 };
    const first = await controller.deliveries(input({ params, query }));
    expect(listWebhookDeliveries.responses[200].parse(first)).toEqual(first);
    expect(first.data).toMatchObject([{ topic: 'order.placed', status: 'queued', attempts: 0 }]);
    expect(first.page.hasMore).toBe(true);
    const cursor = first.page.nextCursor;
    await expect(
      controller.deliveries(input({ params, query: { limit: 1, cursor } })),
    ).resolves.toBeDefined();

    const ids = { ...params, webhookDeliveryId: first.data[0]?.id };
    const read = await controller.delivery(caller, input({ params: ids }));
    expect(getWebhookDelivery.responses[200].parse(read)).toEqual(read);
    expect(JSON.parse(read.payload)).toMatchObject({ data: { orderId: 'order_1' } });

    bed.deliveries.records = bed.deliveries.records.map((record) => ({
      ...record,
      status: 'delivered',
      attempts: 1,
      responseStatus: 200,
      lastAttemptAt: bed.clock.now(),
      nextAttemptAt: null,
    }));
    const again = await controller.replay(input({ params: ids }));
    expect(replayWebhookDelivery.responses[202].parse(again)).toEqual(again);
    expect(again).toMatchObject({ replayOf: read.id, eventId: read.eventId, status: 'queued' });
    const done = await controller.deliveries(
      input({ params, query: { limit: 10, status: 'delivered' } }),
    );
    expect(done.data).toHaveLength(2);
    expect(done.data[0]?.lastAttemptAt).toBe('2026-12-28T10:00:00.000Z');
  });

  it('show the content only to a person who may read it', async () => {
    const { controller, params, happen } = await setup();
    await happen();
    const [sent] = (await controller.deliveries(input({ params, query: { limit: 1 } }))).data;
    const ids = { ...params, webhookDeliveryId: sent?.id };
    await expect(
      controller.delivery(asPerson('products:read'), input({ params: ids })),
    ).rejects.toMatchObject({ error: { code: 'forbidden', meta: { permission: 'orders:read' } } });
  });
});
