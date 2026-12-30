import { describe, expect, it } from 'vitest';

import { FAKE_CREDENTIALS, testbed, type Testbed } from '../test-support/testbed.ts';
import { NOTIFICATION_RETENTION_DAYS } from './notifications.ts';

async function paid(bed: Testbed) {
  const method = await bed.gateway();
  const session = await bed.sessions.start(bed.context, bed.request(method));
  if (!session.ok || session.value.providerRef === null) throw new Error('Not started');
  bed.bank.pay(session.value.providerRef);
  bed.queued.splice(0);
  const send = (eventId: string, ref = session.value.providerRef ?? '') => {
    const { body, headers } = bed.bank.notification(FAKE_CREDENTIALS, ref, eventId);
    return bed.notifications.receive(bed.context, {
      provider: 'fake',
      methodId: method.id,
      headers,
      body: Buffer.from(body),
    });
  };
  return { method, session: session.value, send };
}

const statuses = ({ stored }: Testbed) =>
  [...stored.notifications.values()].map(({ status }) => status);

describe('disputes a provider reports (PAY-010)', () => {
  /** A captured payment, and what processing one more notification of it does. */
  async function captured() {
    const bed = testbed();
    const { session, send } = await paid(bed);
    const ref = session.providerRef ?? '';
    await bed.sessions.sync(bed.context, session.id);
    expect((await bed.sessions.capture(bed.context, session.id)).ok).toBe(true);
    let event = 0;
    const notified = async () => {
      event += 1;
      bed.queued.splice(0);
      await send(`dispute-${String(event)}`);
      return bed.notifications.process(bed.context, bed.queued[0]?.id ?? session.id);
    };
    return { bed, ref, notified };
  }

  it('are asked for, kept once, and told of when they change', async () => {
    const { bed, ref, notified } = await captured();
    await notified();
    expect(bed.disputed).toEqual([]);

    bed.bank.dispute(ref);
    await notified();
    await notified();
    expect(bed.disputed).toEqual(['new needs_response']);

    bed.bank.dispute(ref, { status: 'lost' });
    await notified();
    expect(bed.disputed).toEqual(['new needs_response', 'changed lost']);
    expect([...bed.stored.disputes.values()]).toMatchObject([
      { status: 'lost', providerRef: `${ref}_dispute`, orderId: null, closedAt: bed.clock.now() },
    ]);
  });

  it('are asked for again when the provider was away', async () => {
    const { bed, ref, notified } = await captured();
    bed.bank.dispute(ref);
    bed.bank.beforeAnswer = (call) => {
      if (call === 'disputes') bed.bank.lostAnswers = 1;
    };
    expect(await notified()).toMatchObject({ ok: false });
    bed.bank.beforeAnswer = null;
    expect(bed.disputed).toEqual([]);
    await bed.notifications.process(bed.context, bed.queued[0]?.id ?? bed.context.storeId);
    expect(bed.disputed).toEqual(['new needs_response']);
  });

  it('keep what the provider thinks of the payment', async () => {
    const bed = testbed();
    const { session } = await paid(bed);
    const risk = { level: 'high', reasons: ['card_country'] } as const;
    bed.bank.suspect(session.providerRef ?? '', risk);
    await bed.sessions.sync(bed.context, session.id);
    expect((await bed.sessions.get(bed.context, session.id))?.risk).toEqual(risk);
  });
});

describe('notifications of providers', () => {
  it('stores one as sent, checks it, and leaves it to the worker', async () => {
    const bed = testbed();
    const { session, send } = await paid(bed);

    expect((await send('event-1')).ok).toBe(true);
    const [stored] = [...bed.stored.notifications.values()];
    expect(stored).toMatchObject({
      status: 'verified',
      payload: JSON.stringify({ id: 'event-1', payment: session.providerRef }),
    });
    expect(bed.queued).toEqual([{ kind: 'notification', id: stored?.id }]);
    // Nothing happens to the payment yet.
    expect((await bed.sessions.get(bed.context, session.id))?.status).toBe('requires_action');
  });

  it('asks the provider when it is processed, once', async () => {
    const bed = testbed();
    const { session, send } = await paid(bed);
    await send('event-1');
    const id = bed.queued[0]?.id ?? session.id;

    expect(await bed.notifications.process(bed.context, id)).toEqual({
      ok: true,
      value: 'processed',
    });
    expect((await bed.sessions.get(bed.context, session.id))?.status).toBe('authorized');
    expect(statuses(bed)).toEqual(['processed']);
    const calls = bed.bank.calls;
    await bed.notifications.process(bed.context, id);
    expect(bed.bank.calls).toBe(calls);
    expect(statuses(bed)).toEqual(['processed']);
  });

  it('queues a repeated event under the name of the first', async () => {
    const bed = testbed();
    const { send } = await paid(bed);
    await send('event-1');
    await send('event-1');

    expect(statuses(bed)).toEqual(['verified', 'duplicate']);
    expect(new Set(bed.queued.map(({ id }) => id)).size).toBe(1);
  });

  it('keeps and refuses one with a wrong signature', async () => {
    const bed = testbed();
    const { method } = await paid(bed);

    expect(
      await bed.notifications.receive(bed.context, {
        provider: 'fake',
        methodId: method.id,
        headers: { 'x-fake-signature': 'made-up' },
        body: Buffer.from('{"id":"1"}'),
      }),
    ).toMatchObject({ error: { code: 'unauthenticated' } });
    expect(statuses(bed)).toEqual(['rejected']);
    expect(bed.queued).toEqual([]);
  });

  it('knows no unknown method, provider, or provider that sends none', async () => {
    const bed = testbed('IRR');
    const { method } = await paid(bed);
    const zarinpal = await bed.gateway({
      provider: 'zarinpal',
      credentials: { merchantId: '1344b5d4-0048-11e8-94db-005056a205be' },
    });
    const receive = (provider: string, methodId = method.id) =>
      bed.notifications.receive(bed.context, {
        provider,
        methodId,
        headers: {},
        body: Buffer.from('{}'),
      });

    for (const result of [
      await receive('fake', bed.store.storeId),
      await receive('fake', zarinpal.id),
      await receive('zarinpal', zarinpal.id),
      await receive('other'),
    ]) {
      expect(result).toMatchObject({ error: { code: 'not_found' } });
    }
    expect(bed.stored.notifications.size).toBe(0);
  });

  it('ignores one about a payment the store does not have', async () => {
    const bed = testbed();
    const { send } = await paid(bed);
    await send('event-1', 'fake_elsewhere');

    expect(await bed.notifications.process(bed.context, bed.queued[0]?.id as never)).toMatchObject({
      value: 'ignored',
    });
    expect(statuses(bed)).toEqual(['ignored']);
  });

  it('stays to be processed while the provider does not answer', async () => {
    const bed = testbed();
    const { send } = await paid(bed);
    await send('event-1');
    bed.bank.online = false;

    expect(await bed.notifications.process(bed.context, bed.queued[0]?.id as never)).toMatchObject({
      error: { code: 'provider_unavailable' },
    });
    expect(statuses(bed)).toEqual(['verified']);
  });

  it('deletes them after ninety days', async () => {
    const bed = testbed();
    const { send } = await paid(bed);
    await send('event-1');

    expect(await bed.notifications.purge()).toBe(0);
    bed.clock.advance(NOTIFICATION_RETENTION_DAYS * 86_400_000 + 1);
    expect(await bed.notifications.purge()).toBe(1);
  });
});
