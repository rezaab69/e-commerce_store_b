// The platform's subscriptions, invoices, payments and credit (data model §3). In a store's request
// the work joins its unit of work, so the invoice and the request's audit entry commit together.
import { subscriptionChanged } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';
import {
  billingCounters,
  billingCredits,
  billingDetails,
  billingInvoices,
  billingPayments,
  plans,
  type RuntimeDatabase,
  subscriptions,
} from '@sb/db';
import { and, asc, desc, eq, inArray, isNotNull, lt, lte, ne, or, sql, sum } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { recordPlatformAudit } from '../../../runtime/audit/audit-log.ts';
import {
  asControlTransaction,
  type ControlTransaction,
} from '../../../runtime/database/control-transaction.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type {
  BillingLedger,
  BillingPaymentRecord,
  BillingRecords,
  DueBilling,
  InvoiceParty,
  InvoiceRecord,
  SubscriptionRecord,
} from '../application/billing-ports.ts';
import { RENEWAL_NOTICE_DAYS } from '../domain/subscription.ts';
import { planOf } from './postgres-plan-catalog.ts';

const nextPlans = alias(plans, 'next_plans');
/** The one row of `platform.billing_counters`. */
const INVOICE_NUMBER = 'invoice_number';

const invoiceColumns = {
  id: billingInvoices.id,
  number: billingInvoices.number,
  organizationId: billingInvoices.organizationId,
  storeId: billingInvoices.storeId,
  kind: billingInvoices.kind,
  status: billingInvoices.status,
  planId: billingInvoices.planId,
  planName: billingInvoices.planName,
  interval: billingInvoices.interval,
  periodStart: billingInvoices.periodStart,
  periodEnd: billingInvoices.periodEnd,
  currencyCode: billingInvoices.currencyCode,
  subtotalAmount: billingInvoices.subtotalAmount,
  taxPercent: billingInvoices.taxPercent,
  taxAmount: billingInvoices.taxAmount,
  totalAmount: billingInvoices.totalAmount,
  creditAmount: billingInvoices.creditAmount,
  dueAmount: billingInvoices.dueAmount,
  buyer: billingInvoices.buyer,
  seller: billingInvoices.seller,
  issuedAt: billingInvoices.issuedAt,
  dueAt: billingInvoices.dueAt,
  paidAt: billingInvoices.paidAt,
};

const paymentColumns = {
  id: billingPayments.id,
  invoiceId: billingPayments.invoiceId,
  storeId: billingPayments.storeId,
  provider: billingPayments.provider,
  ref: billingPayments.ref,
  status: billingPayments.status,
  amount: billingPayments.amount,
  currencyCode: billingPayments.currencyCode,
  createdAt: billingPayments.createdAt,
};

type InvoiceRow = Pick<typeof billingInvoices.$inferSelect, keyof typeof invoiceColumns>;
type PaymentRow = Pick<typeof billingPayments.$inferSelect, keyof typeof paymentColumns>;

// Verified boundary: ids are UUIDs of the database, and the parties are written by this file.
function invoiceOf(row: InvoiceRow): InvoiceRecord {
  return {
    ...row,
    id: row.id as Uuid,
    organizationId: row.organizationId as Uuid,
    storeId: row.storeId as Uuid,
    planId: row.planId as Uuid,
    buyer: row.buyer as InvoiceParty,
    seller: row.seller as InvoiceParty,
  };
}

function paymentOf(row: PaymentRow): BillingPaymentRecord {
  return {
    ...row,
    id: row.id as Uuid,
    invoiceId: row.invoiceId as Uuid,
    storeId: row.storeId as Uuid,
  };
}

