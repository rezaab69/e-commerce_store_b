// Orders over memory (unit tests), and a draft of one with everything in it.
import { type ManualClock, manualClock, money, type Uuid } from '@sb/core';
import { calculateTotals } from '@sb/pricing';

import type { OrderTotals } from '../../customers/index.ts';
import type { OrderTransactionRecord } from '../../payments/index.ts';
import { ManageOrders } from '../application/managing.ts';
import { PlaceOrder, type Placement } from '../application/placing.ts';
import type {
  OrderActor,
  OrderDraft,
  OrderEventRecord,
  OrderRepository,
  PlacedOrder,
  TimelineEntry,
  WholeOrder,
} from '../application/ports.ts';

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

/** A member of the store's staff. */
export const STAFF: OrderActor = { type: 'user', id: uuid(0xa1) };

export interface OrderTestbed {
  readonly clock: ManualClock;
  readonly orders: PlaceOrder;
  readonly managed: ManageOrders;
  readonly repository: OrderRepository;
  /** What was freed, such as `restock` or `gone`. */
  readonly freed: string[];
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
  const received: OrderTransactionRecord[] = [];
  const events: string[] = [];
  const image = uuid(0xf1);
  const totals: OrderTotals = { ordersCount: 0, totalSpentAmount: 0, lastOrderAt: null };
  // Filters, sorting and the customers' sums are SQL: orders.int.test.ts proves them.
  const repository: OrderRepository = {
    list: ({ limit }) =>
      Promise.resolve(
        stored.slice(0, limit).map(({ order, lines }) => ({
          ...order,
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
  const managed = new ManageOrders({
    ...shared,
    stock: {
      releaseOrder: (_orderId, { restock }) => {
        freed.push(restock ? 'restock' : 'gone');
        return Promise.resolve();
      },
    },
    payments: {
      ofOrder: () => Promise.resolve(received),
      received: (orderId, provider, amount) => {
        received.push({
          id: uuid(next++),
          sessionId: null,
          kind: 'sale',
          status: 'success',
          amount,
          provider,
          providerRef: orderId,
          errorCode: null,
          processedAt: clock.now(),
        });
        return Promise.resolve();
      },
    },
  });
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
    orders,
    managed,
    repository,
    freed,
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
    place: (draft, placement = {}) =>
      orders.place(draft, {
        orderId: uuid(next++),
        customerId: null,
        paid: false,
        oversold: [],
        ...placement,
      }),
  };
}
