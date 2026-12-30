// The conformance suite of payment providers (P4.6.8; PAY-008): the same scenarios for every
// adapter, against its sandbox and against whatever stands in for it. What an adapter cannot do, by
// its capabilities, must be refused rather than half done.
import { type Money, money } from '@sb/core';
import { subtractMoney } from '@sb/pricing';
import { describe, expect, it } from 'vitest';

import type { PaymentProvider, ProviderAccount } from '../application/provider.ts';

export interface ConformanceSetup {
  readonly provider: PaymentProvider;
  readonly account: ProviderAccount;
  /** Another merchant's account at the same provider. */
  readonly stranger: ProviderAccount;
  /** An amount the provider takes, and another one. */
  readonly amount: Money;
  readonly otherAmount: Money;
  /** A reference of the provider's form that names no payment. */
  readonly unknownRef: string;
  /** Does what the shopper does on the provider's page. */
  pay(ref: string, outcome: 'approved' | 'declined'): Promise<void>;
  /** A notification about the payment, where the provider sends them. */
  notify?(
    ref: string,
    eventId: string,
  ): { readonly body: string; readonly headers: Record<string, string> };
  /** The provider with nothing at the other end. */
  readonly offline: PaymentProvider;
}

let created = 0;

export function describeProviderConformance(
  name: string,
  setup: () => ConformanceSetup,
  {
    timeout = 5_000,
    separatesMerchants = true,
    listsHeld = true,
    hasSecret = true,
  }: {
    readonly timeout?: number;
    /** `false` for a sandbox that lets any account touch any payment; reported as skipped. */
    readonly separatesMerchants?: boolean;
    /** `false` for a sandbox whose list is not of the payments made there. */
    readonly listsHeld?: boolean;
    /** `false` for a sandbox whose account is public, and so may show in an address. */
    readonly hasSecret?: boolean;
  } = {},
): void {
  describe(`${name} conforms to PaymentProvider`, { timeout }, () => {
    const newPayment = ({ amount }: ConformanceSetup) => {
      created += 1;
      return {
        amount,
        reference: `ps_conformance_${String(created)}`,
        description: 'Conformance test',
        returnUrl: 'https://example.com/checkout/return?session=1',
        idempotencyKey: `conformance-${String(created)}`,
      };
    };

    async function opened(from: ConformanceSetup) {
      const result = await from.provider.create(from.account, newPayment(from));
      if (!result.ok) throw new Error(`No payment: ${result.error.code}`);
      return { ref: result.value.ref, amount: from.amount, created: result.value };
    }

    async function approved(from: ConformanceSetup) {
      const payment = await opened(from);
      await from.pay(payment.ref, 'approved');
      return payment;
    }

    it('creates a payment the shopper still has to make', async () => {
      const from = setup();
      const { created: payment, ref } = await opened(from);

      expect(payment).toMatchObject({ status: 'requires_action', errorCode: null });
      expect(ref).not.toBe('');
      if (from.provider.capabilities.flow === 'redirect') {
        expect(new URL(payment.redirectUrl ?? '').protocol).toBe('https:');
      }
      expect(
        await from.provider.retrieve(from.account, { ref, amount: from.amount }),
      ).toMatchObject({
        ok: true,
        value: { ref, status: 'requires_action' },
      });
    });

    it('holds an approved payment until it is captured, and captures it once', async () => {
      const from = setup();
      const payment = await approved(from);

      expect(await from.provider.retrieve(from.account, payment)).toMatchObject({
        ok: true,
        value: { status: 'authorized' },
      });
      // The second time is the answer to a retry whose first answer was lost.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        expect(await from.provider.capture(from.account, payment)).toMatchObject({
          ok: true,
          value: { ref: payment.ref, status: 'captured' },
        });
      }
      expect(await from.provider.retrieve(from.account, payment)).toMatchObject({
        ok: true,
        value: { status: 'captured' },
      });
    });

    it('does not capture a payment of another amount, which stays held', async () => {
      const from = setup();
      const payment = await approved(from);

      expect(
        await from.provider.capture(from.account, { ...payment, amount: from.otherAmount }),
      ).toMatchObject({ ok: false, error: { kind: 'refused' } });
      expect(await from.provider.retrieve(from.account, payment)).toMatchObject({
        ok: true,
        value: { status: 'authorized' },
      });
    });

    it('does not capture what was not paid, or was declined', async () => {
      const from = setup();
      const unpaid = await opened(from);
      expect((await from.provider.capture(from.account, unpaid)).ok).toBe(false);

      await from.pay(unpaid.ref, 'declined');
      const captured = await from.provider.capture(from.account, unpaid);
      expect(captured.ok && captured.value.status === 'captured').toBe(false);
      const after = await from.provider.retrieve(from.account, unpaid);
      // A provider whose page stays open lets the shopper try again.
      expect(after.ok ? after.value.status : after.error).toBeOneOf(['failed', 'requires_action']);
    });

    it('cancels a payment before and after approval, but not a captured one', async () => {
      const from = setup();
      const [unpaid, held, taken] = [
        await opened(from),
        await approved(from),
        await approved(from),
      ];

      for (const payment of [unpaid, held]) {
        expect(await from.provider.cancel(from.account, payment)).toMatchObject({
          ok: true,
          value: { status: 'canceled' },
        });
        // Otherwise it is this platform's word alone, which its sessions keep.
        if (!from.provider.capabilities.cancels) continue;
        const captured = await from.provider.capture(from.account, payment);
        expect(captured.ok && captured.value.status === 'captured').toBe(false);
      }
      await from.provider.capture(from.account, taken);
      expect(await from.provider.cancel(from.account, taken)).toMatchObject({
        ok: true,
        value: { status: 'captured' },
      });
    });

    it('gives captured money back once, and a part of it only where it can', async () => {
      const from = setup();
      const payment = await approved(from);
      await from.provider.capture(from.account, payment);
      const refund = (amount: Money, key: string) =>
        from.provider.refund(from.account, payment, { amount, idempotencyKey: key });

      if (from.provider.capabilities.refunds === 'none') {
        expect(await refund(payment.amount, 'refund-0')).toMatchObject({
          ok: false,
          error: { kind: 'refused' },
        });
        return;
      }

      if (from.provider.capabilities.refunds === 'full') {
        expect(await refund(from.otherAmount, 'refund-0')).toMatchObject({
          ok: false,
          error: { kind: 'refused' },
        });
      }
      const first = await refund(payment.amount, 'refund-1');
      expect(first.ok).toBe(true);
      // The answer to a retry whose first answer was lost: the same refund.
      expect(await refund(payment.amount, 'refund-1')).toEqual(first);
      // Another one is refused; a provider that knows no keys names the only one there is.
      const second = await refund(payment.amount, 'refund-2');
      if (second.ok) expect(from.provider.capabilities.refunds).toBe('full');
      if (second.ok) expect(second).toEqual(first);
    });

    it('gives back parts, each once, up to what was captured', async () => {
      const from = setup();
      if (from.provider.capabilities.refunds !== 'partial') return;
      const payment = await approved(from);
      await from.provider.capture(from.account, payment);
      const part = money(1, payment.amount.currency);
      const refund = (of: Money, key: string) =>
        from.provider.refund(from.account, payment, { amount: of, idempotencyKey: key });

      const first = await refund(part, 'part-1');
      const again = await refund(part, 'part-1');
      expect(first.ok).toBe(true);
      expect(again).toEqual(first);
      expect(await refund(payment.amount, 'part-2')).toMatchObject({
        ok: false,
        error: { kind: 'refused' },
      });
      const rest = await refund(subtractMoney(payment.amount, part), 'part-3');
      expect(rest.ok).toBe(true);
      expect(rest).not.toEqual(first);
    });

    it('answers which payments it holds', async () => {
      const from = setup();

      expect((await from.provider.held(from.account)).ok).toBe(true);
    });

    it('answers which disputes a payment has', async () => {
      const from = setup();
      const payment = await approved(from);

      expect(await from.provider.disputes(from.account, payment)).toEqual({ ok: true, value: [] });
    });

    it.runIf(listsHeld)('lists a payment while it is held, to its merchant alone', async () => {
      const from = setup();
      if (!from.provider.capabilities.listsHeld) {
        await approved(from);
        expect(await from.provider.held(from.account)).toEqual({ ok: true, value: [] });
        return;
      }
      const unpaid = await opened(from);
      const [held, taken, returned] = [
        await approved(from),
        await approved(from),
        await approved(from),
      ];
      await from.provider.capture(from.account, taken);
      await from.provider.cancel(from.account, returned);

      const listed = await from.provider.held(from.account);
      const refs = listed.ok ? listed.value : [];
      expect(refs).toContain(held.ref);
      for (const { ref } of [unpaid, taken, returned]) expect(refs).not.toContain(ref);
      const others = await from.provider.held(from.stranger);
      expect(others.ok && others.value.includes(held.ref)).toBe(false);
    });

    it('knows nothing of a payment that does not exist', async () => {
      const from = setup();

      expect(
        await from.provider.capture(from.account, { ref: from.unknownRef, amount: from.amount }),
      ).toMatchObject({ ok: false, error: { kind: 'refused' } });
    });

    it.runIf(separatesMerchants)('knows nothing of another merchant’s payment', async () => {
      const from = setup();
      const payment = await approved(from);

      expect((await from.provider.capture(from.stranger, payment)).ok).toBe(false);
      expect(await from.provider.retrieve(from.account, payment)).toMatchObject({
        ok: true,
        value: { status: 'authorized' },
      });
    });

    it('knows its own account in both modes, and nothing else as one', () => {
      const from = setup();
      for (const { mode, credentials } of [from.account, from.stranger]) {
        expect(from.provider.accepts(mode, credentials)).toBe(true);
      }
      expect(from.provider.accepts('live', {})).toBe(false);
      expect(from.provider.identifierOf(from.account.credentials)).not.toBe('');
    });

    it('refuses an amount in a currency it does not take', async () => {
      const from = setup();
      if (from.provider.currencies === null) return;
      expect(from.provider.currencies).not.toContain('XPF');

      expect(
        await from.provider.create(from.account, {
          ...newPayment(from),
          amount: money(10_000, 'XPF'),
        }),
      ).toMatchObject({ ok: false, error: { kind: 'refused' } });
    });

    it('answers `unavailable` when nobody is there, so that asking again is safe', async () => {
      const from = setup();
      const payment = { ref: from.unknownRef, amount: from.amount };

      for (const result of [
        await from.offline.create(from.account, newPayment(from)),
        await from.offline.retrieve(from.account, payment),
        await from.offline.capture(from.account, payment),
        await from.offline.cancel(from.account, payment),
        // What a provider does not do is refused, whether anybody is there or not.
        ...(from.provider.capabilities.refunds === 'none'
          ? []
          : [
              await from.offline.refund(from.account, payment, {
                amount: from.amount,
                idempotencyKey: 'offline',
              }),
            ]),
        ...(from.provider.capabilities.listsHeld ? [await from.offline.held(from.account)] : []),
      ]) {
        expect(result).toMatchObject({ ok: false, error: { kind: 'unavailable' } });
      }
    });

    it.runIf(hasSecret)('never shows a credential in an answer', async () => {
      const from = setup();
      const payment = await approved(from);
      const answers = JSON.stringify([
        payment.created,
        await from.provider.capture(from.account, payment),
        await from.provider.capture(from.stranger, payment),
        await from.offline.retrieve(from.account, payment),
      ]);

      for (const secret of Object.values(from.account.credentials)) {
        expect(answers).not.toContain(secret);
      }
    });

    it('accepts a notification only with the account’s signature', () => {
      const from = setup();
      const parse = (body: string, headers: Record<string, string>, account = from.account) =>
        from.provider.parseNotification(account, { headers, body: Buffer.from(body) });
      if (from.notify === undefined) {
        expect(from.provider.capabilities.notifications).toBe(false);
        expect(parse('{}', {})).toBeNull();
        return;
      }
      const { body, headers } = from.notify('ref-1', 'event-1');

      expect(parse(body, headers)).toEqual({ eventId: 'event-1', ref: 'ref-1' });
      expect(parse(`${body} `, headers)).toBeNull();
      expect(parse(body, {})).toBeNull();
      expect(parse(body, headers, from.stranger)).toBeNull();
    });
  });
}