function recordsIn(tx: ControlTransaction): BillingRecords {
  return {
    subscriptions: {
      async find(storeId, { lock = false } = {}) {
        if (lock) {
          await tx
            .select({ id: subscriptions.id })
            .from(subscriptions)
            .where(eq(subscriptions.storeId, storeId))
            .for('update');
        }
        const [row] = await tx
          .select({ subscription: subscriptions, plan: plans, next: nextPlans })
          .from(subscriptions)
          .innerJoin(plans, eq(plans.id, subscriptions.planId))
          .leftJoin(nextPlans, eq(nextPlans.id, subscriptions.nextPlanId))
          .where(eq(subscriptions.storeId, storeId));
        if (row === undefined) return null;
        const { next, plan, subscription } = row;
        return {
          id: subscription.id as Uuid,
          storeId,
          organizationId: subscription.organizationId as Uuid,
          plan: planOf(plan),
          status: subscription.status,
          interval: subscription.billingInterval,
          trialEndsAt: subscription.trialEndsAt,
          periodStart: subscription.currentPeriodStart,
          periodEnd: subscription.currentPeriodEnd,
          anchorDay: subscription.anchorDay,
          cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          next:
            next === null || subscription.nextInterval === null
              ? null
              : { plan: planOf(next), interval: subscription.nextInterval },
        } satisfies SubscriptionRecord;
      },
      async update(id, { interval, next, periodEnd, periodStart, ...changes }, now) {
        await tx
          .update(subscriptions)
          .set({
            ...changes,
            ...(interval === undefined ? {} : { billingInterval: interval }),
            ...(periodStart === undefined ? {} : { currentPeriodStart: periodStart }),
            ...(periodEnd === undefined ? {} : { currentPeriodEnd: periodEnd }),
            ...(next === undefined
              ? {}
              : { nextPlanId: next?.planId ?? null, nextInterval: next?.interval ?? null }),
            updatedAt: now,
          })
          .where(eq(subscriptions.id, id));
      },
    },
    plans: {
      async offered() {
        const rows = await tx
          .select()
          .from(plans)
          .where(eq(plans.visibility, 'public'))
          .orderBy(asc(plans.priceMonthlyAmount), asc(plans.code))
          .limit(50);
        return rows.map(planOf);
      },
    },
    details: {
      async find(organizationId) {
        const [row] = await tx
          .select({
            legalName: billingDetails.legalName,
            email: billingDetails.email,
            taxId: billingDetails.taxId,
            address: billingDetails.address,
            countryCode: billingDetails.countryCode,
            version: billingDetails.version,
          })
          .from(billingDetails)
          .where(eq(billingDetails.organizationId, organizationId));
        invariant(row !== undefined, `No billing details of ${organizationId}`);
        return { ...row, organizationId };
      },
      async update(organizationId, expectedVersion, changes, now) {
        const updated = await tx
          .update(billingDetails)
          .set({ ...changes, version: expectedVersion + 1, updatedAt: now })
          .where(
            and(
              eq(billingDetails.organizationId, organizationId),
              eq(billingDetails.version, expectedVersion),
            ),
          )
          .returning({ version: billingDetails.version });
        return updated.length > 0;
      },
    },
    credit: {
      async balance(organizationId, currencyCode) {
        const [row] = await tx
          .select({ balance: sum(billingCredits.amount).mapWith(Number) })
          .from(billingCredits)
          .where(
            and(
              eq(billingCredits.organizationId, organizationId),
              eq(billingCredits.currencyCode, currencyCode),
            ),
          );
        return row?.balance ?? 0;
      },
      async record({ now, ...entry }) {
        await tx.insert(billingCredits).values({ ...entry, createdAt: now });
      },
    },
    invoices: {
      async nextNumber() {
        const [row] = await tx
          .update(billingCounters)
          .set({ value: sql`${billingCounters.value} + 1` })
          .where(eq(billingCounters.key, INVOICE_NUMBER))
          .returning({ value: billingCounters.value });
        invariant(row !== undefined, 'The counter of invoices is missing');
        return row.value;
      },
      async insert(invoice) {
        await tx.insert(billingInvoices).values({ ...invoice, createdAt: invoice.issuedAt });
      },
      async find(storeId, id) {
        const [row] = await tx
          .select(invoiceColumns)
          .from(billingInvoices)
          .where(and(eq(billingInvoices.storeId, storeId), eq(billingInvoices.id, id)));
        return row === undefined ? null : invoiceOf(row);
      },
      async findOpen(storeId) {
        const [row] = await tx
          .select(invoiceColumns)
          .from(billingInvoices)
          .where(and(eq(billingInvoices.storeId, storeId), eq(billingInvoices.status, 'open')));
        return row === undefined ? null : invoiceOf(row);
      },
      async list(storeId, { after, limit }) {
        const rows = await tx
          .select(invoiceColumns)
          .from(billingInvoices)
          .where(
            and(
              eq(billingInvoices.storeId, storeId),
              after === null
                ? undefined
                : or(
                    lt(billingInvoices.issuedAt, after.issuedAt),
                    and(
                      eq(billingInvoices.issuedAt, after.issuedAt),
                      lt(billingInvoices.id, after.id),
                    ),
                  ),
            ),
          )
          .orderBy(desc(billingInvoices.issuedAt), desc(billingInvoices.id))
          .limit(limit);
        return rows.map(invoiceOf);
      },
      async markPaid(id, { at, periodEnd, periodStart }) {
        await tx
          .update(billingInvoices)
          .set({ status: 'paid', paidAt: at, periodStart, periodEnd })
          .where(and(eq(billingInvoices.id, id), eq(billingInvoices.status, 'open')));
      },
      async markVoid(id, now) {
        await tx
          .update(billingInvoices)
          .set({ status: 'void', voidedAt: now })
          .where(and(eq(billingInvoices.id, id), eq(billingInvoices.status, 'open')));
      },
    },
    payments: {
      async insert(payment) {
        await tx.insert(billingPayments).values({ ...payment, updatedAt: payment.createdAt });
      },
      async find(id) {
        const [row] = await tx
          .select(paymentColumns)
          .from(billingPayments)
          .where(eq(billingPayments.id, id));
        return row === undefined ? null : paymentOf(row);
      },
      async unsettled(invoiceId) {
        const rows = await tx
          .select(paymentColumns)
          .from(billingPayments)
          .where(
            and(
              eq(billingPayments.invoiceId, invoiceId),
              inArray(billingPayments.status, ['open', 'taking']),
            ),
          )
          .orderBy(desc(billingPayments.createdAt), desc(billingPayments.id))
          .limit(50);
        return rows.map(paymentOf);
      },
      async setStatus(id, status, now) {
        await tx
          .update(billingPayments)
          .set({ status, updatedAt: now })
          .where(and(eq(billingPayments.id, id), ne(billingPayments.status, 'paid')));
      },
    },
    async announce(storeId, now) {
      const [row] = await tx
        .select({ id: subscriptions.id, status: subscriptions.status, plan: plans.code })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(eq(subscriptions.storeId, storeId));
      if (row === undefined) return;
      await recordEvent(tx, subscriptionChanged, {
        storeId,
        aggregateId: row.id as Uuid,
        actor: { type: 'system', id: null },
        occurredAt: now,
        data: {
          storeId: encodeTypeId(ID_PREFIXES.store, storeId),
          plan: row.plan,
          status: row.status,
        },
      });
    },
    audit: ({ action, invoice, occurredAt }) =>
      recordPlatformAudit(tx, {
        action,
        // The gateway said so, whoever asked it.
        actor: { type: 'system', id: null },
        resourceType: 'billing_invoice',
        resourceId: invoice.id,
        summary: {
          number: invoice.number,
          kind: invoice.kind,
          plan: invoice.planName,
          interval: invoice.interval,
          total: invoice.totalAmount,
          currency: invoice.currencyCode,
        },
        occurredAt,
        organizationId: invoice.organizationId,
        storeId: invoice.storeId,
      }),
  };
}

