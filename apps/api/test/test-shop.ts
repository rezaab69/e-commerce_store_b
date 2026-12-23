// A store with everything a checkout needs, and shoppers in it, over HTTP with a publishable key:
// for the integration tests of payments that go wrong (P4-WP12).
import { randomUUID } from 'node:crypto';

import { CART_TOKEN_HEADER, PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, type IdPrefix, type Uuid } from '@sb/core';
import type { Pool } from 'pg';
import { expect } from 'vitest';

import { PaymentMethods } from '../src/modules/payments/index.ts';
import { UnitOfWork } from '../src/runtime/database/unit-of-work.ts';
import type { StoreContext } from '../src/runtime/tenant/store-context.ts';
import type { Harness, Merchant } from './api-harness.ts';
import { apiFetch } from './contract-check.ts';

const CREDENTIALS = { apiKey: 'api-key', webhookSecret: 'webhook-secret' };

const ADDRESS = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  address1: 'Hauptstraße 1',
  city: 'Berlin',
  postalCode: '10115',
  countryCode: 'DE',
};

export interface ShopCart {
  readonly id: string;
  readonly token: string;
}

export interface ShopPayment {
  readonly id: Uuid;
  readonly publicId: string;
  readonly ref: string;
}

export function uuidOf(prefix: IdPrefix, id: string): Uuid {
  const decoded = decodeTypeId(prefix, id);
  if (!decoded.ok) throw new Error(`${id} is no ${prefix}`);
  return decoded.value;
}

type Reply = Awaited<ReturnType<Harness['call']>>;

export interface TestShop {
  readonly store: Merchant;
  readonly context: StoreContext;
  readonly credentials: typeof CREDENTIALS;
  admin(method: string, path: string, body?: unknown): Promise<Reply['body']>;
  call(method: string, path: string, cart: ShopCart | null, body?: unknown): Promise<Reply>;
  /** A new variant, with so many in stock. */
  variant(onHand: number): Promise<string>;
  /** A cart with everything the checkout asks for. */
  readyCart(variantId: string, discountCode?: string): Promise<ShopCart>;
  startPayment(cart: ShopCart): Promise<Reply>;
  /** A payment the shopper is on the way to. */
  payment(cart: ShopCart): Promise<ShopPayment>;
  /** The shopper comes back from the provider. */
  complete(cart: ShopCart, payment: ShopPayment): Promise<Reply>;
  completeWithCash(cart: ShopCart): Promise<Reply>;
  /** The provider's notification arrives. */
  notify(notification: {
    readonly body: string;
    readonly headers: Record<string, string>;
  }): Promise<Response>;
  /** What the database says became of a cart, and of the stock of its variant. */
  outcome(cart: ShopCart, variantId: string): Promise<ShopOutcome>;
}

interface ShopOutcome {
  readonly cart: string;
  readonly orders: number;
  /** Events of its orders. */
  readonly placed: number;
  readonly paid: number;
  readonly committed: number;
  readonly reserved: number;
  readonly ledger: readonly string[];
}

