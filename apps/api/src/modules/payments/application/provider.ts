// `PaymentProvider`, the port behind which every payment gateway sits (PAY-001; commerce flows §5;
// ADR-008, ADR-021). An adapter talks to one provider's API with the merchant's own account. It holds
// no state and reads no table: what it needs comes with each call. Every adapter passes the
// conformance suite (test-support/provider-conformance.ts).
//
// Every call goes over the network, so none is made inside a unit of work.
import type { Money, Result } from '@sb/core';

import type { PaymentMode } from '../domain/method.ts';

/** What a provider can do; the rest of the platform asks these, never a provider's name. */
interface ProviderCapabilities {
  /** `redirect`: the shopper pays on the provider's page; `hosted_fields`: in its fields on ours. */
  readonly flow: 'redirect' | 'hosted_fields';
  /** Apple Pay, Google Pay and their like (CHK-009). */
  readonly wallets: boolean;
  /** Whether an approved payment can wait for days before it is captured (PAY-009). */
  readonly manualCapture: boolean;
  /** How long it then waits before the provider gives it back; `null` when it cannot wait. */
  readonly holdHours: number | null;
  /**
   * Whether a payment that is not taken can be given up at the provider. Where it cannot, `cancel`
   * says only that nobody here will take it, and paid money goes back to the shopper by itself: a
   * provider that keeps such money cannot be offered.
   */
  readonly cancels: boolean;
  /** Whether `held` can say what is paid and not taken; otherwise it answers an empty list. */
  readonly listsHeld: boolean;
  /** `none`: the merchant gives money back at the provider, and records it (P4.9.3). */
  readonly refunds: 'none' | 'full' | 'partial';
  /** How long after the capture a refund is possible; `null` without a limit. */
  readonly refundWindowMinutes: number | null;
  /** Whether it notifies the platform. One that does not is asked instead. */
  readonly notifications: boolean;
  /** Whether `disputes` can say who asked their bank for the money back; else the list is empty. */
  readonly disputes: boolean;
}

export type ProviderCredentials = Readonly<Record<string, string>>;

/** The merchant's account at the provider, for one call. */
export interface ProviderAccount {
  readonly mode: PaymentMode;
  readonly credentials: ProviderCredentials;
}

/** A payment as the provider knows it. */
export interface ProviderPaymentRef {
  readonly ref: string;
  readonly amount: Money;
}

/** What the provider thinks of a payment (PAY-010); one that says nothing leaves it out. */
export interface ProviderRisk {
  readonly level: 'normal' | 'elevated' | 'high';
  /** In the provider's words or codes, for staff; nothing of the card or the shopper. */
  readonly reasons: readonly string[];
}

/** A shopper asked their bank for the money of a captured payment back. */
export interface ProviderDispute {
  readonly ref: string;
  readonly status: 'needs_response' | 'under_review' | 'won' | 'lost';
  readonly reason: 'fraudulent' | 'not_received' | 'not_as_described' | 'duplicate' | 'other';
  readonly amount: Money;
  readonly respondBy: Date | null;
  readonly openedAt: Date;
}

export interface ProviderPayment {
  readonly ref: string;
  readonly status: 'requires_action' | 'authorized' | 'captured' | 'failed' | 'canceled';
  /** Where the shopper pays, while they still have to and the provider has a page for it. */
  readonly redirectUrl: string | null;
  /** The provider's code of a failure. */
  readonly errorCode: string | null;
  readonly risk?: ProviderRisk;
}

/**
 * `unavailable`: no answer, or none that can be trusted; asking again is safe. `refused`: the
 * provider said no, and will again. `code` is the provider's own and never holds a credential.
 */
export interface ProviderFailure {
  readonly kind: 'unavailable' | 'refused';
  readonly code: string;
  /**
   * The provider answers, but not this account or about this payment for now, as after too many
   * attempts. It says nothing of the provider: other stores go on offering it.
   */
  readonly isThrottled?: true;
}