export class PostgresBillingLedger implements BillingLedger, DueBilling {
  readonly #db: RuntimeDatabase;
  readonly #units: Pick<UnitOfWork, 'controlTransaction'>;

  constructor(db: RuntimeDatabase, units: Pick<UnitOfWork, 'controlTransaction'>) {
    this.#db = db;
    this.#units = units;
  }

  transaction<T>(work: (records: BillingRecords) => Promise<T>): Promise<T> {
    const open = this.#units.controlTransaction();
    if (open !== undefined) return work(recordsIn(open));
    return this.#db.transaction((tx) => work(recordsIn(asControlTransaction(tx))));
  }

  async subscriptions(now: Date, limit: number): Promise<readonly Uuid[]> {
    const renewals = new Date(now.getTime() + RENEWAL_NOTICE_DAYS * 24 * 60 * 60 * 1_000);
    const openRenewal = sql`exists (select 1 from ${billingInvoices} where ${billingInvoices.storeId} = ${subscriptions.storeId} and ${billingInvoices.status} = 'open')`;
    const [due, expired] = await Promise.all([
      this.#db
        .select({ storeId: subscriptions.storeId })
        .from(subscriptions)
        .where(
          and(
            isNotNull(subscriptions.currentPeriodEnd),
            or(
              // Ended, and nobody has said so yet.
              and(eq(subscriptions.status, 'active'), lte(subscriptions.currentPeriodEnd, now)),
              // To be renewed soon, without an invoice for it.
              and(
                inArray(subscriptions.status, ['active', 'past_due']),
                eq(subscriptions.cancelAtPeriodEnd, false),
                lte(subscriptions.currentPeriodEnd, renewals),
                sql`not ${openRenewal}`,
              ),
            ),
          ),
        )
        .orderBy(asc(subscriptions.currentPeriodEnd))
        .limit(limit),
      this.#db
        .select({ storeId: billingInvoices.storeId })
        .from(billingInvoices)
        .where(
          and(
            eq(billingInvoices.status, 'open'),
            inArray(billingInvoices.kind, ['start', 'upgrade', 'interval']),
            lte(billingInvoices.dueAt, now),
          ),
        )
        .orderBy(asc(billingInvoices.dueAt))
        .limit(limit),
    ]);
    // Verified boundary: store_id is a UUID column.
    return [...new Set([...due, ...expired].map(({ storeId }) => storeId as Uuid))];
  }

  async payments(before: Date, limit: number): ReturnType<DueBilling['payments']> {
    const rows = await this.#db
      .selectDistinct({
        storeId: billingPayments.storeId,
        invoiceId: billingPayments.invoiceId,
      })
      .from(billingPayments)
      .where(
        and(
          inArray(billingPayments.status, ['open', 'taking']),
          lte(billingPayments.createdAt, before),
        ),
      )
      .limit(limit);
    return rows.map((row) => ({
      storeId: row.storeId as Uuid,
      invoiceId: row.invoiceId as Uuid,
    }));
  }
}
