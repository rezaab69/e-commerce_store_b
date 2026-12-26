import { money, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { testbed, type Testbed } from '../test-support/testbed.ts';
import type { PaymentSession } from './ports.ts';
import { type RefundOutcome, SESSION_LIFETIME_MS } from './sessions.ts';

async function started(bed: Testbed): Promise<PaymentSession & { providerRef: string }> {
  const session = await bed.sessions.start(bed.context, bed.request(await bed.gateway()));
  if (!session.ok || session.value.providerRef === null) throw new Error('Not started');
  return { ...session.value, providerRef: session.value.providerRef };
}

const ledger = ({ stored }: Testbed) =>
  stored.ledger.map(({ kind, status }) => `${kind}:${status}`);
const kinds = ({ events }: Testbed) => events.map(({ kind }) => kind);

describe('starting a payment', () => {
  it('makes one at the provider and says where the shopper pays', async () => {
    const bed = testbed();
    const session = await started(bed);

    expect(session).toMatchObject({
      status: 'requires_action',
      mode: 'test',
      provider: 'fake',
      redirectUrl: `https://fake.example/pay/${session.providerRef}`,
      amount: { amount: 2_500, currency: 'EUR' },
    });
    expect(session.expiresAt.getTime() - session.createdAt.getTime()).toBe(SESSION_LIFETIME_MS);
    expect(bed.bank.payments.get(session.providerRef)?.returnUrl).toMatch(
      /^https:\/\/shop\.example\/return\?session=ps_/,
    );
    expect(bed.queued).toEqual([{ kind: 'check', id: session.id }]);
    expect(bed.stored.leases.size).toBe(0);
    expect(ledger(bed)).toEqual([]);
  });

  it('answers the same key with the same payment, and another request with a conflict', async () => {
    const bed = testbed();
    const request = bed.request(await bed.gateway());
    const first = await bed.sessions.start(bed.context, request);
    const again = await bed.sessions.start(bed.context, request);

    expect(again).toEqual(first);
    expect(bed.bank.payments.size).toBe(1);
    expect(
      await bed.sessions.start(bed.context, { ...request, amount: money(1, 'EUR') }),
    ).toMatchObject({ error: { code: 'idempotency_conflict' } });
  });

  it('continues with the same key once the provider answers again', async () => {
    const bed = testbed();
    const request = bed.request(await bed.gateway());
    bed.bank.online = false;
    expect(await bed.sessions.start(bed.context, request)).toMatchObject({
      error: { code: 'provider_unavailable' },
    });
    bed.bank.online = true;

    expect(await bed.sessions.start(bed.context, request)).toMatchObject({
      value: { status: 'requires_action' },
    });
    expect(bed.stored.sessions.size).toBe(1);
  });

  it('makes one payment for two simultaneous tries', async () => {
    const bed = testbed();
    const request = bed.request(await bed.gateway());
    const results = await Promise.all([
      bed.sessions.start(bed.context, request),
      bed.sessions.start(bed.context, request),
    ]);

    expect(results.some(({ ok }) => ok)).toBe(true);
    expect(bed.bank.payments.size).toBe(1);
    expect(bed.stored.sessions.size).toBe(1);
  });

  it('refuses a try while an earlier one waits for the provider', async () => {
    const bed = testbed();
    const request = bed.request(await bed.gateway());
    bed.bank.online = false;
    await bed.sessions.start(bed.context, request);
    bed.bank.online = true;
    const [id] = [...bed.stored.sessions.keys()];
    if (id === undefined) throw new Error('No session');
    bed.stored.leases.set(id, new Date(bed.clock.now().getTime() + 1_000));

    expect(await bed.sessions.start(bed.context, request)).toMatchObject({
      error: { code: 'conflict', meta: { reason: 'payment_busy' } },
    });
    expect(bed.bank.payments.size).toBe(0);
    bed.clock.advance(1_000);
    expect((await bed.sessions.start(bed.context, request)).ok).toBe(true);
  });

  it('makes no second payment when the earlier try ends just before its own turn', async () => {
    const bed = testbed();
    const request = bed.request(await bed.gateway());
    bed.bank.online = false;
    await bed.sessions.start(bed.context, request);
    bed.bank.online = true;
    // Another process finishes between this one's look at the session and its lease.
    bed.hooks.beforeLease = async () => {
      delete bed.hooks.beforeLease;
      await bed.sessions.start(bed.context, request);
    };
    // A provider that knows no idempotency keys, as Zarinpal.
    bed.bank.keys.clear();

    const second = await bed.sessions.start(bed.context, request);
    expect(second).toMatchObject({ ok: true, value: { status: 'requires_action' } });
    expect(bed.bank.payments.size).toBe(1);
    expect(bed.bank.calls).toBe(2);
    expect(bed.stored.leases.size).toBe(0);
  });

  it('fails when the provider refuses, with no trace in the ledger', async () => {
    const bed = testbed();
    const method = await bed.gateway({
      credentials: { apiKey: 'invalid', webhookSecret: 'secret' },
    });

    expect(await bed.sessions.start(bed.context, bed.request(method))).toMatchObject({
      error: { code: 'payment_failed', meta: { providerCode: 'invalid_account' } },
    });
    expect([...bed.stored.sessions.values()][0]).toMatchObject({
      status: 'failed',
      errorCode: 'invalid_account',
    });
    expect(ledger(bed)).toEqual([]);
    expect(kinds(bed)).toEqual(['failed']);
  });

  it('starts none with a method that is disabled, manual, gone or of another currency', async () => {
    const bed = testbed('IRR');
    const disabled = await bed.gateway({ enabled: false });
    const zarinpal = await bed.gateway({
      provider: 'zarinpal',
      credentials: { merchantId: '1344b5d4-0048-11e8-94db-005056a205be' },
    });
    const cash = await bed.methods.create(bed.store, {
      provider: 'cash_on_delivery',
      mode: 'live',
      displayName: 'Cash',
      enabled: true,
    });
    if (!cash.ok) throw new Error('Not created');

    for (const method of [disabled, cash.value, zarinpal, { ...disabled, id: bed.store.storeId }]) {
      expect(await bed.sessions.start(bed.context, bed.request(method))).toMatchObject({
        error: { code: 'not_found' },
      });
    }
    expect(bed.stored.sessions.size).toBe(0);
  });

  it('ends the lease when a call breaks, and never calls inside a unit of work', async () => {
    const bed = testbed();
    const method = await bed.gateway();
    const sealed = bed.stored.credentials.get(method.id);
    bed.stored.credentials.set(method.id, {
      ciphertext: Buffer.from('broken'),
      keyId: sealed?.keyId ?? '',
    });

    await expect(bed.sessions.start(bed.context, bed.request(method))).rejects.toThrow('layout');
    expect(bed.stored.leases.size).toBe(0);
  });
});

describe('following a payment', () => {
  it('authorizes what was paid, captures it once, and records both', async () => {
    const bed = testbed();
    const { id, providerRef } = await started(bed);
    bed.bank.pay(providerRef);

    expect(await bed.sessions.sync(bed.context, id)).toMatchObject({
      value: { status: 'authorized' },
    });
    expect(await bed.sessions.capture(bed.context, id)).toMatchObject({
      value: { status: 'captured' },
    });
    const calls = bed.bank.calls;
    expect(await bed.sessions.capture(bed.context, id)).toMatchObject({
      value: { status: 'captured' },
    });
    expect(await bed.sessions.sync(bed.context, id)).toMatchObject({
      value: { status: 'captured' },
    });
    // Settled: the provider is not asked again.
    expect(bed.bank.calls).toBe(calls);
    expect(ledger(bed)).toEqual(['authorization:success', 'capture:success']);
    expect(kinds(bed)).toEqual(['authorized', 'captured']);
  });

  it('records a declined payment as failed', async () => {
    const bed = testbed();
    const { id, providerRef } = await started(bed);
    bed.bank.pay(providerRef, 'declined');

    expect(await bed.sessions.sync(bed.context, id)).toMatchObject({
      value: { status: 'failed', errorCode: 'card_declined' },
    });
    expect(bed.stored.ledger).toMatchObject([
      { kind: 'authorization', status: 'failure', errorCode: 'card_declined' },
    ]);
    expect(await bed.sessions.capture(bed.context, id)).toMatchObject({
      error: { code: 'payment_failed' },
    });
  });

  it('does not capture before the payment is authorized', async () => {
    const bed = testbed();
    const { id } = await started(bed);

    expect(await bed.sessions.capture(bed.context, id)).toMatchObject({
      error: { code: 'conflict' },
    });
  });

  it('keeps a payment as it is while the provider does not answer', async () => {
    const bed = testbed();
    const { id, providerRef } = await started(bed);
    bed.bank.pay(providerRef);
    bed.bank.online = false;

    expect(await bed.sessions.sync(bed.context, id)).toMatchObject({
      error: { code: 'provider_unavailable' },
    });
    expect((await bed.sessions.get(bed.context, id))?.status).toBe('requires_action');
    bed.bank.online = true;
    expect(await bed.sessions.sync(bed.context, id)).toMatchObject({
      value: { status: 'authorized' },
    });
  });

  it('keeps an authorized payment whose capture the provider refuses', async () => {
    const bed = testbed();
    const { id, providerRef } = await started(bed);
    bed.bank.pay(providerRef);
    await bed.sessions.sync(bed.context, id);
    const session = bed.stored.sessions.get(id);
    if (session === undefined) throw new Error('No session');
    bed.stored.sessions.set(id, { ...session, amount: money(1, 'EUR') });

    expect(await bed.sessions.capture(bed.context, id)).toMatchObject({
      error: { code: 'payment_failed', meta: { providerCode: 'amount_mismatch' } },
    });
    expect((await bed.sessions.get(bed.context, id))?.status).toBe('authorized');
  });

  it('expires a payment nobody made in time, and not one that was', async () => {
    const bed = testbed();
    const unpaid = await started(bed);
    const method = [...bed.stored.methods.values()][0];
    if (method === undefined) throw new Error('No method');
    const paid = await bed.sessions.start(bed.context, bed.request(method));
    if (!paid.ok) throw new Error('Not started');
    bed.bank.pay(paid.value.providerRef ?? '');
    bed.clock.advance(SESSION_LIFETIME_MS);

    expect(await bed.sessions.sync(bed.context, unpaid.id)).toMatchObject({
      value: { status: 'expired' },
    });
    expect(await bed.sessions.sync(bed.context, paid.value.id)).toMatchObject({
      value: { status: 'authorized' },
    });
  });

  it('cancels a payment, voiding one that is held, but not a captured one', async () => {
    const bed = testbed();
    const { id, providerRef } = await started(bed);
    bed.bank.pay(providerRef);
    await bed.sessions.sync(bed.context, id);

    expect(await bed.sessions.cancel(bed.context, id)).toMatchObject({
      value: { status: 'canceled' },
    });
    expect(bed.bank.payments.get(providerRef)?.status).toBe('canceled');
    expect(ledger(bed)).toEqual(['authorization:success', 'void:success']);
    // Again, or late news of it: nothing changes.
    expect(await bed.sessions.cancel(bed.context, id)).toMatchObject({
      value: { status: 'canceled' },
    });

    const method = [...bed.stored.methods.values()][0];
    if (method === undefined) throw new Error('No method');
    const other = await bed.sessions.start(bed.context, bed.request(method));
    if (!other.ok) throw new Error('Not started');
    bed.bank.pay(other.value.providerRef ?? '');
    await bed.sessions.sync(bed.context, other.value.id);
    await bed.sessions.capture(bed.context, other.value.id);
    expect(await bed.sessions.cancel(bed.context, other.value.id)).toMatchObject({
      error: { code: 'conflict' },
    });
  });

  it('settles a payment the provider never heard of: canceled at once, or expired in time', async () => {
    const bed = testbed();
    const method = await bed.gateway();
    bed.bank.online = false;
    await bed.sessions.start(bed.context, bed.request(method));
    await bed.sessions.start(bed.context, bed.request(method));
    const [one, two] = [...bed.stored.sessions.keys()];
    if (one === undefined || two === undefined) throw new Error('No sessions');

    expect(await bed.sessions.cancel(bed.context, one)).toMatchObject({
      value: { status: 'canceled' },
    });
    expect(await bed.sessions.sync(bed.context, two)).toMatchObject({
      value: { status: 'pending' },
    });
    bed.clock.advance(SESSION_LIFETIME_MS);
    expect(await bed.sessions.sync(bed.context, two)).toMatchObject({
      value: { status: 'expired' },
    });
    expect(bed.stored.leases.size).toBe(0);
  });

  it('leaves a payment somebody else works on alone, until their lease lapses', async () => {
    const bed = testbed();
    const { id } = await started(bed);
    const lease = new Date(bed.clock.now().getTime() + 60_000);
    bed.stored.leases.set(id, lease);

    expect(await bed.sessions.sync(bed.context, id)).toMatchObject({
      error: { meta: { reason: 'payment_busy' } },
    });
    expect(await bed.sessions.check(bed.context, id)).toEqual({
      ok: true,
      value: { again: 5_000 },
    });
    bed.clock.advance(60_000);
    expect((await bed.sessions.sync(bed.context, id)).ok).toBe(true);
  });

  it('says when to ask again, until there is an outcome', async () => {
    const bed = testbed();
    const { id, providerRef } = await started(bed);

    expect(await bed.sessions.check(bed.context, id)).toEqual({
      ok: true,
      value: { again: 60_000 },
    });
    bed.bank.online = false;
    expect(await bed.sessions.check(bed.context, id)).toMatchObject({
      error: { code: 'provider_unavailable' },
    });
    bed.bank.online = true;
    bed.bank.pay(providerRef);
    expect(await bed.sessions.check(bed.context, id)).toEqual({ ok: true, value: { again: null } });
  });

  it('finds payments long past their end for the nightly round', async () => {
    const bed = testbed();
    const { id } = await started(bed);

    expect(await bed.sessions.overdue(10)).toEqual([]);
    bed.clock.advance(2 * SESSION_LIFETIME_MS + 1);
    expect(await bed.sessions.overdue(10)).toEqual([id]);
  });

  it('knows no session it does not have', async () => {
    const bed = testbed();

    expect(await bed.sessions.sync(bed.context, bed.store.storeId)).toMatchObject({
      error: { code: 'not_found' },
    });
  });
});

describe('what the checkout asks of payments (P4-WP7)', () => {
  it('gives a payment up at the provider when its time is over, so nobody pays it later', async () => {
    const bed = testbed();
    const { id, providerRef } = await started(bed);
    bed.clock.advance(SESSION_LIFETIME_MS);

    expect(await bed.sessions.sync(bed.context, id)).toMatchObject({
      value: { status: 'expired' },
    });
    expect(bed.bank.payments.get(providerRef)?.status).toBe('canceled');
  });

  it('gives back the money of an order that cannot be made, held or taken, once', async () => {
    const bed = testbed();
    const held = await started(bed);
    bed.bank.pay(held.providerRef);
    await bed.sessions.sync(bed.context, held.id);

    expect(await bed.sessions.reverse(bed.context, held.id)).toEqual({ ok: true, value: null });
    expect(bed.bank.payments.get(held.providerRef)?.status).toBe('canceled');

    const [method] = bed.stored.methods.values();
    const next = await bed.sessions.start(bed.context, bed.request(method!));
    if (!next.ok || next.value.providerRef === null) throw new Error('Not started');
    const taken = { id: next.value.id, providerRef: next.value.providerRef };
    bed.bank.pay(taken.providerRef);
    await bed.sessions.sync(bed.context, taken.id);
    await bed.sessions.capture(bed.context, taken.id);
    for (let time = 0; time < 2; time += 1) {
      expect(await bed.sessions.reverse(bed.context, taken.id)).toEqual({ ok: true, value: null });
    }
    expect(bed.bank.payments.get(taken.providerRef)?.refunds.size).toBe(1);
    expect(
      bed.stored.ledger.filter(({ sessionId }) => sessionId === taken.id).map(({ kind }) => kind),
    ).toEqual(['authorization', 'capture', 'refund']);
  });

  it('says so when the money cannot be given back now', async () => {
    const bed = testbed();
    const { id, providerRef } = await started(bed);
    bed.bank.pay(providerRef);
    await bed.sessions.sync(bed.context, id);
    await bed.sessions.capture(bed.context, id);
    bed.bank.online = false;

    expect(await bed.sessions.reverse(bed.context, id)).toMatchObject({
      error: { code: 'provider_unavailable' },
    });
    expect(bed.stored.ledger.some(({ kind }) => kind === 'refund')).toBe(false);
  });

  it('stops offering a method whose provider does not answer', async () => {
    const bed = testbed();
    const method = await bed.gateway();
    bed.bank.online = false;

    for (let call = 0; call < 3; call += 1) {
      expect(await bed.methods.offered('EUR')).toHaveLength(1);
      await bed.sessions.start(bed.context, bed.request(method));
    }

    expect(await bed.methods.offered('EUR')).toEqual([]);
  });

  it('uses the identifier the checkout chose', async () => {
    const bed = testbed();
    const sessionId = bed.context.storeId;
    const method = await bed.gateway();

    expect(await bed.sessions.start(bed.context, bed.request(method, { sessionId }))).toMatchObject(
      { value: { id: sessionId } },
    );
    await bed.sessions.assignOrder(sessionId, method.id);
    expect(await bed.sessions.orderOf(sessionId)).toBe(method.id);
  });
});

describe('giving back the money of an order (P4.9.3; PAY-004)', () => {
  const REFUND = '0193a9c4-1a2b-7c3d-8e4f-0000000000aa' as Uuid;
  const ORDER = '0193a9c4-1a2b-7c3d-8e4f-0000000000bb' as Uuid;

  async function paid() {
    const bed = testbed();
    const { id, providerRef } = await started(bed);
    bed.bank.pay(providerRef);
    await bed.sessions.sync(bed.context, id);
    await bed.sessions.capture(bed.context, id);
    bed.stored.orders.set(id, ORDER);
    const outcomes: RefundOutcome[] = [];
    const refund = (amount: number, refundId = REFUND) =>
      bed.sessions.refund(
        bed.context,
        id,
        { id: refundId, amount: money(amount, 'EUR') },
        {
          isDue: () => Promise.resolve(outcomes.length === 0),
          settle: (outcome) => {
            outcomes.push(outcome);
            return Promise.resolve();
          },
        },
      );
    const recorded = () => bed.stored.ledger.filter(({ kind }) => kind === 'refund');
    return { bed, id, providerRef, outcomes, refund, recorded };
  }

  it('moves the money once, however often it is asked, and records what moved', async () => {
    const { bed, id, providerRef, outcomes, refund, recorded } = await paid();

    expect(await refund(1_000)).toEqual({ ok: true, value: null });
    expect(await refund(1_000)).toEqual({ ok: true, value: null });

    expect([...(bed.bank.payments.get(providerRef)?.refunds.values() ?? [])]).toMatchObject([
      { amount: { amount: 1_000 } },
    ]);
    expect(recorded()).toMatchObject([
      { sessionId: id, status: 'success', amount: { amount: 1_000 }, errorCode: null },
    ]);
    expect(outcomes).toEqual([{ transactionId: recorded()[0]?.id, errorCode: null }]);
    expect(bed.stored.leases.size).toBe(0);
  });

  it('asks again with the same key after an answer that never came', async () => {
    const { bed, outcomes, refund, recorded } = await paid();
    bed.bank.online = false;

    expect(await refund(1_000)).toMatchObject({ error: { code: 'provider_unavailable' } });
    expect([outcomes, recorded(), bed.stored.leases.size]).toEqual([[], [], 0]);

    bed.bank.online = true;
    expect((await refund(1_000)).ok).toBe(true);
    expect(outcomes).toHaveLength(1);
  });

  it('records a refusal as one, with the provider’s reason', async () => {
    const { outcomes, refund, recorded } = await paid();

    expect(await refund(2_501)).toEqual({ ok: true, value: null });

    expect(recorded()).toMatchObject([
      { status: 'failure', providerRef: REFUND, errorCode: 'already_refunded' },
    ]);
    expect(outcomes).toEqual([{ transactionId: recorded()[0]?.id, errorCode: 'already_refunded' }]);
  });

  it('waits its turn while somebody else works on the payment', async () => {
    const { bed, id, outcomes, refund } = await paid();
    bed.stored.leases.set(id, new Date(bed.clock.now().getTime() + 1_000));

    expect(await refund(1_000)).toMatchObject({
      error: { code: 'conflict', meta: { reason: 'payment_busy' } },
    });
    expect(outcomes).toEqual([]);
  });
});

describe('what an order’s provider can give back (P4.9.3)', () => {
  const ORDER = '0193a9c4-1a2b-7c3d-8e4f-0000000000bb' as Uuid;
  const bedWith = (provider: string, kinds: readonly ('sale' | 'capture' | 'refund')[]) => {
    const bed = testbed();
    const sessionId = '0193a9c4-1a2b-7c3d-8e4f-0000000000cc' as Uuid;
    bed.stored.orders.set(sessionId, ORDER);
    for (const kind of kinds) {
      bed.stored.ledger.push({
        id: sessionId,
        kind,
        status: 'success',
        sessionId,
        amount: money(kind === 'refund' ? 400 : 1_000, 'EUR'),
        provider,
        providerRef: 'ref',
        errorCode: null,
        processedAt: bed.clock.now(),
      });
    }
    return bed;
  };

  it('is any amount, or the whole within the time it allows, or nothing', async () => {
    const card = bedWith('fake', ['capture', 'refund']);
    expect(await card.orderPayments.standing(ORDER, 'EUR')).toMatchObject({
      captured: { amount: 1_000 },
      refunds: 'any',
      reason: null,
    });

    const bank = bedWith('zarinpal', ['capture']);
    bank.clock.advance(29 * 60_000);
    expect(await bank.orderPayments.standing(ORDER, 'EUR')).toMatchObject({ refunds: 'whole' });
    bank.clock.advance(60_000);
    expect(await bank.orderPayments.standing(ORDER, 'EUR')).toMatchObject({
      refunds: 'none',
      reason: 'window_closed',
    });
    // The merchant gives the money back in its panel, and records it.
    const byHand = bedWith('zibal', ['capture']);
    expect(await byHand.orderPayments.standing(ORDER, 'EUR')).toMatchObject({
      refunds: 'none',
      reason: 'not_offered',
    });
    const parted = bedWith('zarinpal', ['capture', 'refund']);
    expect(await parted.orderPayments.standing(ORDER, 'EUR')).toMatchObject({
      refunds: 'none',
      reason: 'already_refunded',
    });

    expect(await testbed().orderPayments.standing(ORDER, 'EUR')).toEqual({
      captured: money(0, 'EUR'),
      refunds: 'none',
      reason: 'manual_payment',
      sessionId: null,
    });
  });
});
