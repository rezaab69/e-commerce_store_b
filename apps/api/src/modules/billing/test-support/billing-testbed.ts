// Subscription billing over memory, for unit tests (testing strategy §7). The locks and the
// constraints are proven against PostgreSQL by subscription-billing.int.test.ts.
import type { Entitlements } from '@sb/contracts';
import {
  createUuidV7Generator,
  invariant,
  type ManualClock,
  manualClock,
  money,
  type Uuid,
} from '@sb/core';
import { sumMoney } from '@sb/pricing';

import {
  type BillingDetailsRecord,
  type BillingLedger,
  type BillingPaymentRecord,
  type BillingProvider,
  type BillingProviderFailure,
  BillingProviderSlot,
  type BillingRecords,
  type BillingSettings,
  type InvoiceRecord,
  type SubscriptionRecord,
} from '../application/billing-ports.ts';
import type { PlanRecord } from '../application/plan-catalog.ts';
import { SubscriptionBilling } from '../application/subscription-billing.ts';

const START = '2027-01-01T09:00:00.000Z';

/** A gateway whose payers do what the test says. */
class FakeBillingProvider implements BillingProvider {
  readonly name = 'fake';
  readonly payments = new Map<string, 'waiting' | 'held' | 'taken' | 'failed'>();
  readonly created: Parameters<BillingProvider['create']>[0][] = [];
  /** What `take` answers next instead of taking, one each; `after` takes the money all the same. */
  readonly failures: (BillingProviderFailure & { readonly after?: boolean })[] = [];
  taken = 0;

  create(payment: Parameters<BillingProvider['create']>[0]): ReturnType<BillingProvider['create']> {
    this.created.push(payment);
    const ref = `ref-${String(this.created.length)}`;
    this.payments.set(ref, 'waiting');
    return Promise.resolve({
      ok: true,
      value: { ref, redirectUrl: `https://bank.test/${ref}` },
    });
  }

  status(ref: string): ReturnType<BillingProvider['status']> {
    const status = this.payments.get(ref);
    invariant(status !== undefined, `No payment ${ref}`);
    return Promise.resolve({ ok: true, value: status });
  }

  take(ref: string): ReturnType<BillingProvider['take']> {
    const failure = this.failures.shift();
    if (failure === undefined || failure.after === true) {
      if (this.payments.get(ref) !== 'taken') this.taken += 1;
      this.payments.set(ref, 'taken');
    }
    return Promise.resolve(
      failure === undefined
        ? { ok: true, value: 'taken' as const }
        : { ok: false, error: { kind: failure.kind, code: failure.code } },
    );
  }

  /** The merchant pays the newest payment page. */
  pay(): void {
    this.payments.set(`ref-${String(this.created.length)}`, 'held');
  }
}

export interface BillingTestbed {
  /** `<plan> <status>` for each `subscription.changed`. */
  readonly announced: string[];
  readonly audited: string[];
  readonly billing: SubscriptionBilling;
  readonly changed: Uuid[];
  readonly clock: ManualClock;
  readonly credit: { readonly amount: number; readonly reason: string }[];
  readonly invoices: InvoiceRecord[];
  readonly ledger: BillingLedger;
  readonly payments: BillingPaymentRecord[];
  readonly plans: Record<'starter' | 'growth' | 'pro', PlanRecord>;
  readonly provider: FakeBillingProvider;
  /** `<kind> <date>` for each reminder asked for. */
  readonly reminded: string[];
  readonly slot: BillingProviderSlot;
  readonly storeId: Uuid;
  /** When the worker looks at the subscription next. */
  nextLook(): Date | null;
  details(): BillingDetailsRecord;
  readonly subscription: () => SubscriptionRecord;
  /** Chooses a plan and pays its invoice, as a merchant does. */
  readonly subscribe: (planId: Uuid, interval?: 'month' | 'year') => Promise<void>;
}

