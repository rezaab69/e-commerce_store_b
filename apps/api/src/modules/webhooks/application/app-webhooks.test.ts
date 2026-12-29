import type { EventEnvelope } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { managerWith, STORE, webhooksTestbed } from '../test-support/testbed.ts';
import { AppWebhooks } from './app-webhooks.ts';
import { QueueDeliveries } from './queueing.ts';
import { SendDeliveries } from './sending.ts';
import { Webhooks } from './webhooks.ts';

const APP = '0193a9c4-1a2b-7c3d-8e4f-00000000aa01' as Uuid;
const EVENT = '0193a9c4-1a2b-7c3d-8e4f-00000000ee01' as Uuid;
const DAY = 24 * 3_600_000;

const eventOf = (type: string) => ({ type, data: {} }) as unknown as EventEnvelope;

async function start(kind: 'custom' | 'partner' = 'partner') {
  const bed = webhooksTestbed();
  const address = {
    kind,
    name: 'Loyalty',
    url: 'https://loyalty.example.com/events',
    topics: ['order.placed'],
  };
  bed.apps.set(APP, address);
  const apps = new AppWebhooks(bed.deps);
  const queueing = new QueueDeliveries({
    ...bed.deps,
    isIncluded: () => Promise.resolve(bed.plan.included),
  });
  const sending = new SendDeliveries(bed.deps);
  await apps.installed(APP);
  const [webhook] = bed.webhooks.records.values();
  if (webhook === undefined) throw new Error('No webhook');
  return {
    ...bed,
    /** What the address of the app answers. */
    answers: bed.address,
    address,
    webhooksOfApps: apps,
    webhook,
    queue: (type: string) => queueing.execute(STORE, EVENT, eventOf(type)),
    send: () => sending.execute(STORE, webhook.id, (step) => step()),
  };
}

describe('AppWebhooks (ADR-027)', () => {
  it('gives an installed app one webhook, which the merchant does not see', async () => {
    const { deps, webhook, webhooks, webhooksOfApps } = await start();
    await webhooksOfApps.installed(APP);
    const own = new Webhooks(deps);

    expect(webhooks.records.size).toBe(1);
    expect(await own.list()).toEqual([]);
    for (const refused of [
      await own.update(webhook.id, managerWith(), { enabled: false }),
      await own.rotateSecret(webhook.id, managerWith()),
      await own.test(STORE, webhook.id),
      await own.deliveries(webhook.id, { after: null, limit: 10 }),
      await own.delete(webhook.id),
    ]) {
      expect(refused).toMatchObject({ ok: false, error: { code: 'not_found' } });
    }
  });

  it('sends an app what it listens to, where it listens now, signed with its secret', async () => {
    const { apps, address, queue, requests, send } = await start();

    expect(await queue('product.updated')).toBe(0);
    expect(await queue('order.placed')).toBe(1);
    apps.set(APP, { ...address, url: 'https://moved.example.com/' });
    expect(await send()).toMatchObject({ sent: 1 });
    expect(requests).toMatchObject([{ url: 'https://moved.example.com/' }]);
  });

  it('needs the plan for a custom app, not for a partner’s', async () => {
    for (const [kind, told] of [
      ['custom', 0],
      ['partner', 1],
    ] as const) {
      const { plan, queue } = await start(kind);
      plan.included = false;
      expect(await queue('order.placed')).toBe(told);
    }
  });

  it('cancels what was waiting and says as the last thing that the app is out', async () => {
    const { deliveries, queue, requests, send, webhooksOfApps } = await start();
    await queue('order.placed');
    await webhooksOfApps.uninstalled(APP, EVENT, eventOf('app.uninstalled'));

    expect(deliveries.records.map(({ status, topic }) => [topic, status])).toEqual([
      ['order.placed', 'cancelled'],
      ['app.uninstalled', 'queued'],
    ]);
    await send();
    expect(requests.map(({ headers }) => headers['SB-Topic'] ?? headers['sb-topic'])).toEqual([
      'app.uninstalled',
    ]);
  });

  it('sends nothing for an app that is gone', async () => {
    const { apps, deliveries, queue, requests, send } = await start();
    await queue('order.placed');
    apps.delete(APP);
    await send();

    expect(requests).toEqual([]);
    expect(deliveries.records).toMatchObject([{ status: 'cancelled' }]);
  });

  it('never switches off the webhook of an app that only fails', async () => {
    const { answers, clock, gaveUp, queue, send, webhook, webhooks } = await start();
    answers.answer = () => ({ status: 500 });
    for (let day = 0; day < 10; day += 1) {
      await queue('order.placed');
      await send();
      clock.advance(DAY);
    }

    expect(gaveUp).toEqual([]);
    expect(webhooks.records.get(webhook.id)?.disabledReason).toBeNull();
  });

  it('is deleted some days after the app was uninstalled', async () => {
    const { apps, address, clock, webhooks, webhooksOfApps } = await start();
    apps.set(APP, { ...address, topics: [], over: clock.now() });
    clock.advance(2 * DAY);
    expect(await webhooksOfApps.tidy()).toBe(0);
    clock.advance(DAY + 1);
    expect(await webhooksOfApps.tidy()).toBe(1);
    expect(webhooks.records.size).toBe(0);
  });
});
