// Orders over memory (unit tests), and a draft of one with everything in it.
import { type AppError, err, type ManualClock, manualClock, money, ok, type Uuid } from '@sb/core';
import { calculateTotals, sumMoney } from '@sb/pricing';

import type { OrderTotals } from '../../customers/index.ts';
import type {
  OrderTransactionRecord,
  PaymentDispute,
  PaymentSession,
  PaymentStanding,
} from '../../payments/index.ts';
import { DisputeOrders } from '../application/disputing.ts';
import { FulfillOrders } from '../application/fulfilling.ts';
import { HeldPayments } from '../application/holding.ts';
import { ManageOrders } from '../application/managing.ts';
import { PlaceOrder, type Placement } from '../application/placing.ts';
import type {
  ManagingDependencies,
  OrderActor,
  OrderDraft,
  OrderEventRecord,
  OrderRepository,
  PlacedOrder,
  TimelineEntry,
  WholeOrder,
} from '../application/ports.ts';
import { RefundOrders } from '../application/refunding.ts';

function uuid(n: number): Uuid {
  return `0193a9c4-1a2b-7c3d-8e4f-${n.toString(16).padStart(12, '0')}` as Uuid;
}

const ADDRESS = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  company: '',
  address1: 'Hauptstraße 1',
  address2: '',
  city: 'Berlin',
  regionCode: '',
  postalCode: '10115',
  countryCode: 'DE',
};

/** The payment of a paid order. */
const SESSION = uuid(0xb1);

/** A member of the store's staff. */
export const STAFF: OrderActor = { type: 'user', id: uuid(0xa1) };

export interface OrderTestbed {
  readonly clock: ManualClock;
  readonly disputes: DisputeOrders;
  /** The disputes as they are kept, by their identifiers. */
  readonly reported: Map<Uuid, PaymentDispute>;
  readonly orders: PlaceOrder;
  readonly managed: ManageOrders;
  readonly holding: HeldPayments;
  readonly bank: {
    until: Date | null;
    status: PaymentSession['status'];
    readonly asked: string[];
    refusal: AppError | null;
  };
  readonly sending: FulfillOrders;
  readonly refunds: RefundOrders;
  readonly repository: OrderRepository;
  /** What was freed, such as `restock` or `gone`. */
  readonly freed: string[];
  /** Units sent, gone or back, one movement after the other. */
  readonly moved: { variantId: Uuid; quantity: number; as: string }[];
  readonly ledger: OrderTransactionRecord[];
  /** What the payment's provider can give back; a test changes it. */
  readonly provider: { -readonly [K in 'refunds' | 'reason']: PaymentStanding[K] };
  readonly stored: WholeOrder[];
  readonly timeline: (OrderEventRecord & Partial<TimelineEntry>)[];
  readonly events: string[];
  readonly image: Uuid;
  /** Two taxed lines, 10% off, shipped for 5.00 with tax. */
  draft(change?: Partial<OrderDraft>): OrderDraft;
  place(draft: OrderDraft, placement?: Partial<Placement>): Promise<PlacedOrder>;
}

