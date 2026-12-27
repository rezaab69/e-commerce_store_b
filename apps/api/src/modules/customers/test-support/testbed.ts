// In-memory adapters of the customer ports, for the use-case unit tests (testing strategy §7).
// Locks, constraints, the outbox and row-level security are proven by the integration tests
// against PostgreSQL.
import { createUuidV7Generator, type ManualClock, manualClock, type Uuid } from '@sb/core';

import { CustomerUseCases } from '../application/customers.ts';
import { CustomerTransfer } from '../application/customer-transfer.ts';
import { EmailPreferences, MarketingAudience } from '../application/email-preferences.ts';
import { NewsletterSignUp } from '../application/newsletter.ts';
import { OrderCustomers } from '../application/order-customers.ts';
import { PersonalData, PersonalDataUseCases } from '../application/personal-data.ts';
import type {
  AddressRecord,
  CodeRecord,
  CustomerRecord,
  CustomerRepository,
  SegmentRepository,
  SessionRecord,
  SignInRepository,
  TimelineEntry,
} from '../application/ports.ts';
import { CustomerSegments, SegmentUseCases } from '../application/segments.ts';
import type { Segment, SegmentCondition, SegmentFilter } from '../domain/segment.ts';
import type { Happening } from '../domain/timeline.ts';
import { SignInUseCases } from '../application/sign-in.ts';

interface CustomerTestbed {
  readonly clock: ManualClock;
  /** What happened and who caused it, such as `created by shopper`. */
  readonly events: readonly string[];
  /** The codes asked for, which the worker would send. */
  readonly requested: readonly Uuid[];
  readonly useCases: CustomerUseCases;
  readonly signIn: SignInUseCases;
  readonly orders: OrderCustomers;
  readonly newsletter: NewsletterSignUp;
  readonly segments: SegmentUseCases;
  readonly membership: CustomerSegments;
  readonly transfer: CustomerTransfer;
  readonly preferences: EmailPreferences;
  readonly audience: MarketingAudience;
  /** Of the customers module alone: a test registers the other holders. */
  readonly holders: PersonalData;
  readonly personalData: PersonalDataUseCases;
  /** The customers' timelines, oldest first: such as `subscribed (checkout)`. */
  readonly told: readonly string[];
  /** Whether a discount refers to a segment. */
  readonly inUse: Set<Uuid>;
}

/** Tags, orders and consent, which the use cases' tests need; the SQL knows every condition. */
function holds(customer: CustomerRecord, { field, value }: SegmentCondition): boolean {
  if (field === 'tag') return customer.tags.includes(value);
  if (field === 'ordersCount') return customer.ordersCount >= value;
  return field === 'marketing' && customer.consent.accepted === (value === 'subscribed');
}

const matches = (customer: CustomerRecord, { match, conditions }: SegmentFilter): boolean =>
  match === 'all'
    ? conditions.every((condition) => holds(customer, condition))
    : conditions.some((condition) => holds(customer, condition));

