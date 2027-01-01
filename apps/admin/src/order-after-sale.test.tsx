// Fulfilling and refunding an order in the admin (FUL-002, PAY-004; P4.9.4).
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, me, ORDER, ORDER_PLACED, problem, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { AdminApi, Answer, Order } from './api.ts';

const PAGE = `/stores/${IDS.store}/orders/${ORDER.id}`;
const LINE = String(ORDER.lines[0]?.id);
const EUR = (amount: number) => ({ amount, currency: 'EUR' });

const SHIPMENT: Order['fulfillments'][number] = {
  id: 'ful_01h455vb4pex5vsknk084sn02q',
  status: 'shipped',
  trackingCompany: 'DHL',
  trackingNumber: '1Z',
  trackingUrl: 'https://post.example/1Z',
  shippedAt: '2026-12-21T09:00:00.000Z',
  updatedAt: '2026-12-21T09:00:00.000Z',
  lines: [{ lineId: LINE, quantity: 1 }],
};

const PAID: Order = {
  ...ORDER,
  financialStatus: 'paid',
  actions: ['cancel', 'archive', 'fulfill', 'refund'],
  version: 2,
};

const REFUND: Order['refunds'][number] = {
  id: 'ref_01h455vb4pex5vsknk084sn02q',
  status: 'pending',
  amount: EUR(2_380),
  shippingAmount: EUR(0),
  method: 'provider',
  reason: 'returned',
  note: '',
  errorCode: null,
  createdAt: '2026-12-21T10:00:00.000Z',
  settledAt: null,
  lines: [{ lineId: LINE, quantity: 1, amount: EUR(2_380), restock: true }],
};

type Calculate = AdminApi['calculateOrderRefund'];

/** 23.80 a lamp; what is left is the whole order. */
const previewing =
  (provider: Answer<'calculateOrderRefund'>['provider']): Calculate =>
  ({ body }) =>
    Promise.resolve({
      lines: [],
      shipping: EUR(0),
      maximumShipping: EUR(490),
      suggested: EUR((body.lines?.[0]?.quantity ?? 0) * 2_380),
      maximum: EUR(5_250),
      provider,
    });

describe('fulfilling (FUL-002)', () => {
  it('sends a part with its tracking, and shows the shipment', async () => {
    const api = fakeApi({
      fulfillOrder: () =>
        Promise.resolve({
          ...ORDER,
          fulfillmentStatus: 'partially_fulfilled',
          fulfillments: [SHIPMENT],
        }),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Fulfill' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fulfill order #1001' });
    const units = within(dialog).getByLabelText('Desk lamp, Brass');
    expect(units).toHaveProperty('value', '2');
    const send = within(dialog).getByRole('button', { name: 'Mark as sent' });

    await user.clear(units);
    await user.type(units, '3');
    await user.click(send);
    expect(
      await within(dialog).findByText('Enter a whole number within what is left.'),
    ).toBeTruthy();
    await user.clear(units);
    await user.click(send);
    expect(await within(dialog).findByText('Choose at least one item to send.')).toBeTruthy();
    await user.type(units, '1');
    await user.type(within(dialog).getByLabelText('Carrier'), 'DHL');
    await user.type(within(dialog).getByLabelText('Tracking link'), 'post.example');
    await user.click(send);
    expect(await within(dialog).findByText(/Enter a full address/)).toBeTruthy();
    expect(api.fulfillOrder).not.toHaveBeenCalled();
    await user.clear(within(dialog).getByLabelText('Tracking link'));
    await user.click(send);

    const shipments = await screen.findByRole('list', { name: 'Shipments' });
    expect(within(shipments).getByText('1 × Desk lamp')).toBeTruthy();
    expect(within(shipments).getByRole('link', { name: 'Follow the parcel' })).toHaveProperty(
      'href',
      SHIPMENT.trackingUrl,
    );
    expect(api.fulfillOrder).toHaveBeenCalledWith({
      params: { storeId: IDS.store, orderId: ORDER.id },
      idempotencyKey: expect.any(String) as unknown,
      body: {
        lines: [{ lineId: LINE, quantity: 1 }],
        trackingCompany: 'DHL',
        trackingNumber: '',
        trackingUrl: '',
      },
    });
  }, 15_000);

  it('changes the tracking of what was sent', async () => {
    const sent = { ...ORDER, fulfillments: [SHIPMENT] };
    const api = fakeApi({
      getOrder: () => Promise.resolve(sent),
      updateFulfillment: () =>
        Promise.resolve({ ...sent, fulfillments: [{ ...SHIPMENT, trackingNumber: '2Z' }] }),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Edit tracking' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit tracking' });
    const number = within(dialog).getByLabelText('Tracking number');
    await user.clear(number);
    await user.type(number, '2Z');
    await user.click(within(dialog).getByRole('button', { name: 'Save tracking' }));

    expect(await screen.findByText('2Z')).toBeTruthy();
    expect(api.updateFulfillment).toHaveBeenCalledWith({
      params: { storeId: IDS.store, orderId: ORDER.id, fulfillmentId: SHIPMENT.id },
      body: { trackingCompany: 'DHL', trackingNumber: '2Z', trackingUrl: SHIPMENT.trackingUrl },
    });
  });
});

