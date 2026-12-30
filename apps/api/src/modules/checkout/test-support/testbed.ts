// The checkout over fakes of the modules below it (unit tests): one cart, a payment provider the
// test plays, and a record of what was asked of whom. How the modules work together for real is
// proved by `src/checkout.int.test.ts`.
import {
  type AppError,
  appError,
  err,
  manualClock,
  money,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';
import { calculateTotals } from '@sb/pricing';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { CartRecord, CartView } from '../../cart/index.ts';
import type { OrderDraft, PlacedOrder } from '../../orders/index.ts';
import type { OfferedMethod, PaymentSession } from '../../payments/index.ts';
import { Checkout } from '../application/checkout.ts';
import { CompleteCheckout } from '../application/completing.ts';
import type { CheckoutDependencies, CompletionDependencies } from '../application/ports.ts';

const START = new Date('2026-12-22T10:00:00.000Z');

export function uuid(n: number): Uuid {
  return `0193a9c4-1a2b-7c3d-8e4f-${n.toString(16).padStart(12, '0')}` as Uuid;
}

export const BUSY = appError('conflict', 'Busy', { meta: { reason: 'payment_busy' } });
export const AWAY = appError('provider_unavailable', 'Away');

export const ADDRESS = {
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

const RATE = {
  code: 'standard',
  name: 'Standard',
  amount: 490,
  deliveryEstimate: '',
  method: 'shipping',
  instructions: '',
} as const;

/** A cart ready to be paid for: one mug of 20.00, shipped for 4.90. */
export function readyView(
  cart: Partial<CartRecord> = {},
  view: Partial<CartView> = {},
  amount = 2_000,
): CartView {
  const unitPrice = money(amount, 'EUR');
  const line = {
    id: uuid(0x11),
    variantId: uuid(0x21),
    quantity: 1,
    properties: [],
    position: 0,
    seenPriceAmount: amount,
    seenAvailable: true,
    productTitle: 'Mug',
    variantTitle: '',
    fixedPriceAmount: null,
    custom: null,
  };
  const totals = calculateTotals({
    currency: 'EUR',
    lines: [{ id: line.id, unitPrice, quantity: 1, taxable: true }],
    discounts: [],
    shipping:
      view.shipping?.kind === 'not_required'
        ? null
        : { title: RATE.name, code: RATE.code, amount: money(RATE.amount, 'EUR') },
    tax: { pricesIncludeTax: false, taxShipping: false, rates: [] },
  });
  if (!totals.ok) throw new Error(totals.error);
  const [priced] = totals.value.lines;
  if (priced === undefined) throw new Error('Not priced');
  return {
    cart: {
      id: uuid(0xc1),
      tokenHash: 'hash',
      customerId: null,
      email: 'ada@example.test',
      phone: '',
      shippingAddress: ADDRESS,
      billingAddress: null,
      shippingRateCode: RATE.code,
      marketingOptIn: false,
      checkoutStartedAt: START,
      recoveryTokenHash: null,
      recoveryOpenedAt: null,
      snapshot: null,
      status: 'active',
      currencyCode: 'EUR',
      discountCodes: [],
      note: null,
      attributes: [],
      attribution: null,
      isPrepared: false,
      fixedShipping: null,
      version: 1,
      expiresAt: START,
      createdAt: START,
      updatedAt: START,
      ...cart,
    },
    lines: [
      {
        line,
        variant: {
          id: line.variantId,
          productId: uuid(0x31),
          productHandle: 'mug',
          productTitle: 'Mug',
          title: 'Default',
          sku: 'MUG',
          optionValues: [],
          priceAmount: amount,
          compareAtAmount: null,
          taxable: true,
          imageId: null,
          requiresShipping: true,
          weightGrams: 300,
        },
        availability: { available: true, reason: null, quantityAvailable: 5 },
        amounts: priced,
      },
    ],
    totals: totals.value,
    discounts: [],
    notices: [],
    requiresShipping: true,
    shipping: { kind: 'rates', rates: [RATE] },
    shippingRate: RATE,
    taxes: {
      pricesIncludeTax: false,
      taxShipping: false,
      rates: [],
      place: { countryCode: 'DE', regionCode: '' },
    },
    basket: {
      cartId: uuid(0xc1),
      customerId: null,
      email: 'ada@example.test',
      currency: 'EUR',
      lines: [],
    },
    ...view,
  };
}

function methodOf(id: Uuid, manual: boolean): OfferedMethod {
  return {
    id,
    manual,
    canHold: !manual,
    provider: manual ? 'cash_on_delivery' : 'fake',
    mode: manual ? 'live' : 'test',
    displayName: manual ? 'Cash' : 'Card',
    enabled: true,
    position: 0,
    instructions: manual ? 'Have it ready.' : '',
    credentialsHint: null,
    createdAt: START,
    updatedAt: START,
  };
}

export const CARD = methodOf(uuid(0xa1), false);
export const CASH = methodOf(uuid(0xa2), true);
export const KEY = { cartId: uuid(0xc1), token: 'token' };
const CONTEXT: StoreContext = { storeId: uuid(1), actor: { kind: 'system', task: 'test' } };

export type CheckoutTestbed = ReturnType<typeof build>;

export function checkoutTestbed(initial: CartView = readyView()): CheckoutTestbed {
  return build(initial);
}

function build(initial: CartView) {
  const clock = manualClock(START.toISOString());
  let next = 0x1000;
  const calls: string[] = [];
  const state = {
    view: initial,
    sessions: new Map<Uuid, PaymentSession>(),
    orderOfSession: new Map<Uuid, Uuid>(),
    returned: new Set<Uuid>(),
    order: null as PlacedOrder | null,
    drafts: [] as OrderDraft[],
    offered: [CARD, CASH] as readonly OfferedMethod[],
    settings: {
      phone: 'optional' as 'hidden' | 'optional' | 'required',
      company: 'hidden' as 'hidden' | 'optional' | 'required',
      orderNotes: false,
      marketingOptIn: true,
      termsRequired: false,
      captureMode: 'automatic' as 'automatic' | 'manual',
      version: 1,
    },
    /** Answers of the next calls of that name, before the usual one. */
    answers: new Map<string, Result<never, AppError>[]>(),
    alerts: [] as string[],
    measured: [] as object[],
    waits: [] as number[],
    oversold: [] as Uuid[],
    /** Runs once, while the provider is asked to create a payment. */
    whileStarting: null as (() => void) | null,
  };
  const scripted = (name: string): Result<never, AppError> | undefined => {
    calls.push(name);
    return state.answers.get(name)?.shift();
  };
  const patchCart = (change: Partial<CartRecord>) => {
    state.view = { ...state.view, cart: { ...state.view.cart, ...change } };
  };
  const move = (id: Uuid, status: PaymentSession['status']): Result<PaymentSession, AppError> => {
    const session = state.sessions.get(id);
    if (session === undefined) return err(notFoundError('Payment session'));
    const moved = { ...session, status };
    state.sessions.set(id, moved);
    return ok(moved);
  };
  const payments = {
    get: (_context: StoreContext, id: Uuid) => Promise.resolve(state.sessions.get(id) ?? null),
    start: (
      _context: StoreContext,
      request: Parameters<CheckoutDependencies['payments']['start']>[1],
    ) => {
      const answer = scripted('start');
      if (answer !== undefined) return Promise.resolve(answer);
      const id = request.sessionId ?? uuid(next++);
      const known = state.sessions.get(id);
      if (known !== undefined) return Promise.resolve(ok(known));
      const session: PaymentSession = {
        id,
        cartId: request.cartId,
        methodId: request.methodId,
        provider: 'fake',
        mode: 'test',
        providerRef: `pay-${id}`,
        status: 'requires_action',
        amount: request.amount,
        idempotencyKey: request.idempotencyKey,
        redirectUrl: request.returnUrlOf(id),
        errorCode: null,
        risk: null,
        expiresAt: new Date(clock.now().getTime() + 1_800_000),
        createdAt: clock.now(),
        updatedAt: clock.now(),
      };
      state.sessions.set(id, session);
      state.whileStarting?.();
      return Promise.resolve(ok(session));
    },
    sync: (_context: StoreContext, id: Uuid) => {
      const session = state.sessions.get(id);
      return Promise.resolve(
        scripted('sync') ??
          (session === undefined ? err(notFoundError('Payment session')) : ok(session)),
      );
    },
    capture: (_context: StoreContext, id: Uuid) =>
      Promise.resolve(scripted('capture') ?? move(id, 'captured')),
    cancel: (_context: StoreContext, id: Uuid) =>
      Promise.resolve(scripted('cancel') ?? move(id, 'canceled')),
    gaveUp: (_session: PaymentSession, returned: URLSearchParams) =>
      returned.get('outcome') === 'gave_up',
    reverse: () => Promise.resolve(scripted('reverse') ?? ok(null)),
    orderOf: (id: Uuid) => Promise.resolve(state.orderOfSession.get(id) ?? null),
    isReturned: (id: Uuid) => Promise.resolve(state.returned.has(id)),
    assignOrder: (id: Uuid, orderId: Uuid) => {
      state.orderOfSession.set(id, orderId);
      return Promise.resolve();
    },
  };
  const locks = {
    find: () => Promise.resolve(state.view.cart),
    lock: (_cartId: Uuid, snapshot: CartRecord['snapshot']) => {
      calls.push('lock');
      patchCart({ status: 'locked', snapshot });
      return Promise.resolve();
    },
    complete: () => {
      calls.push('complete');
      patchCart({ status: 'completed', snapshot: null });
      return Promise.resolve();
    },
    release: (_context: StoreContext, _cartId: Uuid, { as }: { readonly as: string }) => {
      const answer = scripted(`release as ${as}`);
      if (answer !== undefined) return Promise.resolve(answer);
      const held = state.view.cart.snapshot;
      if (held !== null) move(held.paymentSessionId, 'canceled');
      if (state.view.cart.status === 'locked') patchCart({ status: 'active', snapshot: null });
      return Promise.resolve(ok(null));
    },
    overdue: () => Promise.resolve([]),
  };
  const shared = {
    ids: { next: () => uuid(next++) },
    units: { run: <T>(_context: StoreContext, fn: () => Promise<T>) => fn() },
    wait: (ms: number) => {
      state.waits.push(ms);
      return Promise.resolve();
    },
  };
  // The fakes have what the use cases call; the classes behind the types have private parts.
  const completion = new CompleteCheckout({
    ...shared,
    clock,
    measures: {
      placed: (order: object) => {
        state.measured.push({ placed: order });
        return Promise.resolve();
      },
      completed: (provider: string, ms: number) => {
        state.measured.push({ completed: provider, ms });
      },
      returned: () => {
        state.measured.push({ returned: true });
      },
    },
    payments,
    locks,
    stock: {
      commit: ({ whenShort }: { readonly whenShort: string }) =>
        Promise.resolve(scripted(`commit, ${whenShort}`) ?? ok({ oversold: state.oversold })),
    },
    discounts: {
      assignOrder: () => {
        calls.push('discount to order');
        return Promise.resolve();
      },
    },
    customers: { customerOf: () => Promise.resolve(uuid(0xd1)) },
    orders: {
      ofCart: () => Promise.resolve(state.order),
      place: (
        draft: OrderDraft,
        {
          orderId,
          paid,
          held,
          oversold,
        }: { orderId: Uuid; paid: boolean; held?: boolean; oversold: readonly Uuid[] },
      ) => {
        calls.push(
          `place ${paid ? 'paid' : held === true ? 'held' : 'pending'}, ${String(oversold.length)} oversold`,
        );
        state.drafts.push(draft);
        state.order = { id: orderId, name: '#1001', statusToken: 'status-token' };
        return Promise.resolve(state.order);
      },
    },
    held: {
      follow: (_context: StoreContext, session: PaymentSession) => {
        calls.push(`follow ${session.status}`);
        return Promise.resolve();
      },
    },
    drafts: () => ({
      placed: () => {
        calls.push('draft to order');
        return Promise.resolve();
      },
    }),
    alert: (message: string) => {
      state.alerts.push(message);
    },
  } as unknown as CompletionDependencies);
  const checkout = new Checkout(
    {
      ...shared,
      clock,
      payments,
      locks,
      carts: { review: () => Promise.resolve(scripted('review') ?? ok(state.view)) },
      methods: { offered: () => Promise.resolve(state.offered) },
      stock: { hold: () => Promise.resolve(scripted('hold') ?? ok(null)) },
      discounts: {
        claim: (claims: readonly { readonly id: Uuid }[]) =>
          Promise.resolve(
            scripted(`claim ${claims.map(({ id }) => id.slice(-2)).join(' ')}`) ?? ok(null),
          ),
      },
      settings: { execute: () => Promise.resolve(state.settings) },
      work: {
        settleAfter: (_id: Uuid, delay: number) => {
          calls.push(`settle after ${String(delay)}`);
          return Promise.resolve();
        },
      },
    } as unknown as CheckoutDependencies,
    completion,
  );
  return {
    clock,
    context: CONTEXT,
    calls,
    state,
    completion,
    checkout,
    patchCart,
    /** The provider's side: what became of a payment. */
    outcome(id: Uuid, status: PaymentSession['status']) {
      move(id, status);
    },
    request: (over: object = {}) => ({
      key: KEY,
      methodId: CARD.id,
      termsAccepted: false,
      expectedTotal: null,
      locale: 'en',
      storeName: 'Mugs',
      returnUrlOf: (id: string) => `https://shop.example/return?payment=${id}`,
      ...over,
    }),
  };
}
