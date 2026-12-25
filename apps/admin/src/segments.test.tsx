import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  CUSTOMER,
  CUSTOMER_EVENTS,
  fakeApi,
  IDS,
  me,
  problem,
  SEGMENT,
  storeOfMe,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const STORE = `/stores/${IDS.store}`;
const PAGE = `${STORE}/segments/${SEGMENT.id}`;
const readOnly = () =>
  Promise.resolve(me({ stores: [storeOfMe({ permissions: ['store:read', 'customers:read'] })] }));

describe('Segments (CUS-004, P6.1.2)', () => {
  it('lists segments with how many customers they have, and opens one', async () => {
    const { router, user } = renderAdmin(`${STORE}/segments`);
    const table = await screen.findByRole('table', { name: 'Segments' });
    expect(within(table).getByText('12')).toBeTruthy();
    expect(within(table).getByText(/^Counted/)).toBeTruthy();
    // The table is drawn again once the store's time zone is known: the link of the moment is used.
    await waitFor(async () => {
      await user.click(within(table).getByRole('link', { name: 'Big spenders' }));
      expect(router.state.location.pathname).toBe(PAGE);
    });
  });

  it('says what segments are for while there are none, and when none matches', async () => {
    const api = fakeApi({
      listSegments: () => Promise.resolve({ data: [], page: { nextCursor: null, hasMore: false } }),
    });
    const { user } = renderAdmin(`${STORE}/segments`, api);
    expect(await screen.findByText('Group your customers')).toBeTruthy();
    await user.type(screen.getByLabelText('Search segments'), 'x');
    expect(await screen.findByText('No segments match')).toBeTruthy();
  });

  it('creates a segment from conditions, counting the customers as they are written', async () => {
    const api = fakeApi({ createSegment: () => Promise.resolve(SEGMENT) });
    const { router, user } = renderAdmin(`${STORE}/segments/new`, api);

    await user.click(await screen.findByRole('button', { name: 'Create segment' }));
    expect(await screen.findByText('Give the segment a name.')).toBeTruthy();
    expect(screen.getByText('Fill this in.')).toBeTruthy();
    expect(api.createSegment).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Name'), 'Regulars');
    await user.type(screen.getByLabelText('Condition 1 value'), '3');
    expect(await screen.findByText('12 customers match now')).toBeTruthy();
    expect(api.countSegmentMatches).toHaveBeenLastCalledWith(
      {
        params: { storeId: IDS.store },
        query: {
          match: 'all',
          conditions: '[{"field":"ordersCount","relation":"at_least","value":3}]',
        },
      },
      expect.anything(),
    );

    await user.click(screen.getByRole('button', { name: 'Add condition' }));
    await user.click(screen.getByRole('combobox', { name: 'Condition 2' }));
    await user.click(await screen.findByRole('option', { name: 'Marketing emails' }));
    await user.click(screen.getByRole('button', { name: 'Create segment' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(PAGE);
    });
    expect(api.createSegment).toHaveBeenCalledWith({
      params: { storeId: IDS.store },
      body: {
        name: 'Regulars',
        match: 'all',
        conditions: [
          { field: 'ordersCount', relation: 'at_least', value: 3 },
          { field: 'marketing', relation: 'is', value: 'subscribed' },
        ],
      },
    });
  });

  it('shows a saved segment’s money and region, and leads to its customers', async () => {
    renderAdmin(PAGE);
    expect(await screen.findByRole('heading', { name: 'Big spenders' })).toBeTruthy();
    expect(screen.getByLabelText('Condition 1 value')).toHaveProperty('value', '500.00');
    expect(screen.getByRole('combobox', { name: 'Condition 2 region' }).textContent).toContain(
      'California',
    );
    expect(screen.getByRole('link', { name: 'View the customers' }).getAttribute('href')).toContain(
      `segment=${SEGMENT.id}`,
    );
  });

  it('names a taken name, and saves over someone else’s change on request', async () => {
    const theirs = { ...SEGMENT, name: 'VIPs', version: 5 };
    const api = fakeApi({
      updateSegment: () => Promise.reject(problem(409, { code: 'conflict' })),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.type(await screen.findByLabelText('Name'), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Another segment has this name.')).toBeTruthy();

    api.updateSegment.mockImplementation(() => Promise.reject(problem(412, { current: theirs })));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Someone else changed this segment')).toBeTruthy();
    api.updateSegment.mockImplementation(() => Promise.resolve({ ...theirs, version: 6 }));
    await user.click(screen.getByRole('button', { name: 'Save mine over it' }));
    expect(await screen.findByText('Segment saved')).toBeTruthy();
    expect(api.updateSegment).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedVersion: 5 }),
    );
  });

  it('is deleted after asking, and kept while a discount uses it', async () => {
    const api = fakeApi({
      deleteSegment: () => Promise.reject(problem(409, { code: 'conflict' })),
    });
    const { router, user } = renderAdmin(PAGE, api);
    const remove = async () => {
      await user.click(await screen.findByRole('button', { name: 'Delete segment' }));
      const dialog = await screen.findByRole('alertdialog');
      await user.click(within(dialog).getByRole('button', { name: 'Delete segment' }));
    };
    await remove();
    expect(await screen.findByText(/A discount is limited to this segment/)).toBeTruthy();
    api.deleteSegment.mockImplementation(() => Promise.resolve(undefined));
    await remove();
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`${STORE}/segments`);
    });
  });

  it('is only shown to a role that only reads', async () => {
    renderAdmin(PAGE, fakeApi({ getMe: readOnly }));
    expect(await screen.findByText(/your role does not let you change it/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete segment' })).toBeNull();
  });
});