/** One store's customers, codes and sessions. */
export function customerTestbed(start = new Date('2026-12-22T10:00:00.000Z')): CustomerTestbed {
  const clock = manualClock(start);
  const ids = createUuidV7Generator({ clock });
  const customers = new Map<Uuid, CustomerRecord>();
  const addresses = new Map<Uuid, AddressRecord & { readonly customerId: Uuid }>();
  const codes: CodeRecord[] = [];
  const sessions = new Map<string, SessionRecord>();
  const events: string[] = [];
  const entries: { customerId: Uuid; entry: TimelineEntry; key: string | null }[] = [];
  const segments = new Map<Uuid, Segment>();
  const inUse = new Set<Uuid>();
  const told: string[] = [];
  const requested: Uuid[] = [];
  let made = 0;

  const taken = (email: string | null, except: Uuid) =>
    [...customers.values()].some((other) => other.email === email && other.id !== except);
  const addressesOf = (customerId: Uuid) =>
    [...addresses.values()]
      .filter((address) => address.customerId === customerId)
      .toSorted(
        (a, b) =>
          Number(b.isDefault) - Number(a.isDefault) ||
          a.createdAt.getTime() - b.createdAt.getTime(),
      );

  const repository: CustomerRepository = {
    list: ({ limit, marketing, segment, after }) =>
      Promise.resolve(
        [...customers.values()]
          .filter(({ id }) => after === null || id > after.id)
          .filter(
            ({ consent }) =>
              marketing === null || consent.accepted === (marketing === 'subscribed'),
          )
          .filter((customer) => segment === null || matches(customer, segment.filter))
          .slice(0, limit),
      ),
    byIds: (ids) => Promise.resolve([...customers.values()].filter(({ id }) => ids.includes(id))),
    find: (id) => Promise.resolve(customers.get(id) ?? null),
    findByEmail: (email) =>
      Promise.resolve([...customers.values()].find((one) => one.email === email) ?? null),
    insert: (customer) => {
      if (taken(customer.email, customer.id)) return Promise.resolve(false);
      customers.set(customer.id, customer);
      return Promise.resolve(true);
    },
    update: (customer) => {
      if (taken(customer.email, customer.id)) return Promise.resolve(false);
      customers.set(customer.id, customer);
      return Promise.resolve(true);
    },
    setOrderTotals: (id, totals) => {
      const customer = customers.get(id);
      if (customer !== undefined) customers.set(id, { ...customer, ...totals });
      return Promise.resolve();
    },
    addresses: (customerId) => Promise.resolve(addressesOf(customerId)),
    insertAddress: (customerId, address) => {
      addresses.set(address.id, { ...address, customerId });
      return Promise.resolve();
    },
    updateAddress: (id, fields) => {
      const address = addresses.get(id);
      if (address !== undefined) addresses.set(id, { ...address, ...fields });
      return Promise.resolve();
    },
    setDefaultAddress: (customerId, id) => {
      for (const address of addressesOf(customerId)) {
        addresses.set(address.id, { ...address, customerId, isDefault: address.id === id });
      }
      return Promise.resolve();
    },
    deleteAddress: (id) => {
      addresses.delete(id);
      return Promise.resolve();
    },
    defaultAddresses: (ids) =>
      Promise.resolve(
        new Map(
          [...addresses.values()]
            .filter(({ customerId, isDefault }) => isDefault && ids.includes(customerId))
            .map((address) => [address.customerId, address]),
        ),
      ),
    insertEntry: (customerId, entry, key) => {
      if (key === null || !entries.some((known) => known.key === key)) {
        entries.push({ customerId, entry, key });
      }
      return Promise.resolve();
    },
    entries: (customerId, _after, limit) =>
      Promise.resolve(
        entries
          .filter((known) => known.customerId === customerId)
          .map(({ entry }) => entry)
          .toReversed()
          .slice(0, limit),
      ),
  };

  const named = (segment: Segment) =>
    [...segments.values()].some(
      ({ id, name }) => id !== segment.id && name.toLowerCase() === segment.name.toLowerCase(),
    );
  const write = (segment: Segment) => {
    if (named(segment)) return Promise.resolve(false);
    segments.set(segment.id, segment);
    return Promise.resolve(true);
  };
  const members = (filter: SegmentFilter) =>
    [...customers.values()].filter((customer) => matches(customer, filter));
  const segmentRepository: SegmentRepository = {
    list: ({ limit }) => Promise.resolve([...segments.values()].slice(0, limit)),
    all: () => Promise.resolve([...segments.values()]),
    size: () => Promise.resolve(segments.size),
    find: (id) => Promise.resolve(segments.get(id) ?? null),
    byIds: (ids) => Promise.resolve([...segments.values()].filter(({ id }) => ids.includes(id))),
    insert: write,
    update: write,
    setCount: (id, customersCount, countedAt) => {
      const segment = segments.get(id);
      if (segment !== undefined) segments.set(id, { ...segment, customersCount, countedAt });
      return Promise.resolve();
    },
    delete: (id) => Promise.resolve(!inUse.has(id) && segments.delete(id)),
    count: (filter) => Promise.resolve(members(filter).length),
    includes: (filter, id) =>
      Promise.resolve(members(filter).some((customer) => customer.id === id)),
  };

  const changeCode = (id: Uuid, change: (code: CodeRecord) => Partial<CodeRecord>) => {
    const index = codes.findIndex((code) => code.id === id);
    const code = codes[index];
    if (code !== undefined) codes[index] = { ...code, ...change(code) };
    return Promise.resolve();
  };

  const signIns: SignInRepository = {
    insertCode: (code) => {
      codes.push(code);
      return Promise.resolve();
    },
    findCode: (id) => Promise.resolve(codes.find((code) => code.id === id) ?? null),
    newestCode: (email) => Promise.resolve(codes.findLast((code) => code.email === email) ?? null),
    setCodeHash: (id, codeHash) => changeCode(id, () => ({ codeHash })),
    countAttempt: (id) => changeCode(id, ({ attempts }) => ({ attempts: attempts + 1 })),
    consumeCode: (id, now) => changeCode(id, () => ({ consumedAt: now })),
    insertSession: (session) => {
      sessions.set(session.tokenHash, session);
      return Promise.resolve();
    },
    findSession: (hash) => Promise.resolve(sessions.get(hash) ?? null),
    revokeSession: (hash, now) => {
      const session = sessions.get(hash);
      if (session !== undefined) sessions.set(hash, { ...session, revokedAt: now });
      return Promise.resolve();
    },
    revokeSessionsOf: (customerId, now) => {
      for (const [hash, session] of sessions) {
        if (session.customerId === customerId) sessions.set(hash, { ...session, revokedAt: now });
      }
      return Promise.resolve();
    },
    deleteEnded: (before) => {
      const ended = [...sessions].filter(([, { expiresAt }]) => expiresAt < before);
      for (const [hash] of ended) sessions.delete(hash);
      return Promise.resolve(ended.length);
    },
  };

  const shared = {
    clock,
    ids,
    customers: () => repository,
    signIns: () => signIns,
    segments: () => segmentRepository,
    events: {
      record: (
        kind: string,
        _id: Uuid,
        by: string,
        _at: Date,
        happenings: readonly Happening[] = [],
      ) => {
        events.push(`${kind} by ${by}`);
        told.push(
          ...happenings.map((what) =>
            'source' in what ? `${what.type} (${what.source})` : what.type,
          ),
        );
        return Promise.resolve();
      },
    },
  };
  const marketing = {
    ...shared,
    tokens: {
      create: (storeId: Uuid, customerId: Uuid) => `${storeId}.${customerId}`,
      read: (storeId: Uuid, token: string) => {
        const [store, customer] = token.split('.');
        return store === storeId && customer !== undefined ? (customer as Uuid) : null;
      },
    },
  };
  const holders = new PersonalData();
  return {
    holders,
    personalData: new PersonalDataUseCases(
      {
        ...shared,
        holdCopies: () => Promise.resolve(void events.push('copies held')),
        forgetResponses: (email) => Promise.resolve(void events.push(`responses about ${email}`)),
      },
      holders,
    ),
    clock,
    events,
    requested,
    told,
    inUse,
    segments: new SegmentUseCases(shared),
    membership: new CustomerSegments(shared),
    transfer: new CustomerTransfer(shared),
    preferences: new EmailPreferences(marketing),
    audience: new MarketingAudience(marketing),
    useCases: new CustomerUseCases(shared),
    orders: new OrderCustomers(shared),
    newsletter: new NewsletterSignUp(shared),
    signIn: new SignInUseCases({
      ...shared,
      secrets: {
        createCode: () => String((made += 1)).padStart(6, '0'),
        hashCode: (id, code) => `${id}:${code}`,
        // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- a test double without secrets: infrastructure/sign-in-secrets.ts compares in constant time
        matchesCode: (id, code, hash) => hash === `${id}:${code}`,
        createToken: () => {
          made += 1;
          // The shape of a real one, which the routes check.
          const token = String(made).padStart(43, 't');
          return { token, hash: `hash:${token}` };
        },
        hashToken: (token) => `hash:${token}`,
      },
      codeRequests: {
        request: (id) => {
          requested.push(id);
          return Promise.resolve();
        },
      },
    }),
  };
}
