// What subscription billing needs from the outside world (ADR-025): the platform's own records, in
// a transaction, and a provider that takes one payment for one invoice.
import type { Clock, IdGenerator, Money, Result, Uuid } from '@sb/core';

import type {
  BillingInterval,
  SubscriptionStatus,
  SubscriptionTerms,
} from '../domain/subscription.ts';
import type { Reminder } from '../domain/dunning.ts';
import type { PlanRecord } from './plan-catalog.ts';

export type InvoiceKind = 'start' | 'renewal' | 'upgrade' | 'interval';
type InvoiceStatus = 'open' | 'paid' | 'void';

export interface SubscriptionRecord extends SubscriptionTerms {
  readonly id: Uuid;
  readonly storeId: Uuid;
  readonly organizationId: Uuid;
  readonly plan: PlanRecord;
  /** The day of the month its periods end on. */
  readonly anchorDay: number | null;
  readonly cancelAtPeriodEnd: boolean;
  /** When it became `past_due`; kept after it ended. */
  readonly pastDueAt: Date | null;
  /** The key of the last reminder that was sent. */
  readonly lastReminder: string | null;
  /** What the next period changes to. */
  readonly next: { readonly plan: PlanRecord; readonly interval: BillingInterval } | null;
}

interface SubscriptionChanges {
  readonly planId?: Uuid;
  readonly status?: SubscriptionStatus;
  readonly trialEndsAt?: Date;
  readonly interval?: BillingInterval;
  readonly periodStart?: Date;
  readonly periodEnd?: Date;
  readonly anchorDay?: number;
  readonly cancelAtPeriodEnd?: boolean;
  readonly pastDueAt?: Date | null;
  readonly lastReminder?: string;
  /** Without it, the worker looks at the changed subscription in its next round. */
  readonly nextLookAt?: Date | null;
  readonly next?: { readonly planId: Uuid; readonly interval: BillingInterval } | null;
}

/** One side of an invoice, as it was when the invoice was made. */
export interface InvoiceParty {
  readonly name: string;
  readonly email: string;
  readonly taxId: string;
  readonly address: string;
  readonly countryCode: string;
}

export interface InvoiceRecord {
  readonly id: Uuid;
  readonly number: number;
  readonly organizationId: Uuid;
  readonly storeId: Uuid;
  readonly kind: InvoiceKind;
  readonly status: InvoiceStatus;
  readonly planId: Uuid;
  readonly planName: string;
  readonly interval: BillingInterval;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly currencyCode: string;
  readonly subtotalAmount: number;
  /** Such as `10`; `null` without tax. */
  readonly taxPercent: string | null;
  readonly taxAmount: number;
  readonly totalAmount: number;
  readonly creditAmount: number;
  readonly dueAmount: number;
  readonly buyer: InvoiceParty;
  readonly seller: InvoiceParty;
  readonly issuedAt: Date;
  readonly dueAt: Date;
  readonly paidAt: Date | null;
}

/**
 * `open`: the merchant may be on the bank's page. `taking`: the provider was asked for the money
 * and has not answered yet; its invoice can then neither be changed nor replaced.
 */
type BillingPaymentStatus = 'open' | 'taking' | 'paid' | 'failed';

export interface BillingPaymentRecord {
  readonly id: Uuid;
  readonly invoiceId: Uuid;
  readonly storeId: Uuid;
  readonly provider: string;
  readonly ref: string;
  readonly status: BillingPaymentStatus;
  readonly amount: number;
  readonly currencyCode: string;
  readonly createdAt: Date;
}

export interface BillingDetailsRecord {
  readonly organizationId: Uuid;
  readonly legalName: string;
  readonly email: string;
  readonly taxId: string;
  readonly address: string;
  readonly countryCode: string;
  readonly version: number;
}

export type BillingDetailsChanges = {
  readonly [K in Exclude<keyof BillingDetailsRecord, 'organizationId' | 'version'>]?:
    BillingDetailsRecord[K] | undefined;
};

