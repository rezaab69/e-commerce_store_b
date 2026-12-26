import { err, manualClock, notFoundError, ok, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { CartView, PreparedInput } from '../../cart/index.ts';
import type { OrderDraft } from '../../orders/index.ts';
import { ADDRESS, readyView } from '../test-support/testbed.ts';
import {
  type DraftOrderDependencies,
  DraftInvoices,
  DraftOrders,
  draftStatus,
} from './draft-orders.ts';
import type { DraftOrderRecord } from './ports.ts';

const uuid = (n: number) => `0193a9c4-1a2b-7c3d-8e4f-${n.toString(16).padStart(12, '0')}` as Uuid;
const STAFF = uuid(0xa1);
const ORDER = uuid(0xb1);
const CUSTOMER = uuid(0xd1);
const HOW = { by: STAFF, locale: 'fa' };

const INPUT: PreparedInput = {
  currencyCode: 'EUR',
  customerId: null,
  email: 'ada@example.test',
  phone: '',
  shippingAddress: ADDRESS,
  billingAddress: null,
  note: null,
  lines: [],
  shipping: null,
};

function build(initial: CartView = readyView({ isPrepared: true })) {
  let next = 0x100;
  const clock = manualClock('2026-12-20T10:00:00.000Z');
  const state = {
    view: initial,
    draft: null as DraftOrderRecord | null,
    calls: [] as string[],
    placed: [] as OrderDraft[],
  };
  const drafts: ReturnType<DraftOrderDependencies['drafts']> = {
    find: (id) => Promise.resolve(state.draft?.id === id ? state.draft : null),
    findByCart: (cartId) => Promise.resolve(state.draft?.cartId === cartId ? state.draft : null),
    list: () => Promise.resolve(state.draft === null ? [] : [state.draft]),
    insert: (draft) => {
      state.draft = draft;
      return Promise.resolve();
    },
    update: (draft) => {
      state.draft = draft;
      return Promise.resolve();
    },
    placed: (_cartId, orderId) => {
      if (state.draft !== null) state.draft = { ...state.draft, orderId };
      return Promise.resolve();
    },
  };
  const cart = () => Promise.resolve(ok(state.view));
  const useCases = new DraftOrders({
    clock,
    ids: { next: () => uuid(next++) },
    drafts: () => drafts,
    carts: {
      create: cart,
      replace: cart,
      view: cart,
      delete: () => {
        state.calls.push('delete');
        return Promise.resolve(ok(null));
      },
    },
    links: { openingToken: () => Promise.resolve('link') },
    customers: {
      of: (ids) => Promise.resolve(new Map(ids.includes(CUSTOMER) ? [[CUSTOMER, 'Ada']] : [])),
    },
    numbers: { nextDraft: () => Promise.resolve(12) },
    completion: {
      place: async (draft, buyer, { paid }) => {
        state.placed.push(draft);
        state.calls.push(`place ${paid ? 'paid' : 'pending'} for ${buyer.customerId ?? 'a guest'}`);
        await drafts.placed(draft.cartId, ORDER, clock.now());
        return ok({ id: ORDER, name: '#1001', statusToken: 'token' });
      },
    },
    orders: {
      markPaid: (_id, actor) => {
        state.calls.push(`paid by ${actor.type}`);
        // The use case reads whether it worked.
        return Promise.resolve(ok({} as never));
      },
    },
    settings: {
      execute: () =>
        Promise.resolve({
          phone: 'required',
          company: 'required',
          orderNotes: false,
          marketingOptIn: true,
          termsRequired: true,
          captureMode: 'automatic',
          recovery: { enabled: true, afterHours: 10, discountCode: '' },
          version: 1,
        }),
    },
    events: {
      sent: (_draft, by) => {
        state.calls.push(`sent by ${by ?? 'nobody'}`);
        return Promise.resolve();
      },
    },
  });
  const created = async (input: Partial<PreparedInput> = {}) => {
    const made = await useCases.create({ ...INPUT, ...input }, STAFF);
    if (!made.ok) throw new Error(made.error.message);
    return made.value;
  };
  return { state, useCases, created, drafts };
}

describe('draft orders (ORD-008; P6.7.3)', () => {
  it('have a number and what the list shows', async () => {
    const { created } = build();
    const { draft, token } = await created();
    expect(draft).toMatchObject({
      number: 12,
      email: 'ada@example.test',
      customerName: 'Ada Lovelace',
      itemCount: 1,
      totalAmount: 2_490,
      createdBy: STAFF,
      version: 1,
    });
    expect(draftStatus(draft)).toBe('open');
    expect(token).toBe('link');
  });

  it('are of a customer the store has', async () => {
    const { created, useCases } = build();
    const { draft } = await created({ customerId: CUSTOMER, shippingAddress: null });
    expect(draft.customerName).toBe('Ada');
    expect(await useCases.create({ ...INPUT, customerId: uuid(9) }, STAFF)).toMatchObject({
      error: { issues: [{ path: 'customerId', code: 'not_found' }] },
    });
  });

  it('change only from the version that was read', async () => {
    const { created, useCases } = build();
    const { draft } = await created();
    expect(await useCases.replace(draft.id, 1, INPUT)).toMatchObject({
      value: { kind: 'updated', view: { draft: { version: 2 } } },
    });
    expect(await useCases.replace(draft.id, 1, INPUT)).toMatchObject({
      value: { kind: 'conflict', current: { draft: { version: 2 } } },
    });
    expect(await useCases.replace(uuid(9), 1, INPUT)).toMatchObject({
      error: { code: 'not_found' },
    });
  });

  it('are sent to their customer, with a message', async () => {
    const { created, state, useCases } = build();
    const { draft } = await created();
    const sent = await useCases.send(draft.id, 'As agreed on the phone', STAFF);
    expect(sent).toMatchObject({ value: { draft: { message: 'As agreed on the phone' } } });
    expect(sent.ok && draftStatus(sent.value.draft)).toBe('sent');
    expect(state.calls).toEqual([`sent by ${STAFF}`]);
  });

  it('are not sent without an address to send them to', async () => {
    const { created, useCases, state } = build(readyView({ email: null }));
    const { draft } = await created();
    expect(await useCases.send(draft.id, '', STAFF)).toMatchObject({
      error: { issues: [{ path: 'email', code: 'required' }] },
    });
    expect(
      await useCases.complete(draft.id, { paid: true, paymentName: 'Cash' }, HOW),
    ).toMatchObject({ error: { issues: [{ path: 'email', code: 'required' }] } });
    expect(state.calls).toEqual([]);
  });

  it('become an order that is paid elsewhere, now or later', async () => {
    const { created, state, useCases } = build();
    const { draft } = await created();
    const done = await useCases.complete(draft.id, { paid: true, paymentName: 'Cash' }, HOW);
    // What the store asks of shoppers, such as a phone number, is not asked of staff.
    expect(done).toMatchObject({ ok: true, value: { draft: { orderId: ORDER }, token: null } });
    expect(state.calls).toEqual(['place pending for a guest', 'paid by user']);
    expect(state.placed[0]).toMatchObject({
      locale: 'fa',
      payment: { provider: 'manual', name: 'Cash' },
    });
    const later = build();
    const other = await later.created();
    await later.useCases.complete(other.draft.id, { paid: false, paymentName: 'Transfer' }, HOW);
    expect(later.state.calls).toEqual(['place pending for a guest']);
  });

  it('are not completed while their customer pays, nor twice', async () => {
    const { created, state, useCases } = build();
    const { draft } = await created();
    const complete = () => useCases.complete(draft.id, { paid: true, paymentName: 'Cash' }, HOW);
    state.view = readyView({ status: 'locked' });
    expect(await complete()).toMatchObject({ error: { meta: { reason: 'being_paid' } } });
    state.view = readyView({ status: 'completed' });
    expect(await complete()).toMatchObject({ error: { meta: { reason: 'completed' } } });
    state.draft = { ...draft, orderId: ORDER };
    expect(await useCases.send(draft.id, '', STAFF)).toMatchObject({
      error: { meta: { reason: 'completed' } },
    });
  });

  it('go with their cart', async () => {
    const { created, state, useCases } = build();
    const { draft } = await created();
    expect(await useCases.delete(draft.id)).toMatchObject({ ok: true });
    expect(state.calls).toEqual(['delete']);
    expect(await useCases.delete(uuid(9))).toEqual(err(notFoundError('Draft order')));
  });
});

describe('the email with the link of a draft', () => {
  it('is for one that waits to be paid', async () => {
    const bed = build();
    const { draft } = await bed.created();
    const summary = { token: 'link', currency: 'EUR' as const, lines: [] };
    const invoices = new DraftInvoices(() => bed.drafts, {
      summaryOf: () => Promise.resolve(summary),
    });
    expect(await invoices.recipientOf(draft.cartId)).toBe('ada@example.test');
    expect(await invoices.invoiceOf(draft.cartId)).toMatchObject({
      name: '#D12',
      token: 'link',
      total: { amount: 2_490, currency: 'EUR' },
    });
    bed.state.draft = { ...draft, orderId: ORDER };
    expect(await invoices.recipientOf(draft.cartId)).toBeNull();
    expect(await invoices.invoiceOf(draft.cartId)).toBeNull();
  });
});
