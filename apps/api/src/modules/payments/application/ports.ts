// What the payment use cases need (engineering standards §4): the store's payment tables through
// repositories of the open unit of work, a place for credentials, the outbox and the worker.
import type { Clock, IdGenerator, Money, Uuid } from '@sb/core';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { PaymentMethod, PaymentMode } from '../domain/method.ts';
import type { LedgerEntry, SessionStatus } from '../domain/session.ts';
import type { ProviderHealth } from './health.ts';
import type {
  PaymentProviders,
  ProviderCredentials,
  ProviderDispute,
  ProviderOutcome,
  ProviderRisk,
} from './provider.ts';

/** Credentials as they are stored. */
export interface SealedCredentials {
  readonly ciphertext: Buffer;
  readonly keyId: string;
}

/** Seals credentials for one payment method; what is sealed for one does not open for another. */
export interface CredentialVault {
  seal(storeId: Uuid, methodId: Uuid, credentials: ProviderCredentials): Promise<SealedCredentials>;
  open(storeId: Uuid, methodId: Uuid, sealed: SealedCredentials): Promise<ProviderCredentials>;
}

export interface MethodRepository {
  /** One change of the store's methods at a time, until the unit ends. */
  lock(): Promise<void>;
  /** In the order shoppers see them. */
  list(): Promise<readonly PaymentMethod[]>;
  find(id: Uuid): Promise<PaymentMethod | null>;
  credentials(id: Uuid): Promise<SealedCredentials | null>;
  /** `false` when the store has the provider in this mode. */
  insert(method: PaymentMethod, credentials: SealedCredentials | null): Promise<boolean>;
  /** Without `credentials`, the stored ones stay. */
  update(method: PaymentMethod, credentials?: SealedCredentials): Promise<void>;
  /** Disables the provider's other methods. */
  disableOthers(method: Pick<PaymentMethod, 'id' | 'provider'>, now: Date): Promise<void>;
  isUsed(id: Uuid): Promise<boolean>;
  delete(id: Uuid): Promise<void>;
}