/** How a call went, for the provider's health and the metrics. */
export type ProviderOutcome = 'done' | ProviderFailure['kind'] | 'throttled';

export function outcomeOf(answer: Result<unknown, ProviderFailure>): ProviderOutcome {
  if (answer.ok) return 'done';
  return answer.error.isThrottled === true ? 'throttled' : answer.error.kind;
}

export interface NewProviderPayment {
  readonly amount: Money;
  /** What the merchant sees beside the payment in the provider's own dashboard. */
  readonly reference: string;
  readonly description: string;
  /** Where the provider sends the shopper back to. */
  readonly returnUrl: string;
  /** The same key never makes two payments, where the provider knows keys. */
  readonly idempotencyKey: string;
}

export interface ProviderNotification {
  /** The provider's identifier of the event: the same for a repeated one. */
  readonly eventId: string;
  /** The payment it is about; what it says of it is never trusted, the provider is asked. */
  readonly ref: string;
}

export interface PaymentProvider {
  /** Stored with every payment: never changed. */
  readonly name: string;
  readonly capabilities: ProviderCapabilities;
  /** The currencies it takes, by ISO 4217 code; `null` for any. */
  readonly currencies: readonly string[] | null;
  /** The credential whose end the merchant recognizes the account by. */
  identifierOf(credentials: ProviderCredentials): string;
  /** Whether the credentials have the provider's form and are of this mode; nobody is asked. */
  accepts(mode: PaymentMode, credentials: ProviderCredentials): boolean;
  create(
    account: ProviderAccount,
    payment: NewProviderPayment,
  ): Promise<Result<ProviderPayment, ProviderFailure>>;
  retrieve(
    account: ProviderAccount,
    payment: ProviderPaymentRef,
  ): Promise<Result<ProviderPayment, ProviderFailure>>;
  /**
   * Takes the money of an approved payment. Refused when the payment is of another amount; the same
   * answer again when it is captured already.
   */
  capture(
    account: ProviderAccount,
    payment: ProviderPaymentRef,
  ): Promise<Result<ProviderPayment, ProviderFailure>>;
  /** Gives up a payment that is not captured; the answer says so when it was captured already. */
  cancel(
    account: ProviderAccount,
    payment: ProviderPaymentRef,
  ): Promise<Result<ProviderPayment, ProviderFailure>>;
  /**
   * Gives captured money back, all of it or, where the provider can, a part. The same key gives the
   * same answer and moves no more money.
   */
  refund(
    account: ProviderAccount,
    payment: ProviderPaymentRef,
    refund: { readonly amount: Money; readonly idempotencyKey: string },
  ): Promise<Result<{ readonly ref: string }, ProviderFailure>>;
  /**
   * The payments of the account that are paid, but neither taken nor given back, as far as the
   * provider lists them; for the reconciliation. The account may be used outside the platform too,
   * so some of them may be nobody's here.
   */
  held(account: ProviderAccount): Promise<Result<readonly string[], ProviderFailure>>;
  /** The disputes of a payment as they are now, for a provider that has them. */
  disputes(
    account: ProviderAccount,
    payment: ProviderPaymentRef,
  ): Promise<Result<readonly ProviderDispute[], ProviderFailure>>;
  /**
   * Whether the address the provider sent the shopper back to says that they did not pay. Anyone can
   * write such an address: it is a reason to give the payment up at the provider, never an outcome.
   */
  gaveUp(returned: URLSearchParams): boolean;
  /** What a notification says; `null` when its signature is not the account's. */
  parseNotification(
    account: ProviderAccount,
    request: {
      readonly headers: Readonly<Record<string, string | string[] | undefined>>;
      readonly body: Buffer;
    },
  ): ProviderNotification | null;
}

/** The adapters of this process by name. */
export type PaymentProviders = ReadonlyMap<string, PaymentProvider>;