/** The records, in one transaction. */
export interface BillingRecords {
  readonly subscriptions: {
    /** With `lock`, nobody else changes it, or makes an invoice of it, until the transaction ends. */
    find(storeId: Uuid, options?: { readonly lock?: boolean }): Promise<SubscriptionRecord | null>;
    update(id: Uuid, changes: SubscriptionChanges, now: Date): Promise<void>;
  };
  readonly plans: {
    /** The plans on offer, the cheapest first. */
    offered(): Promise<readonly PlanRecord[]>;
  };
  readonly details: {
    /** Every organization has them from its first store on. */
    find(organizationId: Uuid): Promise<BillingDetailsRecord>;
    /** `false` when `expectedVersion` is not the current one. */
    update(
      organizationId: Uuid,
      expectedVersion: number,
      changes: BillingDetailsChanges,
      now: Date,
    ): Promise<boolean>;
  };
  readonly credit: {
    balance(organizationId: Uuid, currencyCode: string): Promise<number>;
    /** `amount` is what the balance changes by, below zero when credit is used. */
    record(entry: {
      readonly id: Uuid;
      readonly organizationId: Uuid;
      readonly amount: number;
      readonly currencyCode: string;
      readonly reason: string;
      readonly invoiceId: Uuid | null;
      readonly now: Date;
    }): Promise<void>;
  };
  readonly invoices: {
    /** The next number, without a gap: its row stays locked until the transaction ends. */
    nextNumber(): Promise<number>;
    insert(invoice: InvoiceRecord): Promise<void>;
    find(storeId: Uuid, id: Uuid): Promise<InvoiceRecord | null>;
    /** The one invoice of the store that waits to be paid. */
    findOpen(storeId: Uuid): Promise<InvoiceRecord | null>;
    list(
      storeId: Uuid,
      page: {
        readonly limit: number;
        readonly after: { readonly issuedAt: Date; readonly id: Uuid } | null;
      },
    ): Promise<readonly InvoiceRecord[]>;
    markPaid(
      id: Uuid,
      paid: { readonly at: Date; readonly periodStart: Date; readonly periodEnd: Date },
    ): Promise<void>;
    markVoid(id: Uuid, now: Date): Promise<void>;
  };
  readonly payments: {
    insert(payment: BillingPaymentRecord): Promise<void>;
    find(id: Uuid): Promise<BillingPaymentRecord | null>;
    /** The payments of an invoice that may still become money, the newest first. */
    unsettled(invoiceId: Uuid): Promise<readonly BillingPaymentRecord[]>;
    /** What is paid stays paid, whatever a request that asked the provider earlier says. */
    setStatus(id: Uuid, status: BillingPaymentStatus, now: Date): Promise<void>;
  };
  /** Announces that the store's plan or the state of its subscription changed. */
  announce(storeId: Uuid, now: Date): Promise<void>;
  /** Asks for the reminder's email, in the same transaction that remembers it was sent. */
  remind(storeId: Uuid, reminder: Reminder, now: Date): Promise<void>;
  /** Into the platform's audit log, as whoever the unit of work acts for, or as the system. */
  audit(entry: {
    readonly action: string;
    readonly invoice: InvoiceRecord;
    readonly occurredAt: Date;
  }): Promise<void>;
}

export interface BillingLedger {
  /** Joins the open unit of work, or opens a transaction. */
  transaction<T>(work: (records: BillingRecords) => Promise<T>): Promise<T>;
}

/** What the worker looks for, across stores. */
export interface DueBilling {
  /** Stores whose subscription needs a look at `now`, and those with an offer that ran out. */
  subscriptions(now: Date, limit: number): Promise<readonly Uuid[]>;
  /** Invoices with a payment that was made before `before` and is not settled. */
  payments(
    before: Date,
    limit: number,
  ): Promise<readonly { readonly storeId: Uuid; readonly invoiceId: Uuid }[]>;
}

export interface BillingProviderFailure {
  readonly kind: 'refused' | 'unavailable';
  readonly code: string;
}

/**
 * Takes one payment. A payment that is not taken goes back to the payer by itself: a provider that
 * would keep it cannot be used.
 */
export interface BillingProvider {
  readonly name: string;
  create(payment: {
    readonly amount: Money;
    readonly description: string;
    readonly returnUrl: string;
    readonly reference: string;
  }): Promise<
    Result<{ readonly ref: string; readonly redirectUrl: string }, BillingProviderFailure>
  >;
  /** `held`: the money waits to be taken. */
  status(
    ref: string,
    amount: Money,
  ): Promise<Result<'waiting' | 'held' | 'taken' | 'failed', BillingProviderFailure>>;
  /** Takes the money; taking it twice takes it once. */
  take(ref: string, amount: Money): Promise<Result<'taken' | 'failed', BillingProviderFailure>>;
}

/** Holds the provider that a module above billing hands over when the application starts. */
export class BillingProviderSlot {
  #provider: BillingProvider | null = null;

  /** `null` where the platform cannot be paid. */
  set(provider: BillingProvider | null): void {
    this.#provider = provider;
  }

  get(): BillingProvider | null {
    return this.#provider;
  }
}

export interface BillingSettings {
  readonly seller: InvoiceParty;
  /** A decimal percentage, for buyers in the seller's country; `null` without tax. */
  readonly taxPercent: string | null;
  /** Where the bank sends the merchant back to. */
  readonly returnUrl: (storeId: Uuid, invoiceId: Uuid) => string;
}

export interface SubscriptionBillingDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly ledger: BillingLedger;
  readonly provider: BillingProviderSlot;
  readonly settings: BillingSettings;
  /** The limits of a plan that the store is over. */
  readonly exceeded: (storeId: Uuid, plan: PlanRecord) => Promise<readonly string[]>;
  /** Tells every process that the store's entitlements changed, once that is committed. */
  readonly changed: (storeId: Uuid) => Promise<void>;
}
