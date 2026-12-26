// In-memory adapters of the customer ports, for the use-case unit tests (testing strategy §7).
// Locks, constraints, the outbox and row-level security are proven by the integration tests
// against PostgreSQL.
import { createUuidV7Generator, type ManualClock, manualClock, type Uuid } from '@sb/core';

import { CustomerUseCases } from '../application/customers.ts';
import { NewsletterSignUp } from '../application/newsletter.ts';
import { OrderCustomers } from '../application/order-customers.ts';
import type {
  AddressRecord,
  CodeRecord,
  CustomerRecord,
  CustomerRepository,
  SessionRecord,
  SignInRepository,
} from '../application/ports.ts';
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
}

/** One store's customers, codes and sessions. */
export function customerTestbed(start = new Date('2026-12-22T10:00:00.000Z')): CustomerTestbed {
  const clock = manualClock(start);
  const ids = createUuidV7Generator({ clock });
  const customers = new Map<Uuid, CustomerRecord>();
  const addresses = new Map<Uuid, AddressRecord & { readonly customerId: Uuid }>();
  const codes: CodeRecord[] = [];
  const sessions = new Map<string, SessionRecord>();
  const events: string[] = [];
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
    list: ({ limit }) => Promise.resolve([...customers.values()].slice(0, limit)),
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
    events: {
      record: (kind: string, _id: Uuid, by: string) => {
        events.push(`${kind} by ${by}`);
        return Promise.resolve();
      },
    },
  };
  return {
    clock,
    events,
    requested,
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