export function orderTestbed(): OrderTestbed {
  const clock = manualClock('2026-12-22T10:00:00.000Z');
  let next = 0x100;
  let number = 1_000;
  const stored: WholeOrder[] = [];
  const timeline: (OrderEventRecord & Partial<TimelineEntry>)[] = [];
  const freed: string[] = [];
  const moved: OrderTestbed['moved'] = [];
  const ledger: OrderTransactionRecord[] = [];
  const events: string[] = [];
  const image = uuid(0xf1);
  const totals: OrderTotals = { ordersCount: 0, totalSpentAmount: 0, lastOrderAt: null };
  const changed = (orderId: Uuid, change: (whole: WholeOrder) => WholeOrder): Promise<void> => {
    const index = stored.findIndex(({ order }) => order.id === orderId);
    const whole = stored[index];
    if (whole !== undefined) stored[index] = change(whole);
    return Promise.resolve();
  };
  // Filters, sorting and the customers' sums are SQL: orders.int.test.ts proves them.
  const repository: OrderRepository = {
    list: ({ limit }) =>
      Promise.resolve(
        stored.slice(0, limit).map(({ order, lines, shipping }) => ({
          ...order,
          deliveryMethod: shipping?.method ?? null,
          itemCount: lines.reduce((units, { quantity }) => units + quantity, 0),
        })),
      ),
    find: (id) => Promise.resolve(stored.find(({ order }) => order.id === id) ?? null),
    update: (order) => {
      const index = stored.findIndex((whole) => whole.order.id === order.id);
      const whole = stored[index];
      if (whole !== undefined) stored[index] = { ...whole, order };
      return Promise.resolve();
    },
    saveUnits: (lines) => {
      for (const [index, whole] of stored.entries()) {
        stored[index] = {
          ...whole,
          lines: whole.lines.map((line) => lines.find(({ id }) => id === line.id) ?? line),
        };
      }
      return Promise.resolve();
    },
    addFulfillment: (orderId, fulfillment) =>
      changed(orderId, (whole) => ({
        ...whole,
        fulfillments: [...whole.fulfillments, fulfillment],
      })),
    saveTracking: (fulfillment) => {
      for (const { order } of stored) {
        void changed(order.id, (whole) => ({
          ...whole,
          fulfillments: whole.fulfillments.map((each) =>
            each.id === fulfillment.id ? fulfillment : each,
          ),
        }));
      }
      return Promise.resolve();
    },
    addRefund: (orderId, refund) =>
      changed(orderId, (whole) => ({ ...whole, refunds: [...whole.refunds, refund] })),
    settleRefund: (refund) => {
      for (const { order } of stored) {
        void changed(order.id, (whole) => ({
          ...whole,
          refunds: whole.refunds.map((each) => (each.id === refund.id ? refund : each)),
        }));
      }
      return Promise.resolve();
    },
    addEvent: (_orderId, entry) => {
      timeline.push(entry);
      return Promise.resolve();
    },
    timeline: (_orderId, _after, limit) =>
      Promise.resolve(
        timeline
          .toReversed()
          .slice(0, limit)
          .map((entry) => ({
            message: null,
            actor: { type: 'system', id: null },
            createdAt: clock.now(),
            ...entry,
          })),
      ),
    held: () =>
      Promise.resolve(
        stored.map(({ order }) => order).filter((each) => each.financialStatus === 'authorized'),
      ),
    hasEvent: (_orderId, type) => Promise.resolve(timeline.some((entry) => entry.type === type)),
    totalsOf: () => Promise.resolve(totals),
    findByCart: (cartId) =>
      Promise.resolve(stored.find(({ order }) => order.cartId === cartId)?.order ?? null),
    findByToken: (hash) =>
      // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- a test double without secrets
      Promise.resolve(stored.find(({ order }) => order.statusTokenHash === hash) ?? null),
    insert: (order, happened) => {
      stored.push(order);
      timeline.push(...happened);
      return Promise.resolve();
    },
  };
  const shared = {
    clock,
    ids: { next: () => uuid(next++) },
    orders: () => repository,
    events: {
      record: (kind: string) => {
        events.push(kind);
        return Promise.resolve();
      },
    },
  };
  const disputes = new Map<Uuid, PaymentDispute>();
  const provider: OrderTestbed['provider'] = { refunds: 'any', reason: null };
  const record = (
    transaction: Pick<OrderTransactionRecord, 'kind' | 'provider' | 'providerRef' | 'amount'>,
    sessionId: Uuid | null = null,
  ): Uuid => {
    const id = uuid(next++);
    ledger.push({
      ...transaction,
      id,
      sessionId,
      status: 'success',
      errorCode: null,
      processedAt: clock.now(),
    });
    return id;
  };
  // The provider of a held payment: what it says next, and what it was asked.
  const bank: OrderTestbed['bank'] = {
    until: null,
    status: 'authorized',
    asked: [],
    refusal: null,
  };
  const asked = (what: string, becomes: PaymentSession['status']) => {
    bank.asked.push(what);
    if (bank.refusal !== null) return Promise.resolve(err(bank.refusal));
    if (what !== 'sync') bank.status = becomes;
    // Verified boundary: the use cases read the identifier and the status alone.
    return Promise.resolve(ok({ id: SESSION, status: bank.status } as PaymentSession));
  };
  const deps: ManagingDependencies = {
    ...shared,
    stock: {
      releaseOrder: (_orderId, { restock }) => {
        freed.push(restock ? 'restock' : 'gone');
        return Promise.resolve();
      },
      releaseUnits: (_orderId, units, { restock }) => {
        moved.push(...units.map((unit) => ({ ...unit, as: restock ? 'released' : 'gone' })));
        return Promise.resolve();
      },
      fulfill: (_orderId, units) => {
        moved.push(...units.map((unit) => ({ ...unit, as: 'sent' })));
        return Promise.resolve();
      },
      restock: (_orderId, units) => {
        moved.push(...units.map((unit) => ({ ...unit, as: 'back' })));
        return Promise.resolve();
      },
    },
    payments: {
      signals: () => Promise.resolve({ risk: null, disputes: [...disputes.values()] }),
      recordDispute: (orderId, provider, dispute) => {
        const now = clock.now();
        const recorded: PaymentDispute = {
          ...dispute,
          id: uuid(next++),
          orderId,
          sessionId: null,
          provider,
          providerRef: null,
          openedAt: now,
          updatedAt: now,
          closedAt: null,
        };
        disputes.set(recorded.id, recorded);
        return Promise.resolve(recorded);
      },
      changeDispute: (dispute, changes) => {
        const changed = { ...dispute, ...changes };
        disputes.set(dispute.id, changed);
        return Promise.resolve(changed);
      },
      ofOrder: () => Promise.resolve([...ledger]),
      received: (orderId, method, amount) => {
        record({ kind: 'sale', provider: method, providerRef: orderId, amount });
        return Promise.resolve();
      },
      heldFor: () =>
        Promise.resolve(bank.until === null ? null : { sessionId: SESSION, until: bank.until }),
      returned: (_orderId, { id, amount }) =>
        Promise.resolve(record({ kind: 'refund', provider: 'manual', providerRef: id, amount })),
      standing: (_orderId, currency) =>
        Promise.resolve({
          ...provider,
          sessionId: SESSION,
          captured: sumMoney(
            currency,
            ledger.filter(({ kind }) => kind === 'sale').map(({ amount }) => amount),
          ),
        }),
    },
  };
  const orders = new PlaceOrder({
    ...shared,
    numbers: {
      next: () => {
        number += 1;
        return Promise.resolve({ number, name: `#${String(number)}` });
      },
    },
    tokens: {
      create: (id) => `token-${id}`,
      recover: (id) => `token-${id}`,
      hash: (token) => `hash:${token}`,
    },
  });
  const line = (id: Uuid, title: string, imageId: Uuid | null) => ({
    id,
    variantId: uuid(0x21),
    productId: uuid(0x31),
    title,
    variantTitle: '',
    sku: null,
    imageId,
    quantity: 1,
    properties: [],
    taxable: true,
    requiresShipping: true,
    weightGrams: 300,
  });
  return {
    clock,
    disputes: new DisputeOrders(deps),
    reported: disputes,
    orders,
    managed: new ManageOrders(deps),
    bank,
    holding: new HeldPayments({
      ...deps,
      units: { run: (_context, fn) => fn() },
      sessions: {
        capture: () => asked('capture', 'captured'),
        cancel: () => asked('cancel', 'canceled'),
        sync: () => {
          const refusal = bank.refusal;
          // Refusing to act on a payment, a provider still says what it is.
          if (refusal?.code === 'payment_failed') bank.refusal = null;
          return asked('sync', bank.status);
        },
        orderOf: () => Promise.resolve(stored[0]?.order.id ?? null),
      },
    }),
    sending: new FulfillOrders(deps),
    refunds: new RefundOrders(deps),
    repository,
    freed,
    moved,
    ledger,
    provider,
    stored,
    timeline,
    events,
    image,
    draft(change = {}) {
      const lines = [line(uuid(0x11), 'Lamp', image), line(uuid(0x12), 'Mug', null)];
      const totals = calculateTotals({
        currency: 'EUR',
        lines: [
          { id: uuid(0x11), unitPrice: money(2_000, 'EUR'), quantity: 1, taxable: true },
          { id: uuid(0x12), unitPrice: money(1_000, 'EUR'), quantity: 1, taxable: true },
        ],
        discounts: [
          {
            id: uuid(0xe1),
            code: 'TEN',
            title: 'Ten',
            kind: 'percentage',
            percentageBps: 1_000,
            target: 'order',
          },
        ],
        shipping: { title: 'Standard', code: 'std', amount: money(500, 'EUR') },
        tax: {
          pricesIncludeTax: false,
          taxShipping: true,
          rates: [{ name: 'MwSt', rate: '0.19' }],
        },
      });
      if (!totals.ok) throw new Error(totals.error);
      return {
        cartId: uuid(0xc1),
        email: 'ada@example.test',
        phone: '',
        locale: 'en',
        note: '',
        attributes: [],
        shippingAddress: ADDRESS,
        billingAddress: null,
        lines,
        totals: totals.value,
        taxedAt: { countryCode: 'DE', regionCode: '' },
        payment: { provider: 'fake', name: 'Card', instructions: '' },
        test: true,
        ...change,
      };
    },
    place(draft, placement = {}) {
      if (placement.paid === true) {
        const sale = { kind: 'sale', provider: 'fake', providerRef: 'ref' } as const;
        record({ ...sale, amount: draft.totals.total }, SESSION);
      }
      return orders.place(draft, {
        orderId: uuid(next++),
        customerId: null,
        paid: false,
        oversold: [],
        ...placement,
      });
    },
  };
}