describe('Customers and subscribers (P6.1.3, P6.1.4)', () => {
  it('lists the customers of a segment, and exports what the list shows', async () => {
    const api = fakeApi({ createBulkJob: () => Promise.reject(problem(500)) });
    const { user } = renderAdmin(`${STORE}/customers?segment=${SEGMENT.id}&tag=vip`, api);
    expect(await screen.findByText('Segment: Big spenders')).toBeTruthy();
    expect(screen.getByText('Tag: vip')).toBeTruthy();
    expect(api.listCustomers).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({ segmentId: SEGMENT.id, tag: 'vip' }) as unknown,
      }),
      expect.anything(),
    );
    await user.click(screen.getByRole('button', { name: 'Export' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export customers' });
    expect(within(dialog).getByLabelText('The customers in the current view')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => {
      expect(api.createBulkJob).toHaveBeenCalledWith(
        expect.objectContaining({
          body: {
            kind: 'customer_export',
            filters: { segmentId: SEGMENT.id, tag: 'vip' },
          },
        }),
      );
    });
  });

  it('lists subscribers with when and where they agreed', async () => {
    const api = fakeApi();
    const { user } = renderAdmin(`${STORE}/customers/subscribers`, api);
    const table = await screen.findByRole('table', { name: 'Subscribers' });
    expect(within(table).getByText(/2026.*\(in their account\)/)).toBeTruthy();
    expect(api.listCustomers).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({ marketing: 'subscribed' }) as unknown,
      }),
      expect.anything(),
    );
    await user.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByRole('dialog', { name: 'Import customers' })).toBeTruthy();
  });

  it('offers no export to a role that may not have it', async () => {
    renderAdmin(`${STORE}/customers`, fakeApi({ getMe: readOnly }));
    expect(await screen.findByRole('table', { name: 'Customers' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
  });
});

describe('a customer’s timeline (CUS-004)', () => {
  it('tells what happened, and takes a note', async () => {
    const [first] = CUSTOMER_EVENTS;
    if (first === undefined) throw new Error('No event');
    const api = fakeApi({ createCustomerComment: () => Promise.resolve(first) });
    const { user } = renderAdmin(`${STORE}/customers/${CUSTOMER.id}`, api);
    const list = await screen.findByRole('list', { name: 'Timeline' });
    expect(within(list).getByRole('link', { name: 'Placed order #1001' })).toBeTruthy();
    expect(within(list).getByText('Wants an invoice')).toBeTruthy();
    expect(within(list).getByText('Agreed to marketing emails (in their account)')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await screen.findByText('Write the note first.')).toBeTruthy();
    await user.type(screen.getByLabelText('Add a note'), 'Called back');
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => {
      expect(api.createCustomerComment).toHaveBeenCalledWith({
        params: { storeId: IDS.store, customerId: CUSTOMER.id },
        body: { message: 'Called back' },
      });
    });
  });
});