/** One attempt to pay for a cart. */
export interface PaymentSession {
  readonly id: Uuid;
  readonly cartId: Uuid;
  readonly methodId: Uuid;
  readonly provider: string;
  readonly mode: PaymentMode;
  /** The provider's identifier; `null` until it has answered. */
  readonly providerRef: string | null;
  readonly status: SessionStatus;
  readonly amount: Money;
  readonly idempotencyKey: string;
  readonly redirectUrl: string | null;
  readonly errorCode: string | null;
  /** What the provider thinks of the payment; `null` when it says nothing. */
  readonly risk: ProviderRisk | null;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface SessionRepository {
  find(id: Uuid): Promise<PaymentSession | null>;
  findByKey(idempotencyKey: string): Promise<PaymentSession | null>;
  findByRef(provider: string, ref: string): Promise<PaymentSession | null>;
  /** Leased until `leasedUntil`; `false` when the idempotency key is taken. */
  insert(session: PaymentSession, leasedUntil: Date): Promise<boolean>;
  /** Takes the lease of a session nobody holds, and returns the session; `null` when held. */
  lease(id: Uuid, now: Date, until: Date): Promise<PaymentSession | null>;
  release(id: Uuid): Promise<void>;
  /** The session, locked until the unit ends. */
  lock(id: Uuid): Promise<PaymentSession | null>;
  save(session: PaymentSession): Promise<void>;
  /** The methods, enabled or not, that a payment was started with since `since`. */
  methodsUsedSince(since: Date): Promise<readonly Uuid[]>;
  /** Sessions without an outcome past their end, oldest first. */
  overdue(before: Date, limit: number): Promise<readonly Uuid[]>;
}

export interface TransactionRecord {
  readonly id: Uuid;
  readonly kind: LedgerEntry['kind'];
  /** A refund the provider has not decided yet is in its order, not here (P4-WP9). */
  readonly status: LedgerEntry['status'] | 'pending';
  readonly sessionId: Uuid;
  readonly amount: Money;
  readonly provider: string;
  readonly providerRef: string;
  readonly errorCode: string | null;
  readonly processedAt: Date;
}

/** A transaction as its order shows it. */
export interface OrderTransactionRecord extends Omit<TransactionRecord, 'sessionId'> {
  /** `null` for a payment staff received outside the platform. */
  readonly sessionId: Uuid | null;
}

export interface TransactionLedger {
  /**
   * Records it once per reference and kind. A capture or void names its authorization, and a refund
   * the payment it gives back, whose order it belongs to.
   */
  record(transaction: TransactionRecord): Promise<void>;
  ofSession(sessionId: Uuid): Promise<readonly TransactionRecord[]>;
  /** The oldest first. */
  ofOrder(orderId: Uuid): Promise<readonly OrderTransactionRecord[]>;
  /** Records money staff received or gave back themselves, once per reference and kind. */
  recordByHand(
    payment: Pick<
      TransactionRecord,
      'id' | 'provider' | 'providerRef' | 'amount' | 'processedAt'
    > & {
      readonly orderId: Uuid;
      readonly kind: 'sale' | 'refund';
      /** The payment a refund gives back. */
      readonly parentId: Uuid | null;
    },
  ): Promise<void>;
  /** The order a session paid for; `null` while there is none. */
  orderOf(sessionId: Uuid): Promise<Uuid | null>;
  /** Names the order a session's transactions belong to, those to come excepted. */
  assignOrder(sessionId: Uuid, orderId: Uuid): Promise<void>;
}

/** A dispute as it is kept: a provider's, with its reference, or one staff recorded of an order. */
export interface PaymentDispute extends Omit<ProviderDispute, 'ref'> {
  readonly id: Uuid;
  /** Of one staff recorded; else the ledger knows the order of the payment. */
  readonly orderId: Uuid | null;
  readonly sessionId: Uuid | null;
  readonly provider: string;
  readonly providerRef: string | null;
  readonly updatedAt: Date;
  readonly closedAt: Date | null;
}

export interface DisputeRepository {
  /** Those staff recorded and those of the order's payments; the oldest first. */
  ofOrder(orderId: Uuid): Promise<readonly PaymentDispute[]>;
  ofSession(sessionId: Uuid): Promise<readonly PaymentDispute[]>;
  insert(dispute: PaymentDispute): Promise<void>;
  update(dispute: PaymentDispute): Promise<void>;
}

export type NotificationStatus =
  'received' | 'verified' | 'processed' | 'ignored' | 'rejected' | 'duplicate';

export interface StoredNotification {
  readonly id: Uuid;
  readonly methodId: Uuid;
  readonly provider: string;
  readonly providerRef: string | null;
  readonly status: NotificationStatus;
}

export interface NotificationRepository {
  insert(notification: {
    readonly id: Uuid;
    readonly methodId: Uuid;
    readonly provider: string;
    readonly payload: string;
    readonly receivedAt: Date;
  }): Promise<void>;
  /**
   * Names the event of a notification whose signature was right. The identifier of the
   * notification to process: this one, or an earlier one of the same event.
   */
  verify(id: Uuid, event: { readonly eventId: string; readonly ref: string }): Promise<Uuid>;
  find(id: Uuid): Promise<StoredNotification | null>;
  settle(id: Uuid, status: NotificationStatus, now: Date): Promise<void>;
  /** Deletes up to `limit` received before `before`; how many. */
  purge(before: Date, limit: number): Promise<number>;
}

export type PaymentEventKind = 'authorized' | 'captured' | 'failed';

export interface PaymentEvents {
  record(kind: PaymentEventKind, session: PaymentSession, occurredAt: Date): Promise<void>;
  /** A provider reports a dispute, or another state of one. */
  disputed(
    session: PaymentSession,
    dispute: PaymentDispute,
    about: { readonly orderId: Uuid | null; readonly isNew: boolean },
  ): Promise<void>;
}

/** What operators see of payments: numbers alone, by provider and mode (infrastructure §8). */
export interface PaymentMeasures {
  /** A payment came to this state; counted once the open unit has committed. */
  moved(session: PaymentSession): Promise<void>;
  /** A provider was asked: whether it did it, said no, or gave no answer. */
  asked(session: Pick<PaymentSession, 'provider' | 'mode'>, outcome: ProviderOutcome): void;
}

/** The worker, told once the open unit has committed. */
export interface PaymentWork {
  /** Asks the provider about the session after a while. */
  check(sessionId: Uuid, delayMs: number): Promise<void>;
  processNotification(notificationId: Uuid): Promise<void>;
}

/** Units of work of a store; `isOpen` guards calls to a provider. */
export interface PaymentUnits {
  run<T>(context: StoreContext, fn: () => Promise<T>): Promise<T>;
  isOpen(): boolean;
}

export interface MethodDependencies {
  readonly clock: Clock;
  readonly health: ProviderHealth;
  readonly ids: IdGenerator;
  readonly providers: PaymentProviders;
  readonly vault: CredentialVault;
  readonly methods: () => MethodRepository;
}

export interface SessionDependencies {
  readonly clock: Clock;
  readonly health: ProviderHealth;
  readonly ids: IdGenerator;
  readonly providers: PaymentProviders;
  readonly vault: CredentialVault;
  readonly units: PaymentUnits;
  readonly methods: () => MethodRepository;
  readonly sessions: () => SessionRepository;
  readonly ledger: () => TransactionLedger;
  readonly disputes: () => DisputeRepository;
  readonly events: PaymentEvents;
  readonly measures: PaymentMeasures;
  readonly work: PaymentWork;
}

export interface NotificationDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly providers: PaymentProviders;
  readonly vault: CredentialVault;
  readonly units: PaymentUnits;
  readonly methods: () => MethodRepository;
  readonly sessions: () => SessionRepository;
  readonly notifications: () => NotificationRepository;
  readonly work: PaymentWork;
}
