import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  CUSTOMER,
  EXPORT_JOB,
  fakeApi,
  IDS,
  me,
  ORDER,
  ORDER_PLACED,
  problem,
  storeOfMe,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const ORDERS = `/stores/${IDS.store}/orders`;
const PAGE = `${ORDERS}/${ORDER.id}`;
const NO_PAGE = { nextCursor: null, hasMore: false };

const readOnly = () =>
  Promise.resolve(me({ stores: [storeOfMe({ permissions: ['store:read', 'orders:read'] })] }));

const paid = {
  ...ORDER,
  financialStatus: 'paid' as const,
  actions: ['cancel' as const, 'archive' as const],
  version: 2,
};

describe('Orders (ORD-001, P4.8.5)', () => {
  it('lists orders with whose they are, their statuses and totals', async () => {
    renderAdmin(ORDERS);
    const table = await screen.findByRole('table', { name: 'Orders' });
    expect(within(table).getByRole('link', { name: '#1001' })).toBeTruthy();
    for (const text of ['Ada Byron', 'Payment pending', 'Unfulfilled', '2 items', '52.50 EUR']) {
      expect(within(table).getByText(text)).toBeTruthy();
    }
  });

  it('filters in the address, by days of the store’s time zone, and takes filters away', async () => {
    const { api, router, user } = renderAdmin(
      `${ORDERS}?payment=pending&tag=gift&from=2026-12-01&to=2026-12-24&customer=${CUSTOMER.id}`,
    );
    await screen.findByRole('table', { name: 'Orders' });
    expect(api.listOrders).toHaveBeenLastCalledWith(
      {
        params: { storeId: IDS.store },
        query: expect.objectContaining({
          financialStatus: 'pending',
          tag: 'gift',
          customerId: CUSTOMER.id,
          'placedAt[gte]': '2026-11-30T23:00:00.000Z',
          'placedAt[lt]': '2026-12-24T23:00:00.000Z',
        }) as unknown,
      },
      expect.anything(),
    );
    const chips = screen.getByRole('list', { name: 'Active filters' });
    expect(await within(chips).findByText('Customer: Ada Byron')).toBeTruthy();
    expect(within(chips).getByText('Until Dec 24, 2026')).toBeTruthy();
    for (const name of [/Customer: /, /Tag: gift/, /From /, /Until /, /Payment pending/]) {
      await user.click(
        within(screen.getByRole('list', { name: 'Active filters' })).getByRole('button', { name }),
      );
    }
    await waitFor(() => {
      expect(router.state.location.search).toEqual({});
    });
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Archived' }));
    await user.type(screen.getByLabelText('Search orders'), '#1001');
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ status: 'archived', q: '#1001' });
    });
  });

  it('says what the list is for while it is empty, and when nothing matches', async () => {
    const api = fakeApi({ listOrders: () => Promise.resolve({ data: [], page: NO_PAGE }) });
    const { user } = renderAdmin(`${ORDERS}?status=cancelled`, api);
    expect(await screen.findByText('No orders match')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('No open orders')).toBeTruthy();
  });

  it('shows the open orders until another status is chosen', async () => {
    const { api, router, user } = renderAdmin(ORDERS);
    await screen.findByRole('table', { name: 'Orders' });
    const asked = () => api.listOrders.mock.lastCall?.[0].query;
    expect(asked()).toMatchObject({ status: 'open' });
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Any status' }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ status: 'all' });
    });
    await waitFor(() => {
      expect(asked()).not.toHaveProperty('status');
    });
  });

  it('exports what the list shows (ORD-007)', async () => {
    const api = fakeApi({
      createBulkJob: () => Promise.resolve({ job: EXPORT_JOB, upload: null }),
    });
    const { router, user } = renderAdmin(`${ORDERS}?payment=paid&to=2026-12-24`, api);
    await screen.findByRole('table', { name: 'Orders' });
    await user.click(screen.getByRole('button', { name: 'Export' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export orders' });
    expect(within(dialog).getByRole('radio', { name: /in the current view/ })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stores/${IDS.store}/bulk-jobs`);
    });
    expect(api.createBulkJob.mock.lastCall?.[0].body).toEqual({
      kind: 'order_export',
      filters: {
        status: 'open',
        financialStatus: 'paid',
        placedBefore: '2026-12-24T23:00:00.000Z',
      },
    });
  });

  it('is reached from a customer who has orders', async () => {
    const api = fakeApi({ getCustomer: () => Promise.resolve({ ...CUSTOMER, ordersCount: 1 }) });
    const { router, user } = renderAdmin(`/stores/${IDS.store}/customers/${CUSTOMER.id}`, api);
    await user.click(await screen.findByRole('link', { name: 'View their orders' }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ customer: CUSTOMER.id, status: 'all' });
    });
  });
});

describe('an order (ORD-002, ORD-003, ORD-005, P4.8.5)', () => {
  it('shows what was sold, what it came to, whose it is and what happened', async () => {
    renderAdmin(PAGE);
    expect(await screen.findByRole('heading', { name: 'Order #1001' })).toBeTruthy();
    const items = screen.getByRole('region', { name: 'Items' });
    for (const text of [
      'Desk lamp',
      'Brass',
      'Engraving',
      'Discount (TEN)',
      'MwSt 19%',
      '52.50 EUR',
    ]) {
      expect(within(items).getByText(text)).toBeTruthy();
    }
    expect(screen.getByRole('link', { name: 'Ada Byron' })).toBeTruthy();
    expect(screen.getByText(/United Kingdom/)).toBeTruthy();
    expect(screen.getByText('Same as the shipping address')).toBeTruthy();
    expect(screen.getByText('Please ring twice.')).toBeTruthy();
    expect(screen.getByText('No payment has been received yet.')).toBeTruthy();
    expect(await screen.findByText('The order was placed')).toBeTruthy();
  });

  it('is marked as paid after asking', async () => {
    const api = fakeApi({
      markOrderPaid: () =>
        Promise.resolve({
          ...paid,
          transactions: [
            {
              id: 'txn_01h455vb4pex5vsknk084sn02q',
              kind: 'sale' as const,
              status: 'success' as const,
              amount: ORDER.total,
              provider: 'cash_on_delivery',
              providerRef: '',
              processedAt: '2026-12-21T09:00:00.000Z',
            },
          ],
        }),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Mark as paid' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Mark order #1001 as paid?' });
    expect(within(dialog).getByText(/52\.50\sEUR/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Mark as paid' }));

    expect(await screen.findByText('Recorded by staff')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark as paid' })).toBeNull();
    expect(api.markOrderPaid).toHaveBeenCalledWith({
      params: { storeId: IDS.store, orderId: ORDER.id },
      idempotencyKey: expect.any(String) as unknown,
    });
  });

  it('has a held payment taken or given up, and waits for the provider (PAY-009)', async () => {
    const held = {
      ...ORDER,
      financialStatus: 'authorized' as const,
      captureBefore: '2026-12-26T10:00:00.000Z',
      actions: ['capture' as const, 'void' as const],
    };
    const api = fakeApi({
      getOrder: () => Promise.resolve(held),
      captureOrderPayment: () =>
        Promise.resolve({ ...held, paymentAction: 'capture' as const, actions: [] }),
    });
    const { user } = renderAdmin(PAGE, api);
    expect(
      await screen.findByText('The payment of 52.50 EUR is held and not taken yet.'),
    ).toBeTruthy();
    expect(screen.getByText(/^Take it before Dec 26, 2026/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Give payment up' }));
    const giving = await screen.findByRole('alertdialog', { name: /^Give up the payment/ });
    await user.click(within(giving).getByRole('button', { name: 'Go back' }));
    await user.click(screen.getByRole('button', { name: 'Take payment' }));
    const taking = await screen.findByRole('alertdialog', {
      name: 'Take the payment of order #1001?',
    });
    await user.click(within(taking).getByRole('button', { name: 'Take payment' }));
    expect(await screen.findByText('The payment provider is taking the payment.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Take payment' })).toBeNull();
    expect(api.captureOrderPayment).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: expect.any(String) as unknown }),
    );
  });

  it('gives its invoice and packing slip as files (ORD-006)', async () => {
    const saved: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function save(
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:file', revokeObjectURL: () => undefined }),
    );
    const api = fakeApi({
      createOrderDocument: () =>
        Promise.resolve({
          filename: 'invoice-1001.pdf',
          contentType: 'application/pdf',
          content: btoa('%PDF-1.7'),
        }),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Invoice' }));
    await waitFor(() => {
      expect(saved).toEqual(['invoice-1001.pdf']);
    });
    api.createOrderDocument.mockImplementation(() => Promise.reject(problem(500)));
    await user.click(screen.getByRole('button', { name: 'Packing slip' }));
    expect(await screen.findByText('The document was not made')).toBeTruthy();
    expect(api.createOrderDocument.mock.calls.map(([{ params }]) => params.documentType)).toEqual([
      'invoice',
      'packing_slip',
    ]);
    click.mockRestore();
  });

  it('is cancelled with a reason, and says that a paid order’s money stays', async () => {
    const api = fakeApi({
      getOrder: () => Promise.resolve(paid),
      cancelOrder: () =>
        Promise.resolve({
          ...paid,
          status: 'cancelled' as const,
          cancelledAt: '2026-12-21T09:00:00.000Z',
          cancelReason: 'out_of_stock' as const,
          actions: [],
        }),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Cancel order' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel order #1001?' });
    expect(within(dialog).getByText(/does not give the money back/)).toBeTruthy();
    await user.click(within(dialog).getByRole('combobox', { name: 'Reason' }));
    await user.click(await screen.findByRole('option', { name: 'Items are not available' }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'Return the items to stock' }));
    await user.type(within(dialog).getByLabelText('Note'), 'Broken in the warehouse');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel order' }));

    expect(await screen.findByText(/The payment has not been refunded/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull();
    expect(api.cancelOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { reason: 'out_of_stock', restock: false, note: 'Broken in the warehouse' },
      }),
    );
  });

  it('is archived and opened again', async () => {
    const api = fakeApi({
      archiveOrder: () =>
        Promise.resolve({ ...ORDER, status: 'archived' as const, actions: ['unarchive' as const] }),
      unarchiveOrder: () => Promise.resolve(ORDER),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Archive' }));
    await user.click(await screen.findByRole('button', { name: 'Move back to open' }));
    expect(await screen.findByRole('button', { name: 'Archive' })).toBeTruthy();
  });

  it('reads the order again when somebody else was faster', async () => {
    const api = fakeApi({ archiveOrder: () => Promise.reject(problem(409, { code: 'conflict' })) });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Archive' }));
    expect(await screen.findByText('Someone else changed this order.')).toBeTruthy();
    await waitFor(() => {
      expect(api.getOrder).toHaveBeenCalledTimes(2);
    });
  });

  it('keeps tags, each once, and shows a change made meanwhile', async () => {
    const api = fakeApi({
      updateOrder: ({ body }) => Promise.resolve({ ...ORDER, tags: [...body.tags], version: 2 }),
    });
    const { user } = renderAdmin(PAGE, api);
    const tags = await screen.findByLabelText('Tags of this order');
    await user.type(tags, `, ${'x'.repeat(41)}`);
    await user.click(screen.getByRole('button', { name: 'Save tags' }));
    expect(await screen.findByText('Use at most 50 different tags of 40 characters.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: `Remove tag ${'x'.repeat(41)}` }));
    await user.type(tags, 'gift, vip, gift');
    await user.click(screen.getByRole('button', { name: 'Save tags' }));
    expect(await screen.findByText('Tags saved')).toBeTruthy();
    expect(api.updateOrder).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: { tags: ['gift', 'vip'] }, expectedVersion: 1 }),
    );

    const theirs = { ...ORDER, tags: ['theirs'], version: 9 };
    api.updateOrder.mockImplementation(() => Promise.reject(problem(412, { current: theirs })));
    await user.type(tags, ', mine');
    await user.click(screen.getByRole('button', { name: 'Save tags' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Remove tag theirs' })).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: 'Remove tag mine' })).toBeNull();
  });

  it('takes notes onto the timeline and tells every kind of entry', async () => {
    const actor = { type: 'user' as const, name: 'Grace' };
    const entries = [
      {
        type: 'cancelled' as const,
        data: { disputeStatus: null, reason: 'fraud' as const, restocked: false },
      },
      {
        type: 'tags_changed' as const,
        data: { disputeStatus: null, added: ['a', 'b'], removed: ['c'] },
      },
      {
        type: 'oversold' as const,
        data: { disputeStatus: null, variantIds: ['var_01h455vb4pex5vsknk084sn02q'] },
      },
      { type: 'comment' as const, data: { disputeStatus: null }, message: 'Call before noon' },
    ].map((entry, index) => ({
      ...ORDER_PLACED,
      ...entry,
      actor,
      id: `oev_01h455vb4pex5vsknk084sn02${String(index)}`,
    }));
    const api = fakeApi({
      listOrderEvents: ({ query }) =>
        Promise.resolve(
          query?.cursor === undefined
            ? { data: entries, page: { nextCursor: 'more', hasMore: true } }
            : { data: [ORDER_PLACED], page: NO_PAGE },
        ),
      createOrderComment: () => Promise.resolve(ORDER_PLACED),
    });
    const { user } = renderAdmin(PAGE, api);
    const timeline = await screen.findByRole('list', { name: 'Timeline' });
    for (const text of [
      'Cancelled, items not returned to stock (Suspected fraud)',
      'Tags added: a and b. Tags removed: c.',
      '1 item was sold beyond the stock',
      'Call before noon',
    ]) {
      expect(within(timeline).getByText(text)).toBeTruthy();
    }
    expect(within(timeline).getAllByText(/Grace/)).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: 'Show older entries' }));
    expect(await screen.findByText('The order was placed')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await screen.findByText('Write the note first.')).toBeTruthy();
    await user.type(screen.getByLabelText('Add a note'), ' Packed ');
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Add a note')).toHaveProperty('value', '');
    });
    expect(api.createOrderComment).toHaveBeenCalledWith({
      params: { storeId: IDS.store, orderId: ORDER.id },
      body: { message: 'Packed' },
    });
  });

  it('shows everything and changes nothing for a role that only reads', async () => {
    renderAdmin(PAGE, fakeApi({ getMe: readOnly }));
    expect(await screen.findByRole('heading', { name: 'Order #1001' })).toBeTruthy();
    expect(screen.getByText('gift')).toBeTruthy();
    for (const name of ['Cancel order', 'Archive', 'Mark as paid', 'Add note', 'Save tags']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.queryByRole('link', { name: 'Ada Byron' })).toBeNull();
  });
});
