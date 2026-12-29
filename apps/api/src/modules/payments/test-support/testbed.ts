// The payment use cases over memory, with the fake provider and real encryption (testing strategy
// §7). Locks, leases under contention, constraints and grants are proven against PostgreSQL by
// payments.int.test.ts.
import { AsyncLocalStorage } from 'node:async_hooks';

import { parseKeyRing } from '@sb/contracts/signed-token';
import { createUuidV7Generator, manualClock, money, type Uuid } from '@sb/core';

import { LocalKeyManagement, SecretBox } from '../../../runtime/security/key-management.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { ProviderHealth } from '../application/health.ts';
import { type NewMethod, PaymentMethods, type PaymentStore } from '../application/methods.ts';
import { OrderPayments } from '../application/order-payments.ts';
import { PaymentNotifications } from '../application/notifications.ts';
import type {
  MethodRepository,
  NotificationDependencies,
  NotificationRepository,
  PaymentDispute,
  PaymentEventKind,
  PaymentSession,
  SealedCredentials,
  SessionDependencies,
  SessionRepository,
  StoredNotification,
  TransactionRecord,
} from '../application/ports.ts';
import { PaymentReconciliation } from '../application/reconciling.ts';
import { type PaymentRequest, PaymentSessions } from '../application/sessions.ts';
import type { PaymentMethod } from '../domain/method.ts';
import { FakeBank, FakePaymentProvider } from '../infrastructure/fake-provider.ts';
import { SecretBoxVault } from '../infrastructure/payment-adapters.ts';
import { ZarinpalProvider } from '../infrastructure/zarinpal-provider.ts';
import { ZibalProvider } from '../infrastructure/zibal-provider.ts';
import { ZarinpalStub } from './zarinpal-stub.ts';
import { ZibalStub } from './zibal-stub.ts';

interface NotificationRow extends StoredNotification {
  readonly payload: string;
  readonly receivedAt: Date;
  readonly eventId: string | null;
}

export const FAKE_CREDENTIALS = Object.freeze({
  apiKey: 'key-of-the-merchant',
  webhookSecret: 'secret-of-the-merchant',
});

export interface Testbed {
  readonly clock: ReturnType<typeof manualClock>;
  readonly store: PaymentStore;
  readonly context: StoreContext;
  readonly bank: FakeBank;
  readonly zarinpal: ZarinpalStub;
  readonly zibal: ZibalStub;
  readonly methods: PaymentMethods;
  readonly sessions: PaymentSessions;
  readonly orderPayments: OrderPayments;
  readonly notifications: PaymentNotifications;
  readonly reconciliation: PaymentReconciliation;
  /** What the people who run the platform were told. */
  readonly alerts: readonly string[];
  readonly stored: {
    readonly methods: Map<Uuid, PaymentMethod>;
    readonly credentials: Map<Uuid, SealedCredentials>;
    readonly sessions: Map<Uuid, PaymentSession>;
    readonly leases: Map<Uuid, Date>;
    readonly notifications: Map<Uuid, NotificationRow>;
    readonly ledger: TransactionRecord[];
    readonly disputes: Map<Uuid, PaymentDispute>;
    /** The order each session's transactions belong to. */
    readonly orders: Map<Uuid, Uuid>;
  };
  readonly events: { readonly kind: PaymentEventKind; readonly sessionId: Uuid }[];
  /** The disputes that were told of, as `new` or `changed` and their status. */
  readonly disputed: string[];
  /** What was measured, as `state` or `provider call: outcome`. */
  readonly measured: string[];
  readonly queued: { readonly kind: 'check' | 'notification'; readonly id: Uuid }[];
  /** What happens in another process, at a moment of the test's choosing. */
  readonly hooks: { beforeLease?: () => Promise<void> };
  /** An enabled account at the fake provider. */
  readonly gateway: (input?: Partial<NewMethod>) => Promise<PaymentMethod>;
  request(method: PaymentMethod, input?: Partial<PaymentRequest>): PaymentRequest;
}