export function billingTestbed(settings: Partial<BillingSettings> = {}): BillingTestbed {
  const ids = createUuidV7Generator();
  const clock = manualClock(START);
  const provider = new FakeBillingProvider();
  const slot = new BillingProviderSlot();
  slot.set(provider);
  const storeId = ids.next();
  const organizationId = ids.next();

  /** Prices in whole rials. */
  const plan = (code: string, monthly: number): PlanRecord => ({
    id: ids.next(),
    code,
    name: code,
    version: 1,
    priceMonthlyAmount: monthly * 100,
    priceAnnualAmount: monthly * 1_000,
    currencyCode: 'IRR',
    entitlements: {} as Entitlements,
    visibility: 'public',
    createdAt: clock.now(),
  });
  const plans = {
    starter: plan('starter', 3_000),
    growth: plan('growth', 6_000),
    pro: plan('pro', 9_000),
  };
  let subscription: SubscriptionRecord = {
    id: ids.next(),
    storeId,
    organizationId,
    plan: plans.growth,
    status: 'trialing',
    interval: null,
    trialEndsAt: new Date('2027-01-15T09:00:00.000Z'),
    periodStart: null,
    periodEnd: null,
    anchorDay: null,
    cancelAtPeriodEnd: false,
    pastDueAt: null,
    lastReminder: null,
    next: null,
  };
  let details: BillingDetailsRecord = {
    organizationId,
    legalName: 'Northwind',
    email: 'ada@example.com',
    taxId: '',
    address: '',
    countryCode: 'IR',
    version: 1,
  };
  const invoices: InvoiceRecord[] = [];
  const payments: BillingPaymentRecord[] = [];
  const credit: { readonly amount: number; readonly reason: string }[] = [];
  let queue: Promise<unknown> = Promise.resolve();
  const audited: string[] = [];
  const announced: string[] = [];
  const reminded: string[] = [];
  let nextLook: Date | null = clock.now();
  const changed: Uuid[] = [];

  const planById = (id: Uuid): PlanRecord => {
    const found = Object.values(plans).find((each) => each.id === id);
    invariant(found !== undefined, 'No such plan');
    return found;
  };
  const replaceInvoice = (id: Uuid, changes: Partial<InvoiceRecord>): void => {
    const index = invoices.findIndex((invoice) => invoice.id === id);
    const found = invoices[index];
    invariant(found !== undefined, 'No such invoice');
    invoices[index] = { ...found, ...changes };
  };

  const records: BillingRecords = {
    subscriptions: {
      find: (id) => Promise.resolve(id === storeId ? subscription : null),
      update: (_id, { next, nextLookAt = clock.now(), planId, ...changes }) => {
        nextLook = nextLookAt;
        subscription = {
          ...subscription,
          ...changes,
          ...(planId === undefined ? {} : { plan: planById(planId) }),
          ...(next === undefined
            ? {}
            : { next: next === null ? null : { ...next, plan: planById(next.planId) } }),
        };
        return Promise.resolve();
      },
    },
    plans: { offered: () => Promise.resolve(Object.values(plans)) },
    details: {
      find: () => Promise.resolve(details),
      update: (_id, version, changes) => {
        if (version !== details.version) return Promise.resolve(false);
        // Fields that are not sent are absent, never undefined.
        details = {
          ...details,
          ...(changes as Partial<typeof details>),
          version: version + 1,
        };
        return Promise.resolve(true);
      },
    },
    credit: {
      balance: () =>
        Promise.resolve(
          sumMoney(
            'IRR',
            credit.map(({ amount }) => money(amount, 'IRR')),
          ).amount,
        ),
      record: ({ amount, reason }) => {
        credit.push({ amount, reason });
        return Promise.resolve();
      },
    },
    invoices: {
      nextNumber: () => Promise.resolve(invoices.length + 1),
      insert: (invoice) => {
        invariant(
          !invoices.some(({ status }) => status === 'open'),
          'A store has one open invoice',
        );
        invoices.push(invoice);
        return Promise.resolve();
      },
      find: (_store, id) => Promise.resolve(invoices.find((each) => each.id === id) ?? null),
      findOpen: () => Promise.resolve(invoices.find(({ status }) => status === 'open') ?? null),
      list: () => Promise.resolve([...invoices].reverse()),
      markPaid: (id, { at, ...period }) => {
        replaceInvoice(id, { status: 'paid', paidAt: at, ...period });
        return Promise.resolve();
      },
      markVoid: (id) => {
        replaceInvoice(id, { status: 'void' });
        return Promise.resolve();
      },
    },
    payments: {
      insert: (payment) => {
        payments.push(payment);
        return Promise.resolve();
      },
      find: (id) => Promise.resolve(payments.find((payment) => payment.id === id) ?? null),
      unsettled: (invoiceId) =>
        Promise.resolve(
          payments
            .filter(
              (each) =>
                each.invoiceId === invoiceId &&
                (each.status === 'open' || each.status === 'taking'),
            )
            .reverse(),
        ),
      setStatus: (id, status) => {
        const index = payments.findIndex((payment) => payment.id === id);
        const found = payments[index];
        invariant(found !== undefined, 'No such payment');
        if (found.status !== 'paid') payments[index] = { ...found, status };
        return Promise.resolve();
      },
    },
    announce: () => {
      const { plan: current, status } = subscription;
      announced.push(`${current.code} ${status}`);
      return Promise.resolve();
    },
    remind: (_store, { date, kind }) => {
      reminded.push(`${kind} ${date.toISOString().slice(0, 10)}`);
      return Promise.resolve();
    },
    audit: ({ action }) => {
      audited.push(action);
      return Promise.resolve();
    },
  };

  const ledger: BillingLedger = {
    // One after the other, as the lock on the subscription makes them in the database.
    transaction: (work) => {
      const done = queue.then(() => work(records));
      queue = done.catch(() => undefined);
      return done;
    },
  };
  const billing = new SubscriptionBilling({
    clock,
    ids,
    ledger,
    provider: slot,
    settings: {
      seller: {
        name: 'StoreBuilder',
        email: 'billing@example.com',
        taxId: '1',
        address: 'Tehran',
        countryCode: 'IR',
      },
      taxPercent: null,
      returnUrl: (store, invoice) => `https://admin.test/${store}/${invoice}`,
      ...settings,
    },
    exceeded: () => Promise.resolve(['products.max']),
    changed: (id) => {
      changed.push(id);
      return Promise.resolve();
    },
  });

  return {
    announced,
    audited,
    billing,
    changed,
    clock,
    credit,
    invoices,
    ledger,
    payments,
    plans,
    provider,
    reminded,
    slot,
    storeId,
    nextLook: () => nextLook,
    details: () => details,
    subscription: () => subscription,
    async subscribe(planId, interval = 'month') {
      const chosen = await billing.choose(storeId, { planId, interval });
      invariant(chosen.ok && chosen.value.openInvoice !== null, 'There is nothing to pay');
      const { id } = chosen.value.openInvoice;
      const page = await billing.startPayment(storeId, id);
      invariant(page.ok, 'There is no page to pay on');
      provider.pay();
      const paid = await billing.confirm(storeId, id);
      invariant(paid.ok && paid.value === 'paid', 'It was not paid');
    },
  };
}