describe('refunding (PAY-004)', () => {
  it('shows what the choice comes to, sends it, and watches it until it is decided', async () => {
    let asked = false;
    const settled: Order = {
      ...PAID,
      financialStatus: 'partially_refunded',
      totals: { ...PAID.totals, refunded: EUR(2_380) },
      refunds: [{ ...REFUND, status: 'succeeded' }],
      version: 4,
    };
    const api = fakeApi({
      getOrder: () => Promise.resolve(asked ? settled : PAID),
      calculateOrderRefund: previewing({ refunds: 'any', reason: null }),
      refundOrder: () => {
        asked = true;
        return Promise.resolve({ ...PAID, refunds: [REFUND], actions: ['cancel'], version: 3 });
      },
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Refund' }));
    const dialog = await screen.findByRole('dialog', { name: 'Refund order #1001' });
    expect(await within(dialog).findByText('Up to 52.50 EUR can be refunded.')).toBeTruthy();
    const units = within(dialog).getByLabelText('Desk lamp, Brass');
    await user.clear(units);
    await user.type(units, '1');
    await user.click(await within(dialog).findByRole('button', { name: 'Refund 23.80\u00a0EUR' }));

    expect(await screen.findByText(/A refund of 23\.80\sEUR is waiting/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Refund' })).toBeNull();
    expect(api.refundOrder).toHaveBeenCalledWith({
      params: { storeId: IDS.store, orderId: ORDER.id },
      idempotencyKey: expect.any(String) as unknown,
      body: {
        lines: [{ lineId: LINE, quantity: 1, restock: true }],
        shippingAmount: { amount: 0 },
        amount: { amount: 2_380 },
        method: 'provider',
        reason: 'returned',
        note: '',
      },
    });
    expect(await screen.findByText('Partly refunded', {}, { timeout: 5_000 })).toBeTruthy();
    expect(screen.queryByText(/is waiting for the payment provider/)).toBeNull();
  }, 15_000);

  it('records what staff pay back themselves, and keeps the key while nothing changes', async () => {
    const api = fakeApi({
      getOrder: () => Promise.resolve(PAID),
      calculateOrderRefund: previewing({ refunds: 'none', reason: 'window_closed' }),
      refundOrder: () => Promise.reject(problem(503, { code: 'provider_unavailable' })),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Refund' }));
    const dialog = await screen.findByRole('dialog', { name: 'Refund order #1001' });
    expect(await within(dialog).findByText(/only for a short time after/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Amount (EUR)'), '10');
    const submit = await within(dialog).findByRole('button', { name: 'Refund 10\u00a0EUR' });
    await user.click(submit);
    await waitFor(() => {
      expect(api.refundOrder).toHaveBeenCalledTimes(1);
    });
    await user.click(submit);
    await waitFor(() => {
      expect(api.refundOrder).toHaveBeenCalledTimes(2);
    });
    const [first, second] = api.refundOrder.mock.calls.map(([request]) => request);
    expect(first?.body).toMatchObject({ method: 'manual', amount: { amount: 1_000 } });
    expect(second?.idempotencyKey).toBe(first?.idempotencyKey);
  }, 15_000);

  it('refuses more shipping than is left, and can still be left', async () => {
    const api = fakeApi({
      getOrder: () => Promise.resolve(PAID),
      calculateOrderRefund: previewing({ refunds: 'any', reason: null }),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Refund' }));
    const dialog = await screen.findByRole('dialog', { name: 'Refund order #1001' });
    await user.type(await within(dialog).findByLabelText('Shipping (EUR)'), '4.91');
    await user.click(within(dialog).getByRole('button', { name: /^Refund/ }));
    expect(
      await within(dialog).findByText('This is more than is left of the shipping.'),
    ).toBeTruthy();
    expect(api.refundOrder).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Go back' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  }, 15_000);

  it('is not sent before what was chosen last has been calculated', async () => {
    const calculate = previewing({ refunds: 'any', reason: null });
    let answer: (() => void) | undefined;
    const api = fakeApi({
      getOrder: () => Promise.resolve(PAID),
      calculateOrderRefund: async (request) => {
        if (request.body.lines?.length === 1) {
          await new Promise<void>((resolve) => {
            answer = resolve;
          });
        }
        return calculate(request);
      },
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Refund' }));
    const dialog = await screen.findByRole('dialog', { name: 'Refund order #1001' });
    await within(dialog).findByText('Up to 52.50 EUR can be refunded.');
    const units = within(dialog).getByLabelText('Desk lamp, Brass');
    await user.clear(units);
    await user.type(units, '1');
    expect(within(dialog).getByRole('button', { name: 'Refund' })).toHaveProperty('disabled', true);
    await waitFor(() => {
      expect(answer).toBeDefined();
    });
    expect(within(dialog).getByRole('button', { name: 'Refund' })).toHaveProperty('disabled', true);
    answer?.();
    const ready = await within(dialog).findByRole('button', { name: 'Refund 23.80\u00a0EUR' });
    expect(ready).toHaveProperty('disabled', false);
  }, 15_000);

  it('follows cancelling a paid order, starting with everything that is left', async () => {
    const api = fakeApi({
      getOrder: () => Promise.resolve(PAID),
      calculateOrderRefund: previewing({ refunds: 'whole', reason: null }),
      cancelOrder: () =>
        Promise.resolve({
          ...PAID,
          status: 'cancelled',
          cancelledAt: '2026-12-21T09:00:00.000Z',
          cancelReason: 'customer',
          actions: ['refund'],
        }),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Cancel order' }));
    const cancel = await screen.findByRole('dialog', { name: 'Cancel order #1001?' });
    expect(within(cancel).queryByText(/does not give the money back/)).toBeNull();
    await user.click(within(cancel).getByRole('button', { name: 'Cancel order' }));

    const dialog = await screen.findByRole('dialog', { name: 'Refund order #1001' });
    expect(within(dialog).getByLabelText('Desk lamp, Brass')).toHaveProperty('value', '2');
    expect(await within(dialog).findByText(/only the whole payment at once/)).toBeTruthy();
    expect(within(dialog).getByLabelText('Shipping (EUR)')).toHaveProperty('value', '4.90');
    await waitFor(() => {
      expect(api.calculateOrderRefund.mock.lastCall?.[0].body).toEqual({
        lines: [{ lineId: LINE, quantity: 2 }],
        shippingAmount: { amount: 490 },
      });
    });
    expect(api.cancelOrder).toHaveBeenCalledWith(
      expect.objectContaining({ body: { reason: 'customer', restock: true, note: '' } }),
    );
  }, 15_000);

  it('says why a refund failed, and what the timeline knows', async () => {
    const failed: Order = {
      ...PAID,
      refunds: [{ ...REFUND, status: 'failed', errorCode: 'refused', note: 'Second try' }],
    };
    const entries = [
      { type: 'fulfilled' as const, data: { disputeStatus: null, units: 2 } },
      { type: 'tracking_changed' as const, data: { disputeStatus: null } },
      {
        type: 'refunded' as const,
        data: { disputeStatus: null, amount: EUR(100), refundMethod: 'provider' as const },
      },
      {
        type: 'refunded' as const,
        data: { disputeStatus: null, amount: EUR(200), refundMethod: 'manual' as const },
      },
      { type: 'refund_failed' as const, data: { disputeStatus: null, amount: EUR(300) } },
    ].map((entry, index) => ({
      ...ORDER_PLACED,
      ...entry,
      id: `oev_01h455vb4pex5vsknk084sn02${String(index)}`,
    }));
    const api = fakeApi({
      getOrder: () => Promise.resolve(failed),
      listOrderEvents: () =>
        Promise.resolve({ data: entries, page: { nextCursor: null, hasMore: false } }),
    });
    renderAdmin(PAGE, api);
    const refunds = await screen.findByRole('list', { name: 'Refunds' });
    expect(within(refunds).getByText(/refused\. No money moved/)).toBeTruthy();
    expect(within(refunds).getByText('Second try')).toBeTruthy();
    const timeline = await screen.findByRole('list', { name: 'Timeline' });
    for (const text of [
      '2 items were sent',
      'The tracking was changed',
      '1 EUR refunded through the payment provider',
      '2 EUR paid back by staff',
      'The payment provider refused a refund of 3 EUR',
    ]) {
      expect(within(timeline).getByText(text)).toBeTruthy();
    }
  });

  it('is offered to those who may, and nobody else', async () => {
    const permissions = ['store:read', 'orders:read', 'orders:write'] as const;
    const api = fakeApi({
      getMe: () => Promise.resolve(me({ stores: [storeOfMe({ permissions: [...permissions] })] })),
      getOrder: () => Promise.resolve({ ...PAID, fulfillments: [SHIPMENT] }),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Cancel order' }));
    expect(await screen.findByText(/does not give the money back/)).toBeTruthy();
    for (const name of ['Refund', 'Fulfill', 'Edit tracking']) {
      expect(screen.queryByRole('button', { name, hidden: true })).toBeNull();
    }
  });
});