export function testbed(currency = 'EUR'): Testbed {
  const clock = manualClock('2027-01-01T12:00:00.000Z');
  const ids = createUuidV7Generator({ clock });
  const stored: Testbed['stored'] = {
    methods: new Map(),
    credentials: new Map(),
    sessions: new Map(),
    leases: new Map(),
    notifications: new Map(),
    ledger: [],
    disputes: new Map(),
    orders: new Map(),
  };
  const events: { kind: PaymentEventKind; sessionId: Uuid }[] = [];
  const disputed: string[] = [];
  const measured: string[] = [];
  const queued: { kind: 'check' | 'notification'; id: Uuid }[] = [];
  const hooks: Testbed['hooks'] = {};
  const bank = new FakeBank();
  const zarinpal = new ZarinpalStub();
  const zibal = new ZibalStub();
  const store: PaymentStore = { storeId: ids.next(), currency };
  const context: StoreContext = {
    storeId: store.storeId,
    actor: { kind: 'system', task: 'test' },
  };

  const methodRepository: MethodRepository = {
    lock: () => Promise.resolve(),
    list: () =>
      Promise.resolve([...stored.methods.values()].toSorted((a, b) => a.position - b.position)),
    find: (id) => Promise.resolve(stored.methods.get(id) ?? null),
    credentials: (id) => Promise.resolve(stored.credentials.get(id) ?? null),
    insert: (method, credentials) => {
      const taken = [...stored.methods.values()].some(
        ({ provider, mode }) => provider === method.provider && mode === method.mode,
      );
      if (taken) return Promise.resolve(false);
      stored.methods.set(method.id, method);
      if (credentials !== null) stored.credentials.set(method.id, credentials);
      return Promise.resolve(true);
    },
    update: (method, credentials) => {
      stored.methods.set(method.id, method);
      if (credentials !== undefined) stored.credentials.set(method.id, credentials);
      return Promise.resolve();
    },
    disableOthers: ({ id, provider }) => {
      for (const other of stored.methods.values()) {
        if (other.provider === provider && other.id !== id) {
          stored.methods.set(other.id, { ...other, enabled: false });
        }
      }
      return Promise.resolve();
    },
    isUsed: (id) =>
      Promise.resolve([...stored.sessions.values()].some(({ methodId }) => methodId === id)),
    delete: (id) => {
      stored.methods.delete(id);
      stored.credentials.delete(id);
      return Promise.resolve();
    },
  };
  const one = (matches: (session: PaymentSession) => boolean) =>
    Promise.resolve([...stored.sessions.values()].find(matches) ?? null);
  const sessionRepository: SessionRepository = {
    find: (id) => one((session) => session.id === id),
    findByKey: (key) => one(({ idempotencyKey }) => idempotencyKey === key),
    findByRef: (provider, ref) =>
      one((session) => session.provider === provider && session.providerRef === ref),
    insert: (session, leasedUntil) => {
      const taken = [...stored.sessions.values()].some(
        ({ idempotencyKey }) => idempotencyKey === session.idempotencyKey,
      );
      if (taken) return Promise.resolve(false);
      stored.sessions.set(session.id, session);
      stored.leases.set(session.id, leasedUntil);
      return Promise.resolve(true);
    },
    lease: async (id, now, until) => {
      // Outside this unit of work: it belongs to somebody else.
      await unit.exit(() => hooks.beforeLease?.());
      const held = stored.leases.get(id);
      if (held !== undefined && held.getTime() > now.getTime()) return null;
      stored.leases.set(id, until);
      return sessionRepository.find(id);
    },
    release: (id) => {
      stored.leases.delete(id);
      return Promise.resolve();
    },
    lock: (id) => sessionRepository.find(id),
    save: (session) => {
      stored.sessions.set(session.id, session);
      return Promise.resolve();
    },
    methodsUsedSince: (since) =>
      Promise.resolve([
        ...new Set(
          [...stored.sessions.values()]
            .filter(({ createdAt }) => createdAt.getTime() >= since.getTime())
            .map(({ methodId }) => methodId),
        ),
      ]),
    overdue: (before, limit) =>
      Promise.resolve(
        [...stored.sessions.values()]
          .filter(({ status }) => ['pending', 'requires_action', 'authorized'].includes(status))
          .filter(({ expiresAt }) => expiresAt.getTime() < before.getTime())
          .slice(0, limit)
          .map(({ id }) => id),
      ),
  };
  const notificationRepository: NotificationRepository = {
    insert: (notification) => {
      stored.notifications.set(notification.id, {
        ...notification,
        providerRef: null,
        eventId: null,
        status: 'received',
      });
      return Promise.resolve();
    },
    verify: (id, { eventId, ref }) => {
      const own = stored.notifications.get(id);
      if (own === undefined) throw new Error('Not stored');
      const first = [...stored.notifications.values()].find((row) => row.eventId === eventId);
      stored.notifications.set(id, {
        ...own,
        providerRef: ref,
        ...(first === undefined ? { status: 'verified', eventId } : { status: 'duplicate' }),
      });
      return Promise.resolve(first?.id ?? id);
    },
    find: (id) => Promise.resolve(stored.notifications.get(id) ?? null),
    settle: (id, status) => {
      const own = stored.notifications.get(id);
      if (own !== undefined) stored.notifications.set(id, { ...own, status });
      return Promise.resolve();
    },
    purge: (before, limit) => {
      const old = [...stored.notifications.values()]
        .filter(({ receivedAt }) => receivedAt.getTime() < before.getTime())
        .slice(0, limit);
      for (const { id } of old) stored.notifications.delete(id);
      return Promise.resolve(old.length);
    },
  };

  const unit = new AsyncLocalStorage<boolean>();
  const deps: SessionDependencies & NotificationDependencies = {
    clock,
    health: new ProviderHealth(clock),
    ids,
    providers: new Map(
      [
        new FakePaymentProvider(bank),
        new ZarinpalProvider(zarinpal.fetch),
        new ZibalProvider(zibal.fetch),
      ].map((provider) => [provider.name, provider]),
    ),
    vault: new SecretBoxVault(
      new SecretBox(new LocalKeyManagement(parseKeyRing(`test:${'ab'.repeat(32)}`))),
    ),
    units: {
      // Per async context, as the real unit of work: two requests do not see each other's.
      run: (_context, fn) => unit.run(true, fn),
      isOpen: () => unit.getStore() === true,
    },
    methods: () => methodRepository,
    sessions: () => sessionRepository,
    notifications: () => notificationRepository,
    ledger: () => ({
      record: (transaction) => {
        stored.ledger.push(transaction);
        return Promise.resolve();
      },
      ofSession: (sessionId) =>
        Promise.resolve(stored.ledger.filter((entry) => entry.sessionId === sessionId)),
      ofOrder: (orderId) =>
        Promise.resolve(
          stored.ledger.filter(({ sessionId }) => stored.orders.get(sessionId) === orderId),
        ),
      recordByHand: () => Promise.reject(new Error('Tested by payments.int.test.ts')),
      orderOf: (sessionId) => Promise.resolve(stored.orders.get(sessionId) ?? null),
      assignOrder: (sessionId, orderId) => {
        stored.orders.set(sessionId, orderId);
        return Promise.resolve();
      },
    }),
    disputes: () => ({
      ofOrder: (orderId) =>
        Promise.resolve(
          [...stored.disputes.values()].filter(
            (dispute) =>
              dispute.orderId === orderId ||
              (dispute.sessionId !== null && stored.orders.get(dispute.sessionId) === orderId),
          ),
        ),
      ofSession: (sessionId) =>
        Promise.resolve(
          [...stored.disputes.values()].filter((dispute) => dispute.sessionId === sessionId),
        ),
      insert: (dispute) => {
        stored.disputes.set(dispute.id, dispute);
        return Promise.resolve();
      },
      update: (dispute) => {
        stored.disputes.set(dispute.id, dispute);
        return Promise.resolve();
      },
    }),
    events: {
      disputed: (_session, { status }, { isNew }) => {
        disputed.push(`${isNew ? 'new' : 'changed'} ${status}`);
        return Promise.resolve();
      },
      record: (kind, session) => {
        events.push({ kind, sessionId: session.id });
        return Promise.resolve();
      },
    },
    measures: {
      moved: ({ status }) => {
        measured.push(status);
        return Promise.resolve();
      },
      asked: ({ provider }, outcome) => {
        measured.push(`${provider}: ${outcome}`);
      },
    },
    work: {
      check: (id) => {
        queued.push({ kind: 'check', id });
        return Promise.resolve();
      },
      processNotification: (id) => {
        queued.push({ kind: 'notification', id });
        return Promise.resolve();
      },
    },
  };
  const methods = new PaymentMethods(deps);
  const sessions = new PaymentSessions(deps);
  const alerts: string[] = [];
  return {
    clock,
    store,
    context,
    bank,
    zarinpal,
    zibal,
    methods,
    sessions,
    orderPayments: new OrderPayments(deps),
    notifications: new PaymentNotifications(deps, sessions),
    reconciliation: new PaymentReconciliation(deps, sessions, (message) => alerts.push(message)),
    alerts,
    stored,
    events,
    disputed,
    queued,
    measured,
    hooks,
    gateway: async (input = {}) => {
      const created = await methods.create(store, {
        provider: 'fake',
        mode: 'test',
        displayName: 'Card',
        enabled: true,
        credentials: FAKE_CREDENTIALS,
        ...input,
      });
      if (!created.ok) throw new Error(created.error.message);
      return created.value;
    },
    request: (method, input = {}) => ({
      cartId: ids.next(),
      methodId: method.id,
      amount: money(2_500, 'EUR'),
      idempotencyKey: ids.next(),
      description: 'Order',
      returnUrlOf: (id) => `https://shop.example/return?session=${id}`,
      ...input,
    }),
  };
}
