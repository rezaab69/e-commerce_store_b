// A store's subscription and what it pays (P7-WP2; ADR-025). Choosing a plan makes an invoice, or
// changes the next period; paying the invoice is what changes the subscription. Every change locks
// the subscription first, so a merchant with two windows and the worker take their turns. The
// provider is asked outside of any transaction, and what it answers is applied once.
import {
  type AppError,
  appError,
  type CurrencyCode,
  err,
  invariant,
  money,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';
import {
  type InvoiceAmounts,
  invoiceAmounts,
  negateMoney,
  newPeriodCharge,
  parseTaxPercent,
  type TaxRate,
  upgradeCharge,
} from '@sb/pricing';

import { graceEndsAt, nextLookAt, reminderAt, reminderKey } from '../domain/dunning.ts';
import {
  type BillingInterval,
  type ChangeEffect,
  effectOf,
  firstPeriodStart,
  type Period,
  periodAfter,
  renewalIsDue,
  hasEndlessTrial,
} from '../domain/subscription.ts';
import type {
  BillingDetailsChanges,
  BillingDetailsRecord,
  BillingPaymentRecord,
  BillingRecords,
  InvoiceKind,
  InvoiceRecord,
  SubscriptionBillingDependencies,
  SubscriptionRecord,
} from './billing-ports.ts';
import type { PlanRecord } from './plan-catalog.ts';

const HOUR = 60 * 60 * 1_000;
const DAY = 24 * HOUR;
/** A price that depends on the day it was asked for holds this long. */
const QUOTE_DAYS = 3;
const START_DAYS = 14;
/** By then the bank's page has long closed. Money paid later goes back by itself. */
const PAYMENT_ENDS_AFTER = HOUR;

export interface PlanChoice {
  readonly planId: Uuid;
  readonly interval: BillingInterval;
}

export interface BillingView {
  readonly subscription: SubscriptionRecord;
  readonly plans: readonly PlanRecord[];
  readonly openInvoice: InvoiceRecord | null;
  readonly credit: { readonly amount: number; readonly currencyCode: string } | null;
  readonly canPay: boolean;
}

export interface PlanPreview {
  readonly effect: 'on_payment' | 'at_period_end' | 'none';
  readonly startsAt: Date;
  readonly currencyCode: string;
  readonly amounts: InvoiceAmounts;
  readonly exceeded: readonly string[];
}

export type PaymentOutcome = 'paid' | 'pending' | 'failed';

const conflict = (reason: string, message: string): AppError =>
  appError('conflict', message, { meta: { reason } });

const NOT_OPEN = conflict('invoice_not_open', 'This invoice is not waiting to be paid.');
const PAYMENT_UNDER_WAY = conflict(
  'payment_under_way',
  'The bank is taking a payment for this invoice. Wait a moment, then look again.',
);
const NOT_PAID_PLAN = conflict('not_subscribed', 'The store has no paid plan to cancel.');
const DEVELOPMENT_STORE = conflict(
  'development_store',
  'A development store is free and has no plan to choose.',
);
const NOTHING_TO_RESUME = conflict('not_canceling', 'The subscription is not ending.');

/** What a period of the plan costs. */
function priceOf(plan: PlanRecord, interval: BillingInterval) {
  // Verified boundary: the catalog takes only the platform's currencies.
  const currency = plan.currencyCode as CurrencyCode;
  return money(interval === 'month' ? plan.priceMonthlyAmount : plan.priceAnnualAmount, currency);
}

interface Quote {
  readonly effect: ChangeEffect;
  readonly amounts: InvoiceAmounts;
  readonly period: Period;
  readonly plan: PlanRecord;
  readonly buyer: BillingDetailsRecord;
  readonly taxPercent: string | null;
}

export class SubscriptionBilling {
  readonly #deps: SubscriptionBillingDependencies;
  readonly #taxRate: TaxRate | null;

  constructor(deps: SubscriptionBillingDependencies) {
    this.#deps = deps;
    const { taxPercent } = deps.settings;
    if (taxPercent === null) {
      this.#taxRate = null;
    } else {
      const parsed = parseTaxPercent(taxPercent);
      invariant(parsed.ok, `Not a tax percentage: ${taxPercent}`);
      this.#taxRate = parsed.value;
    }
  }

  view(storeId: Uuid): Promise<Result<BillingView, AppError>> {
    return this.#deps.ledger.transaction((records) => this.#view(records, storeId));
  }

  preview(storeId: Uuid, choice: PlanChoice): Promise<Result<PlanPreview, AppError>> {
    return this.#deps.ledger.transaction(async (records) => {
      const subscription = await records.subscriptions.find(storeId);
      if (subscription === null) return err(notFoundError('Subscription'));
      const now = this.#deps.clock.now();
      const quoted = await this.#quote(records, subscription, choice, now);
      if (!quoted.ok) return quoted;
      const { effect, amounts, period, plan } = quoted.value;
      return ok({
        effect: effect === 'none' || effect === 'at_period_end' ? effect : 'on_payment',
        startsAt: period.start,
        currencyCode: plan.currencyCode,
        amounts,
        exceeded: await this.#deps.exceeded(storeId, plan),
      });
    });
  }

  /** Chooses a plan: an invoice to pay, or another next period. Replaces a choice not paid yet. */
  choose(storeId: Uuid, choice: PlanChoice): Promise<Result<BillingView, AppError>> {
    return this.#deps.ledger.transaction(async (records) => {
      const subscription = await records.subscriptions.find(storeId, { lock: true });
      if (subscription === null) return err(notFoundError('Subscription'));
      const now = this.#deps.clock.now();
      const quoted = await this.#quote(records, subscription, choice, now);
      if (!quoted.ok) return quoted;
      const { effect, plan } = quoted.value;
      const cleared = await this.#clearOpen(records, storeId, now);
      if (!cleared.ok) return cleared;
      if (effect === 'none' || effect === 'at_period_end') {
        await records.subscriptions.update(
          subscription.id,
          {
            next: effect === 'none' ? null : { planId: plan.id, interval: choice.interval },
            cancelAtPeriodEnd: false,
          },
          now,
        );
        // The renewal's invoice may have been the one just replaced.
        if (await this.#renew(records, storeId, now)) await this.#deps.changed(storeId);
      } else {
        // The credit of the replaced invoice is back: what is left to pay is worked out again.
        const fresh = await this.#quote(records, subscription, choice, now);
        invariant(fresh.ok, 'The plan was on offer a moment ago');
        if (await this.#issue(records, subscription, effect, fresh.value, choice.interval, now)) {
          await this.#deps.changed(storeId);
        }
      }
      return this.#view(records, storeId);
    });
  }

  cancel(storeId: Uuid): Promise<Result<BillingView, AppError>> {
    return this.#deps.ledger.transaction(async (records) => {
      const subscription = await records.subscriptions.find(storeId, { lock: true });
      if (subscription === null) return err(notFoundError('Subscription'));
      if (subscription.status !== 'active') return err(NOT_PAID_PLAN);
      const now = this.#deps.clock.now();
      const cleared = await this.#clearOpen(records, storeId, now);
      if (!cleared.ok) return cleared;
      await records.subscriptions.update(
        subscription.id,
        { cancelAtPeriodEnd: true, next: null },
        now,
      );
      return this.#view(records, storeId);
    });
  }

  /**
   * The store was closed: what waits to be paid is withdrawn and nothing more is asked for. An
   * owner who reopens it in time has the rest of the period they paid for.
   */
  stop(storeId: Uuid): Promise<Result<void, AppError>> {
    return this.#deps.ledger.transaction(async (records) => {
      const subscription = await records.subscriptions.find(storeId, { lock: true });
      if (subscription === null) return ok(undefined);
      const now = this.#deps.clock.now();
      const cleared = await this.#clearOpen(records, storeId, now);
      if (!cleared.ok) return cleared;
      if (subscription.status === 'active') {
        const changes = { cancelAtPeriodEnd: true, next: null };
        await records.subscriptions.update(subscription.id, changes, now);
      }
      return ok(undefined);
    });
  }

  resume(storeId: Uuid): Promise<Result<BillingView, AppError>> {
    return this.#deps.ledger.transaction(async (records) => {
      const subscription = await records.subscriptions.find(storeId, { lock: true });
      if (subscription === null) return err(notFoundError('Subscription'));
      if (subscription.status !== 'active' || !subscription.cancelAtPeriodEnd) {
        return err(NOTHING_TO_RESUME);
      }
      const now = this.#deps.clock.now();
      await records.subscriptions.update(subscription.id, { cancelAtPeriodEnd: false }, now);
      if (await this.#renew(records, storeId, now)) await this.#deps.changed(storeId);
      return this.#view(records, storeId);
    });
  }

  details(storeId: Uuid): Promise<Result<BillingDetailsRecord, AppError>> {
    return this.#deps.ledger.transaction(async (records) => {
      const subscription = await records.subscriptions.find(storeId);
      if (subscription === null) return err(notFoundError('Subscription'));
      return ok(await records.details.find(subscription.organizationId));
    });
  }

  updateDetails(
    storeId: Uuid,
    expectedVersion: number,
    changes: BillingDetailsChanges,
  ): Promise<
    Result<
      { readonly kind: 'updated' | 'conflict'; readonly details: BillingDetailsRecord },
      AppError
    >
  > {
    return this.#deps.ledger.transaction(async (records) => {
      const subscription = await records.subscriptions.find(storeId);
      if (subscription === null) return err(notFoundError('Subscription'));
      const { organizationId } = subscription;
      const updated = await records.details.update(
        organizationId,
        expectedVersion,
        changes,
        this.#deps.clock.now(),
      );
      return ok({
        kind: updated ? 'updated' : 'conflict',
        details: await records.details.find(organizationId),
      });
    });
  }

  invoices(
    storeId: Uuid,
    page: Parameters<BillingRecords['invoices']['list']>[1],
  ): Promise<readonly InvoiceRecord[]> {
    return this.#deps.ledger.transaction((records) => records.invoices.list(storeId, page));
  }

  async invoice(storeId: Uuid, invoiceId: Uuid): Promise<Result<InvoiceRecord, AppError>> {
    const invoice = await this.#deps.ledger.transaction((records) =>
      records.invoices.find(storeId, invoiceId),
    );
    return invoice === null ? err(notFoundError('Invoice')) : ok(invoice);
  }

  /**
   * A bank page for the invoice. Call it outside any unit of work: the provider is asked between
   * two transactions. A page nobody uses costs nothing.
   */
  async startPayment(
    storeId: Uuid,
    invoiceId: Uuid,
  ): Promise<Result<{ readonly redirectUrl: string }, AppError>> {
    const { clock, ids, ledger, settings } = this.#deps;
    const provider = this.#deps.provider.get();
    if (provider === null) return err(unavailable());
    const invoice = await this.invoice(storeId, invoiceId);
    if (!invoice.ok) return invoice;
    if (invoice.value.status !== 'open') return err(NOT_OPEN);
    const { dueAmount, currencyCode, planName } = invoice.value;
    const paymentId = ids.next();
    const created = await provider.create({
      amount: money(dueAmount, currencyCode as CurrencyCode),
      description: `${invoiceName(invoice.value)} ${planName}`,
      returnUrl: settings.returnUrl(storeId, invoiceId),
      reference: paymentId,
    });
    if (!created.ok) return err(unavailable());
    // Replaced while the provider was asked: nobody is sent to pay it.
    return ledger.transaction(async (records) => {
      await records.subscriptions.find(storeId, { lock: true });
      const current = await records.invoices.find(storeId, invoiceId);
      if (current?.status !== 'open') return err(NOT_OPEN);
      await records.payments.insert({
        id: paymentId,
        invoiceId,
        storeId,
        provider: provider.name,
        ref: created.value.ref,
        status: 'open',
        amount: dueAmount,
        currencyCode,
        createdAt: clock.now(),
      });
      return ok({ redirectUrl: created.value.redirectUrl });
    });
  }

  /**
   * Asks the provider about every payment of the invoice that is not settled, and takes the money
   * of one that was made. Outside any unit of work, as `startPayment`.
   */
  async confirm(storeId: Uuid, invoiceId: Uuid): Promise<Result<PaymentOutcome, AppError>> {
    const found = await this.#deps.ledger.transaction(async (records) => ({
      invoice: await records.invoices.find(storeId, invoiceId),
      payments: await records.payments.unsettled(invoiceId),
    }));
    if (found.invoice === null) return err(notFoundError('Invoice'));
    let outcome: PaymentOutcome = found.invoice.status === 'paid' ? 'paid' : 'failed';
    for (const payment of found.payments) {
      const each = await this.#settle(payment);
      if (each === 'paid') outcome = 'paid';
      else if (each === 'pending' && outcome !== 'paid') outcome = 'pending';
    }
    return ok(outcome);
  }

  /** For the worker: what time alone changes. The invoice of a renewal, and a period that ended. */
  async tick(storeId: Uuid): Promise<void> {
    const applied = await this.#deps.ledger.transaction(async (records) => {
      const now = this.#deps.clock.now();
      const subscription = await records.subscriptions.find(storeId, { lock: true });
      if (subscription === null) return false;
      const open = await records.invoices.findOpen(storeId);
      if (open !== null && open.kind !== 'renewal' && open.dueAt.getTime() <= now.getTime()) {
        // It stays while the bank takes a payment for it.
        await this.#clearOpen(records, storeId, now);
      }
      if (this.#deps.provider.get() === null) {
        // Nobody can pay, so nobody is asked to and nothing ends.
        const later = new Date(now.getTime() + DAY);
        await records.subscriptions.update(subscription.id, { nextLookAt: later }, now);
        return false;
      }
      const renewed = await this.#renew(records, storeId, now);
      await this.#end(records, storeId, now);
      await this.#remind(records, storeId, now);
      return renewed;
    });
    if (applied) await this.#deps.changed(storeId);
  }

  async #settle(payment: BillingPaymentRecord): Promise<PaymentOutcome> {
    const { clock, ids, ledger } = this.#deps;
    const provider = this.#deps.provider.get();
    if (provider?.name !== payment.provider) return 'pending';
    const setStatus = (status: BillingPaymentRecord['status']) =>
      ledger.transaction((records) => records.payments.setStatus(payment.id, status, clock.now()));

    const amount = money(payment.amount, payment.currencyCode as CurrencyCode);
    const known = await provider.status(payment.ref, amount);
    if (!known.ok) return 'pending';
    if (known.value === 'failed') {
      await setStatus('failed');
      return 'failed';
    }
    if (known.value === 'waiting') {
      if (clock.now().getTime() - payment.createdAt.getTime() < PAYMENT_ENDS_AFTER)
        return 'pending';
      await setStatus('failed');
      return 'failed';
    }
    if (known.value === 'held') {
      const claim = await ledger.transaction(async (records) => {
        await records.subscriptions.find(payment.storeId, { lock: true });
        const settled = await this.#settledAs(records, payment.id);
        if (settled !== null) return settled;
        const invoice = await records.invoices.find(payment.storeId, payment.invoiceId);
        const others = await records.payments.unsettled(payment.invoiceId);
        // Paid in two windows: the second waits until it is known what became of the first.
        if (others.some(({ id, status }) => status === 'taking' && id !== payment.id)) {
          return 'pending';
        }
        const wanted = invoice?.status === 'open' && invoice.dueAmount === payment.amount;
        // Not taken, the money goes back to the merchant.
        await records.payments.setStatus(payment.id, wanted ? 'taking' : 'failed', clock.now());
        return wanted ? 'taking' : 'failed';
      });
      if (claim !== 'taking') return claim;
      const taken = await provider.take(payment.ref, amount);
      // No answer: it may have been taken. The next look asks how it stands.
      if (!taken.ok) return 'pending';
      if (taken.value === 'failed') {
        await setStatus('failed');
        return 'failed';
      }
    }
    const applied = await ledger.transaction(async (records) => {
      const subscription = await records.subscriptions.find(payment.storeId, { lock: true });
      // Somebody who asked at the same time was first: the money counts once.
      if ((await this.#settledAs(records, payment.id)) === 'paid') return false;
      const invoice = await records.invoices.find(payment.storeId, payment.invoiceId);
      invariant(subscription !== null && invoice !== null, 'A payment has its invoice');
      await records.payments.setStatus(payment.id, 'paid', clock.now());
      if (invoice.status === 'open') {
        await this.#apply(records, subscription, invoice, clock.now());
        return true;
      }
      // Taken outside the platform, as in the gateway's own panel: it is the organization's.
      await records.credit.record({
        id: ids.next(),
        organizationId: invoice.organizationId,
        amount: payment.amount,
        currencyCode: payment.currencyCode,
        reason: 'payment_without_invoice',
        invoiceId: invoice.id,
        now: clock.now(),
      });
      return true;
    });
    if (applied) await this.#deps.changed(payment.storeId);
    return 'paid';
  }

  /** What became of a payment meanwhile, read under the subscription's lock; `null`: nothing yet. */
  async #settledAs(records: BillingRecords, id: Uuid): Promise<'paid' | 'failed' | null> {
    const status = (await records.payments.find(id))?.status;
    return status === 'paid' || status === 'failed' ? status : null;
  }

  /** What a paid invoice makes of the subscription. */
  async #apply(
    records: BillingRecords,
    subscription: SubscriptionRecord,
    invoice: InvoiceRecord,
    now: Date,
  ): Promise<void> {
    const { interval, kind, planId } = invoice;
    const period = this.#paidPeriod(subscription, invoice, now);
    await records.invoices.markPaid(invoice.id, {
      at: now,
      periodStart: period.start,
      periodEnd: period.end,
    });
    await records.audit({ action: 'billing_invoice.paid', invoice, occurredAt: now });
    await records.subscriptions.update(
      subscription.id,
      kind === 'upgrade'
        ? { planId, next: null, cancelAtPeriodEnd: false }
        : {
            planId,
            interval,
            status: 'active',
            periodStart: period.start,
            periodEnd: period.end,
            next: null,
            cancelAtPeriodEnd: false,
            pastDueAt: null,
            ...(kind === 'renewal' ? {} : { anchorDay: period.start.getUTCDate() }),
          },
      now,
    );
    await records.announce(invoice.storeId, now);
  }

  #paidPeriod(subscription: SubscriptionRecord, invoice: InvoiceRecord, now: Date): Period {
    const { interval, kind, periodEnd, periodStart } = invoice;
    if (kind === 'upgrade' || kind === 'renewal') return { start: periodStart, end: periodEnd };
    // A first period, or another interval, starts when it is paid, if that is later than planned;
    // but not for days that were used without paying.
    const late = subscription.status !== 'past_due' && periodStart.getTime() < now.getTime();
    const start = kind === 'interval' || late ? now : periodStart;
    return periodAfter(start, interval, start.getUTCDate());
  }

  /**
   * The invoice of the next period, a week before it starts, unless it is there. Whether it is
   * paid already, as with `#issue`.
   */
  async #renew(records: BillingRecords, storeId: Uuid, now: Date): Promise<boolean> {
    const subscription = await records.subscriptions.find(storeId, { lock: true });
    if (subscription === null || subscription.cancelAtPeriodEnd) return false;
    const { interval, periodEnd, status } = subscription;
    if (status !== 'active' && status !== 'past_due') return false;
    if (periodEnd === null || interval === null || !renewalIsDue(periodEnd, now)) return false;
    if ((await records.invoices.findOpen(storeId)) !== null) return false;
    const terms = subscription.next ?? { plan: subscription.plan, interval };
    const buyer = await records.details.find(subscription.organizationId);
    const quote = await this.#amounts(
      records,
      buyer,
      terms.plan,
      priceOf(terms.plan, terms.interval),
    );
    return this.#issue(
      records,
      subscription,
      'renewal',
      {
        ...quote,
        effect: 'start',
        plan: terms.plan,
        period: periodAfter(
          periodEnd,
          terms.interval,
          subscription.anchorDay ?? periodEnd.getUTCDate(),
        ),
      },
      terms.interval,
      now,
    );
  }

  /**
   * What ended without being paid for (BIL-005): a trial or a period, which starts the grace
   * period, and the grace period, which ends the subscription.
   */
  async #end(records: BillingRecords, storeId: Uuid, now: Date): Promise<void> {
    const subscription = await records.subscriptions.find(storeId);
    if (subscription === null) return;
    const { cancelAtPeriodEnd, id, periodEnd, status, trialEndsAt } = subscription;
    const isOver = (date: Date | null): boolean => date !== null && date <= now;
    if (status === 'active' && cancelAtPeriodEnd && isOver(periodEnd)) {
      await records.subscriptions.update(id, { status: 'canceled' }, now);
    } else if (
      (status === 'trialing' && isOver(trialEndsAt)) ||
      (status === 'active' && isOver(periodEnd))
    ) {
      await records.subscriptions.update(id, { status: 'past_due', pastDueAt: now }, now);
    } else if (status === 'past_due' && isOver(graceEndsAt(subscription))) {
      // While the bank takes a payment, the store is about to be paid for: the next look decides.
      const cleared = await this.#clearOpen(records, storeId, now);
      if (!cleared.ok) return;
      await records.subscriptions.update(id, { status: 'canceled' }, now);
    } else {
      return;
    }
    await records.announce(storeId, now);
  }

  /** Sends the reminder that is right now, once, and says when to look again. */
  async #remind(records: BillingRecords, storeId: Uuid, now: Date): Promise<void> {
    const subscription = await records.subscriptions.find(storeId);
    if (subscription === null) return;
    const open = await records.invoices.findOpen(storeId);
    const reminder = reminderAt(subscription, { hasRenewal: open?.kind === 'renewal', now });
    const isNew = reminder !== null && reminderKey(reminder) !== subscription.lastReminder;
    if (isNew) await records.remind(storeId, reminder, now);
    await records.subscriptions.update(
      subscription.id,
      {
        nextLookAt: nextLookAt(subscription, now),
        ...(isNew ? { lastReminder: reminderKey(reminder) } : {}),
      },
      now,
    );
  }

  /** Withdraws the invoice that waits to be paid, and gives its credit back. */
  async #clearOpen(
    records: BillingRecords,
    storeId: Uuid,
    now: Date,
  ): Promise<Result<void, AppError>> {
    const open = await records.invoices.findOpen(storeId);
    if (open === null) return ok(undefined);
    const payments = await records.payments.unsettled(open.id);
    if (payments.some(({ status }) => status === 'taking')) return err(PAYMENT_UNDER_WAY);
    await records.invoices.markVoid(open.id, now);
    if (open.creditAmount > 0) {
      await records.credit.record({
        id: this.#deps.ids.next(),
        organizationId: open.organizationId,
        amount: open.creditAmount,
        currencyCode: open.currencyCode,
        reason: 'invoice_void',
        invoiceId: open.id,
        now,
      });
    }
    return ok(undefined);
  }

  async #quote(
    records: BillingRecords,
    subscription: SubscriptionRecord,
    { planId, interval }: PlanChoice,
    now: Date,
  ): Promise<Result<Quote, AppError>> {
    if (hasEndlessTrial(subscription)) return err(DEVELOPMENT_STORE);
    const plan =
      subscription.plan.id === planId
        ? subscription.plan
        : (await records.plans.offered()).find(({ id }) => id === planId);
    if (
      plan === undefined ||
      (subscription.status === 'trialing' && plan.visibility === 'legacy')
    ) {
      return err(
        validationError([
          { path: 'planId', code: 'not_offered', message: 'This plan is not on offer.' },
        ]),
      );
    }
    const price = priceOf(plan, interval);
    const { plan: current } = subscription;
    const sameCurrency = current.currencyCode === plan.currencyCode;
    const paid =
      subscription.interval === null || !sameCurrency
        ? null
        : {
            planId: current.id,
            interval: subscription.interval,
            price: priceOf(current, subscription.interval).amount,
          };
    const effect = effectOf(subscription, paid, { planId, interval, price: price.amount }, now);
    const running =
      subscription.periodStart === null || subscription.periodEnd === null
        ? null
        : { start: subscription.periodStart, end: subscription.periodEnd };
    const buyer = await records.details.find(subscription.organizationId);
    const amountsOf = (subtotal: typeof price) => this.#amounts(records, buyer, plan, subtotal);
    const zero = money(0, price.currency);

    if (effect === 'start') {
      const start = firstPeriodStart(subscription, now);
      const period = periodAfter(start, interval, start.getUTCDate());
      return ok({ effect, plan, period, ...(await amountsOf(price)) });
    }
    invariant(running !== null && paid !== null, 'A running subscription has a period and a price');
    const currentPrice = priceOf(current, paid.interval);
    if (effect === 'upgrade') {
      const charge = upgradeCharge(currentPrice, price, running, now);
      return ok({
        effect,
        plan,
        period: { start: now, end: running.end },
        ...(await amountsOf(charge)),
      });
    }
    if (effect === 'interval') {
      const { charge } = newPeriodCharge(currentPrice, price, running, now);
      const period = periodAfter(now, interval, now.getUTCDate());
      return ok({ effect, plan, period, ...(await amountsOf(charge)) });
    }
    return ok({
      effect,
      plan,
      period: { start: effect === 'none' ? running.start : running.end, end: running.end },
      ...(await amountsOf(zero)),
    });
  }

  async #amounts(
    records: BillingRecords,
    buyer: BillingDetailsRecord,
    plan: PlanRecord,
    subtotal: ReturnType<typeof priceOf>,
  ): Promise<Pick<Quote, 'amounts' | 'buyer' | 'taxPercent'>> {
    const { seller, taxPercent } = this.#deps.settings;
    const taxed = this.#taxRate !== null && buyer.countryCode === seller.countryCode;
    const balance = await records.credit.balance(buyer.organizationId, plan.currencyCode);
    return {
      buyer,
      taxPercent: taxed ? taxPercent : null,
      amounts: invoiceAmounts(
        subtotal,
        taxed ? this.#taxRate : null,
        money(balance, subtotal.currency),
      ),
    };
  }

  /** Makes the invoice. One with nothing left to pay is paid at once: then the answer is `true`. */
  async #issue(
    records: BillingRecords,
    subscription: SubscriptionRecord,
    kind: InvoiceKind,
    { amounts, buyer, period, plan, taxPercent }: Quote,
    interval: BillingInterval,
    now: Date,
  ): Promise<boolean> {
    const { ids, settings } = this.#deps;
    const { organizationId, storeId } = subscription;
    const days = kind === 'start' ? START_DAYS : QUOTE_DAYS;
    const invoice: InvoiceRecord = {
      id: ids.next(),
      number: await records.invoices.nextNumber(),
      organizationId,
      storeId,
      kind,
      status: 'open',
      planId: plan.id,
      planName: plan.name,
      interval,
      periodStart: period.start,
      periodEnd: period.end,
      currencyCode: plan.currencyCode,
      subtotalAmount: amounts.subtotal.amount,
      taxPercent,
      taxAmount: amounts.tax.amount,
      totalAmount: amounts.total.amount,
      creditAmount: amounts.credit.amount,
      dueAmount: amounts.due.amount,
      buyer: {
        name: buyer.legalName,
        email: buyer.email,
        taxId: buyer.taxId,
        address: buyer.address,
        countryCode: buyer.countryCode,
      },
      seller: settings.seller,
      issuedAt: now,
      dueAt: kind === 'renewal' ? period.start : new Date(now.getTime() + days * DAY),
      paidAt: null,
    };
    await records.invoices.insert(invoice);
    if (invoice.creditAmount > 0) {
      await records.credit.record({
        id: ids.next(),
        organizationId,
        amount: negateMoney(amounts.credit).amount,
        currencyCode: invoice.currencyCode,
        reason: 'invoice',
        invoiceId: invoice.id,
        now,
      });
    }
    if (invoice.dueAmount > 0) return false;
    await this.#apply(records, subscription, invoice, now);
    return true;
  }

  async #view(records: BillingRecords, storeId: Uuid): Promise<Result<BillingView, AppError>> {
    const subscription = await records.subscriptions.find(storeId);
    if (subscription === null) return err(notFoundError('Subscription'));
    const { currencyCode } = subscription.plan;
    const balance = await records.credit.balance(subscription.organizationId, currencyCode);
    return ok({
      subscription,
      plans: await records.plans.offered(),
      openInvoice: await records.invoices.findOpen(storeId),
      credit: balance === 0 ? null : { amount: balance, currencyCode },
      canPay: this.#deps.provider.get() !== null,
    });
  }
}

const unavailable = (): AppError =>
  appError('provider_unavailable', 'The bank’s gateway does not answer. Try again in a moment.');

/** An invoice's number as people write it: `SB-2027-000042`. */
export function invoiceName({
  number,
  issuedAt,
}: Pick<InvoiceRecord, 'number' | 'issuedAt'>): string {
  return `SB-${String(issuedAt.getUTCFullYear())}-${String(number).padStart(6, '0')}`;
}
