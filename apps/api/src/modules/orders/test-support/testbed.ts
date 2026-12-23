// Orders over memory (unit tests), and a draft of one with everything in it.
import { manualClock, money, type Uuid } from '@sb/core';
import { calculateTotals } from '@sb/pricing';

import { PlaceOrder, type Placement } from '../application/placing.ts';
import type {
  OrderDraft,
  OrderEventRecord,
  OrderRepository,
  PlacedOrder,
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

export interface OrderTestbed {
  readonly orders: PlaceOrder;
  readonly stored: WholeOrder[];
  readonly timeline: OrderEventRecord[];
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
  const timeline: OrderEventRecord[] = [];
  const events: string[] = [];
  const image = uuid(0xf1);
  const repository: OrderRepository = {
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
  const orders = new PlaceOrder({
    clock,
    ids: { next: () => uuid(next++) },
    orders: () => repository,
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
    events: {
      record: (kind) => {
        events.push(kind);
        return Promise.resolve();
      },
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
    orders,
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