export async function openTestShop(
  harness: Harness,
  system: Pool,
  label: string,
): Promise<TestShop> {
  const store: Merchant = await harness.merchantWithStore(label);
  const context: StoreContext = {
    storeId: store.storeUuid,
    actor: { kind: 'system', task: 'test' },
  };

  async function admin(method: string, path: string, body?: unknown) {
    const reply = await harness.call(method, `/admin/v1/stores/${store.storeId}${path}`, {
      cookie: store.cookie,
      headers: { 'idempotency-key': randomUUID() },
      ...(body === undefined ? {} : { body }),
    });
    expect(reply.status, reply.text).toBeLessThan(300);
    return reply.body;
  }

  const key = String((await admin('POST', '/publishable-keys', { name: 'Test' })).key);
  const zone = await admin('POST', '/shipping/zones', {
    name: 'Germany',
    countries: [{ countryCode: 'DE' }],
  });
  const rate = await admin('POST', `/shipping/zones/${String(zone.id)}/rates`, {
    name: 'Standard',
    kind: 'flat',
    price: { amount: 490 },
  });
  const created = await harness.api.get(UnitOfWork, { strict: false }).run(context, () =>
    harness.api.get(PaymentMethods, { strict: false }).create(
      { storeId: store.storeUuid, currency: 'EUR' },
      {
        provider: 'fake',
        mode: 'test',
        displayName: 'Card',
        enabled: true,
        credentials: CREDENTIALS,
      },
    ),
  );
  if (!created.ok) throw new Error(created.error.message);
  const card = encodeTypeId(ID_PREFIXES.paymentProvider, created.value.id);
  const cash = String(
    (
      await admin('POST', '/payments/providers', {
        provider: 'cash_on_delivery',
        displayName: 'Cash on delivery',
        instructions: '',
        enabled: true,
      })
    ).id,
  );

  const call = (method: string, path: string, cart: ShopCart | null, body?: unknown) =>
    harness.call(method, `/storefront/v1${path}`, {
      headers: {
        [PUBLISHABLE_KEY_HEADER]: key,
        ...(cart === null ? {} : { [CART_TOKEN_HEADER]: cart.token }),
      },
      ...(body === undefined ? {} : { body }),
    });

  const shop: TestShop = {
    store,
    context,
    admin,
    call,
    async variant(onHand) {
      const product = await admin('POST', '/products', {
        title: `Mug ${randomUUID().slice(0, 8)}`,
        status: 'active',
        variants: [{ price: { amount: 1_500 }, inventoryTracked: true }],
      });
      const variantId = String((product.variants as { id: string }[])[0]?.id);
      await admin('POST', '/inventory/adjustments', {
        reason: 'received',
        changes: [{ variantId, onHand }],
      });
      return variantId;
    },
    async readyCart(variantId, discountCode) {
      const made = await call('POST', '/carts', null, { lines: [{ variantId, quantity: 1 }] });
      expect(made.status, made.text).toBe(201);
      const cart = { id: String(made.body.id), token: String(made.body.token) };
      const contact = await call('PATCH', `/carts/${cart.id}`, cart, {
        email: `${randomUUID().slice(0, 8)}@example.test`,
        shippingAddress: ADDRESS,
      });
      expect(contact.status, contact.text).toBe(200);
      const code = uuidOf(ID_PREFIXES.shippingRate, String(rate.id));
      const rated = await call('PUT', `/carts/${cart.id}/shipping-rate`, cart, { code });
      expect(rated.status, rated.text).toBe(200);
      if (discountCode !== undefined) {
        const discounted = await call('POST', `/carts/${cart.id}/discount-codes`, cart, {
          code: discountCode,
        });
        expect(discounted.status, discounted.text).toBeLessThan(300);
      }
      return cart;
    },
    startPayment: (cart: ShopCart) =>
      call('POST', `/carts/${cart.id}/payment-sessions`, cart, {
        paymentMethodId: card,
        returnUrl: `http://${store.handle}.stores.localhost:3000/checkout/return`,
      }),
    async payment(cart) {
      const reply = await shop.startPayment(cart);
      expect(reply.status, reply.text).toBe(201);
      const publicId = String(reply.body.id);
      const id = uuidOf(ID_PREFIXES.paymentSession, publicId);
      const { rows } = await system.query<{ ref: string }>(
        'SELECT provider_ref AS ref FROM tenant.payment_sessions WHERE id = $1',
        [id],
      );
      return { id, publicId, ref: rows[0]?.ref ?? '' };
    },
    complete: (cart: ShopCart, { publicId }: ShopPayment) =>
      call('POST', `/carts/${cart.id}/complete`, cart, { paymentSessionId: publicId }),
    completeWithCash: (cart: ShopCart) =>
      call('POST', `/carts/${cart.id}/complete`, cart, { paymentMethodId: cash }),
    notify: ({ body, headers }: { body: string; headers: Record<string, string> }) =>
      apiFetch(`${harness.url}/webhooks/payments/fake/${store.storeId}/${card}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body,
      }),
    credentials: CREDENTIALS,
    async outcome(cart, variantId) {
      const cartId = uuidOf(ID_PREFIXES.cart, cart.id);
      const { rows } = await system.query<
        Omit<ShopOutcome, 'ledger'> & { ledger: string[] | null }
      >(
        `SELECT c.status AS cart,
                (SELECT count(*)::int FROM tenant.orders o WHERE o.cart_id = c.id) AS orders,
                (SELECT count(*)::int FROM platform.outbox_events e
                   JOIN tenant.orders o ON o.id = e.aggregate_id
                  WHERE o.cart_id = c.id AND e.type = 'order.placed') AS placed,
                (SELECT count(*)::int FROM platform.outbox_events e
                   JOIN tenant.orders o ON o.id = e.aggregate_id
                  WHERE o.cart_id = c.id AND e.type = 'order.paid') AS paid,
                l.committed, l.reserved,
                (SELECT array_agg(t.kind || ' ' || t.status ORDER BY t.processed_at, t.id)
                   FROM tenant.transactions t
                   JOIN tenant.payment_sessions s ON s.id = t.payment_session_id
                  WHERE s.cart_id = c.id) AS ledger
           FROM tenant.carts c, tenant.inventory_levels l
          WHERE c.id = $1 AND l.variant_id = $2`,
        [cartId, uuidOf(ID_PREFIXES.variant, variantId)],
      );
      const [row] = rows;
      if (row === undefined) throw new Error('No such cart');
      return { ...row, ledger: row.ledger ?? [] };
    },
  };
  return shop;
}
