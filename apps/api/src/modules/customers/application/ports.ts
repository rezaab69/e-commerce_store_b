// What the customer use cases need (engineering standards §4): the store's customers, addresses,
// codes and sessions through repositories of the open unit of work, the secrets, the limits on
// attempts, and where events and emails go.
import type { Clock, IdGenerator, Uuid } from '@sb/core';

import type { Consent, CustomerState } from '../domain/customer.ts';
import type { Segment, SegmentFilter } from '../domain/segment.ts';
import type { CodeState } from '../domain/sign-in.ts';
import type { CustomerEventType, Happening } from '../domain/timeline.ts';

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

/** Which customers: every filter narrows the others. */
export interface CustomerFilter {
  readonly search: string | null;
  readonly state: CustomerState | null;
  readonly marketing: 'subscribed' | 'not_subscribed' | null;
  readonly tag: string | null;
  /** The conditions of a segment, as they are on `now`. */
  readonly segment: { readonly filter: SegmentFilter; readonly now: Date } | null;
}

export interface CustomerListQuery extends CustomerFilter {
  readonly limit: number;
  readonly sort: {
    readonly field: 'createdAt' | 'updatedAt';
    readonly direction: 'asc' | 'desc';
  };
  readonly after: { readonly value: Date; readonly id: Uuid } | null;
}

/** An entry of a customer's timeline (CUS-004). */
export interface TimelineEntry {
  readonly id: Uuid;
  readonly type: CustomerEventType;
  readonly message: string | null;
  readonly data: {
    readonly source?: Consent['source'];
    readonly orderId?: Uuid;
    readonly orderName?: string;
  };
  readonly actor: {
    readonly type: 'user' | 'staff' | 'app' | 'shopper' | 'system';
    readonly id: Uuid | null;
  };
  readonly createdAt: Date;
}

export interface TimelinePosition {
  readonly at: Date;
  readonly id: Uuid;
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
  /** Those that are listed, in no order. */
  byIds(ids: readonly Uuid[]): Promise<readonly CustomerRecord[]>;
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
  /** The default address of each of the customers that has one. */
  defaultAddresses(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, AddressRecord>>;
  /** With a `dedupeKey` the store has already, nothing is written. */
  insertEntry(customerId: Uuid, entry: TimelineEntry, dedupeKey: string | null): Promise<void>;
  /** The newest first. */
  entries(
    customerId: Uuid,
    after: TimelinePosition | null,
    limit: number,
  ): Promise<readonly TimelineEntry[]>;
}

export interface SegmentListQuery {
  readonly limit: number;
  readonly sort: {
    readonly field: 'name' | 'createdAt';
    readonly direction: 'asc' | 'desc';
  };
  readonly after: { readonly value: string | Date; readonly id: Uuid } | null;
  readonly search: string | null;
}

export interface SegmentRepository {
  list(query: SegmentListQuery): Promise<readonly Segment[]>;
  all(): Promise<readonly Segment[]>;
  size(): Promise<number>;
  find(id: Uuid, options: { readonly lock: boolean }): Promise<Segment | null>;
  byIds(ids: readonly Uuid[]): Promise<readonly Segment[]>;
  /** `false` when the store has a segment of this name already. */
  insert(segment: Segment): Promise<boolean>;
  /** `false` when another segment has the name. */
  update(segment: Segment): Promise<boolean>;
  /** Not a change of the segment: neither the version nor `updatedAt` moves. */
  setCount(id: Uuid, count: number, now: Date): Promise<void>;
  /** `false` while something else refers to it. */
  delete(id: Uuid): Promise<boolean>;
  /** The customers the conditions match. */
  count(filter: SegmentFilter, now: Date): Promise<number>;
  includes(filter: SegmentFilter, customerId: Uuid, now: Date): Promise<boolean>;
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
  /** Tells the other modules, and writes what the timeline says of it. */
  record(
    kind: CustomerEventKind,
    customerId: Uuid,
    by: 'context' | 'shopper',
    occurredAt: Date,
    happenings?: readonly Happening[],
  ): Promise<void>;
}

/** Makes and reads the token of the link in a marketing email. */
export interface MarketingTokens {
  create(storeId: Uuid, customerId: Uuid): string;
  /** The customer it names; `null` when the platform did not make it for this store. */
  read(storeId: Uuid, token: string): Uuid | null;
}

export interface CustomerDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly customers: () => CustomerRepository;
  readonly signIns: () => SignInRepository;
  readonly segments: () => SegmentRepository;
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

export interface SignInDependencies extends CustomerDependencies {
  readonly secrets: SignInSecrets;
  readonly codeRequests: SignInCodeRequests;
}
