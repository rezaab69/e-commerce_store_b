// What the customer use cases need (engineering standards §4): the store's customers, addresses,
// codes and sessions through repositories of the open unit of work, the secrets, the limits on
// attempts, and where events and emails go.
import type { Clock, IdGenerator, Uuid } from '@sb/core';

import type { Consent, CustomerState } from '../domain/customer.ts';
import type { CodeState } from '../domain/sign-in.ts';

export interface CustomerRecord {
  readonly id: Uuid;
  /** Null only once erased. */
  readonly email: string | null;
  readonly phone: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly locale: string | null;
  readonly state: CustomerState;
  readonly consent: Consent;
  readonly tags: readonly string[];
  readonly note: string;
  readonly ordersCount: number;
  readonly totalSpentAmount: number;
  readonly lastOrderAt: Date | null;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface AddressFields {
  readonly firstName: string;
  readonly lastName: string;
  readonly company: string;
  readonly address1: string;
  readonly address2: string;
  readonly city: string;
  readonly regionCode: string;
  readonly postalCode: string;
  readonly countryCode: string;
  readonly phone: string;
}

export interface AddressRecord extends AddressFields {
  readonly id: Uuid;
  readonly isDefault: boolean;
  readonly createdAt: Date;
}

export interface CustomerListQuery {
  readonly limit: number;
  readonly sort: {
    readonly field: 'createdAt' | 'updatedAt';
    readonly direction: 'asc' | 'desc';
  };
  readonly after: { readonly value: Date; readonly id: Uuid } | null;
  readonly search: string | null;
  readonly state: CustomerState | null;
}

/** What a customer's orders add up to. */
export interface OrderTotals {
  readonly ordersCount: number;
  readonly totalSpentAmount: number;
  readonly lastOrderAt: Date | null;
}

export interface CustomerRepository {
  /** Erased customers are not listed. */
  list(query: CustomerListQuery): Promise<readonly CustomerRecord[]>;
  /** With `lock`, the row stays locked until the unit ends. An erased customer is not found. */
  find(id: Uuid, options: { readonly lock: boolean }): Promise<CustomerRecord | null>;
  /** Locked: the caller is about to sign the customer in, or to match an order to them. */
  findByEmail(email: string): Promise<CustomerRecord | null>;
  /** `false` when the store has a customer of this email already; nothing is written then. */
  insert(customer: CustomerRecord): Promise<boolean>;
  /** Replaces what may change; `false` when another customer of the store has the email. */
  update(customer: CustomerRecord): Promise<boolean>;
  /** Not a change of the customer: neither the version nor `updatedAt` moves. */
  setOrderTotals(id: Uuid, totals: OrderTotals): Promise<void>;
  /** The default first, then the oldest. */
  addresses(customerId: Uuid): Promise<readonly AddressRecord[]>;
  insertAddress(customerId: Uuid, address: AddressRecord): Promise<void>;
  updateAddress(id: Uuid, address: AddressFields, now: Date): Promise<void>;
  /** Makes this the customer's only default. */
  setDefaultAddress(customerId: Uuid, id: Uuid, now: Date): Promise<void>;
  deleteAddress(id: Uuid): Promise<void>;
}

export interface CodeRecord extends CodeState {
  readonly id: Uuid;
  readonly email: string;
}

export interface SessionRecord {
  readonly id: Uuid;
  readonly customerId: Uuid;
  readonly tokenHash: string;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
}

export interface SignInRepository {
  insertCode(code: CodeRecord, now: Date): Promise<void>;
  findCode(id: Uuid): Promise<CodeRecord | null>;
  /** The newest code of the email, locked, so that attempts at once are counted one by one. */
  newestCode(email: string): Promise<CodeRecord | null>;
  setCodeHash(id: Uuid, codeHash: string): Promise<void>;
  countAttempt(id: Uuid): Promise<void>;
  consumeCode(id: Uuid, now: Date): Promise<void>;
  insertSession(
    session: SessionRecord & { readonly ip: string | null; readonly userAgent: string | null },
    now: Date,
  ): Promise<void>;
  findSession(tokenHash: string): Promise<SessionRecord | null>;
  revokeSession(tokenHash: string, now: Date): Promise<void>;
  revokeSessionsOf(customerId: Uuid, now: Date): Promise<void>;
  /** Deletes codes and sessions that ended before `before`; answers how many. */
  deleteEnded(before: Date, limit: number): Promise<number>;
}

export type CustomerEventKind = 'created' | 'updated';

/** Who caused an event: staff and the system come from the unit's context, a shopper is named. */
export interface CustomerEvents {
  record(
    kind: CustomerEventKind,
    customerId: Uuid,
    by: 'context' | 'shopper',
    occurredAt: Date,
  ): Promise<void>;
}

export interface CustomerDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly customers: () => CustomerRepository;
  readonly signIns: () => SignInRepository;
  readonly events: CustomerEvents;
}

export interface SignInSecrets {
  /** Six random digits. */
  createCode(): string;
  /** What is kept of a code: useless without the server's key, as six digits are soon guessed. */
  hashCode(codeId: Uuid, code: string): string;
  /** In constant time. */
  matchesCode(codeId: Uuid, code: string, hash: string): boolean;
  createToken(): { readonly token: string; readonly hash: string };
  hashToken(token: string): string;
}

export interface AttemptRule {
  readonly limit: number;
  readonly windowSeconds: number;
}

export interface SignInLimiter {
  /** Counts an attempt; answers the seconds to wait when it is one too many, else `null`. */
  hit(
    subject: {
      readonly action: 'request' | 'attempt';
      readonly scope: 'email' | 'ip';
      /** The store, for an email: each store counts on its own. */
      readonly value: string;
    },
    rule: AttemptRule,
  ): Promise<number | null>;
}

export interface SignInCodeRequests {
  /** Has the worker make and send the code once the unit has committed. */
  request(codeId: Uuid): Promise<void>;
}

export interface SignInCodeEmail {
  readonly to: string;
  readonly code: string;
  readonly storeName: string;
  readonly locale: string;
}

export interface SignInCodeSender {
  send(email: SignInCodeEmail): Promise<void>;
}

export interface SignInDependencies extends CustomerDependencies {
  readonly secrets: SignInSecrets;
  readonly codeRequests: SignInCodeRequests;
}
