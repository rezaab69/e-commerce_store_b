import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { DISCOUNT, fakeApi, IDS, me, problem, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const DISCOUNTS = `/stores/${IDS.store}/discounts`;
const PAGE = `${DISCOUNTS}/${DISCOUNT.id}`;

describe('Discounts (DSC-001, P4.5.5)', () => {
  it('lists codes with what they do and how often they were used', async () => {
    const used = { ...DISCOUNT, usedCount: 7 };
    const free = {
      ...DISCOUNT,
      id: 'disc_01h455vb4pex5vsknk084sn03q',
      code: 'FREESHIP',
      value: { kind: 'free_shipping' as const },
      target: { type: 'order' as const },
      usageLimit: null,
      state: 'expired' as const,
      endsAt: '2026-12-10T09:00:00.000Z',
    };
    const fixed = {
      ...free,
      id: 'disc_01h455vb4pex5vsknk084sn04q',
      code: 'FIVE',
      value: { kind: 'fixed_amount' as const, amount: { amount: 500 } },
    };
    const api = fakeApi({
      listDiscounts: () =>
        Promise.resolve({
          data: [used, free, fixed],
          page: { nextCursor: null, hasMore: false },
        }),
    });
    const { router, user } = renderAdmin(DISCOUNTS, api);

    const table = await screen.findByRole('table', { name: 'Discounts' });
    const row = (code: string) =>
      within(within(table).getByRole('link', { name: code }).closest('tr') as HTMLElement);
    expect(row('LAMPS15').getByText('12.5% off, 1 product')).toBeTruthy();
    expect(row('LAMPS15').getByText('7 of 100')).toBeTruthy();
    expect(row('FREESHIP').getByText('Free shipping')).toBeTruthy();
    expect(row('FREESHIP').getByText('Expired')).toBeTruthy();
    expect(row('FIVE').getByText('€5.00 off, the whole order')).toBeTruthy();

    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Scheduled' }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ state: 'scheduled' });
    });
    expect(api.listDiscounts).toHaveBeenLastCalledWith(
      {
        params: { storeId: IDS.store },
        query: expect.objectContaining({ state: 'scheduled' }) as unknown,
      },
      expect.anything(),
    );
  });

  it('says what the list is for while it is empty, and when nothing matches', async () => {
    const api = fakeApi({
      listDiscounts: () =>
        Promise.resolve({ data: [], page: { nextCursor: null, hasMore: false } }),
    });
    const { user } = renderAdmin(`${DISCOUNTS}?state=expired`, api);
    expect(await screen.findByText('No discounts match')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('Offer your first discount')).toBeTruthy();
  });

  it('creates a code for chosen products, checked before it is sent', async () => {
    const api = fakeApi({
      createDiscount: () =>
        Promise.reject(
          problem(409, {
            code: 'conflict',
            errors: [{ path: 'code', code: 'taken', message: 'taken' }],
          }),
        ),
    });
    const { router, user } = renderAdmin(`${DISCOUNTS}/new`, api);

    await user.type(await screen.findByLabelText('Discount code'), 'MUGS 5');
    await user.click(screen.getByRole('combobox', { name: 'Applies to' }));
    await user.click(await screen.findByRole('option', { name: 'Chosen products' }));
    await user.click(screen.getByRole('button', { name: 'Create discount' }));
    expect(
      await screen.findByText('Use letters, digits, hyphens and underscores, without spaces.'),
    ).toBeTruthy();
    expect(screen.getByText('Enter a percentage above 0 and up to 100, such as 15.')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Choose at least one product.');
    expect(api.createDiscount).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText('Discount code'));
    await user.type(screen.getByLabelText('Discount code'), 'MUGS5');
    await user.type(screen.getByLabelText('Percentage off'), '5');
    await user.click(screen.getByRole('button', { name: 'Add products' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('checkbox', { name: /Brass desk lamp/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add products' }));
    await user.type(screen.getByLabelText('Uses in total'), '50');
    await user.click(screen.getByRole('button', { name: 'Create discount' }));
    expect(await screen.findByText('Another discount has this code.')).toBeTruthy();

    api.createDiscount.mockImplementation(() => Promise.resolve(DISCOUNT));
    await user.click(screen.getByRole('button', { name: 'Create discount' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(PAGE);
    });
    expect(api.createDiscount).toHaveBeenLastCalledWith({
      params: { storeId: IDS.store },
      body: {
        code: 'MUGS5',
        title: '',
        enabled: true,
        value: { kind: 'percentage', percentageBps: 500 },
        target: { type: 'products', ids: [IDS.product] },
        minSubtotal: null,
        minQuantity: null,
        usageLimit: 50,
        usageLimitPerCustomer: null,
        endsAt: null,
      },
    });
  });

  it('changes the type and collections of a code, and turns it off', async () => {
    const gone = { id: IDS.product, title: null };
    const shown = { ...DISCOUNT, target: { type: 'products' as const, items: [gone] } };
    const api = fakeApi({
      getDiscount: () => Promise.resolve(shown),
      updateDiscount: () => Promise.resolve({ ...shown, version: 4 }),
    });
    const { user } = renderAdmin(PAGE, api);

    expect(await screen.findByText('No longer in your catalog')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Remove No longer in your catalog' }));
    await user.click(screen.getByRole('combobox', { name: 'Applies to' }));
    await user.click(await screen.findByRole('option', { name: 'Chosen collections' }));
    await user.click(screen.getByRole('button', { name: 'Add collections' }));
    const dialog = await screen.findByRole('dialog');
    const [first] = await within(dialog).findAllByRole('checkbox');
    if (first === undefined) throw new Error('no collection');
    await user.click(first);
    await user.click(within(dialog).getByRole('button', { name: 'Add collections' }));
    await user.click(screen.getByRole('combobox', { name: 'Type' }));
    await user.click(await screen.findByRole('option', { name: 'Fixed amount' }));
    await user.type(screen.getByLabelText('Amount off (EUR)'), '7.50');
    await user.click(screen.getByLabelText('Shoppers can use this code'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Discount saved')).toBeTruthy();
    expect(api.updateDiscount).toHaveBeenCalledWith({
      params: { storeId: IDS.store, discountId: DISCOUNT.id },
      body: expect.objectContaining({
        enabled: false,
        value: { kind: 'fixed_amount', amount: { amount: 750 } },
        target: { type: 'collections', ids: [IDS.collection] },
        startsAt: DISCOUNT.startsAt,
      }) as unknown,
      expectedVersion: 3,
    });
  });

  it('says when someone else changed it, and saves over it or loads theirs', async () => {
    const theirs = { ...DISCOUNT, title: 'Theirs', version: 5 };
    const api = fakeApi({
      updateDiscount: () => Promise.reject(problem(412, { current: theirs })),
    });
    const { user } = renderAdmin(PAGE, api);

    const title = await screen.findByLabelText('Name shown to shoppers');
    await user.type(title, '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('button', { name: 'Save mine over it' }));
    await waitFor(() => {
      expect(api.updateDiscount).toHaveBeenLastCalledWith(
        expect.objectContaining({ expectedVersion: 5 }),
      );
    });
    await user.click(await screen.findByRole('button', { name: 'Reload theirs' }));
    await waitFor(() => {
      expect(title).toHaveProperty('value', 'Theirs');
    });
  });

  it('deletes a code nobody used, and explains why a used one stays', async () => {
    const api = fakeApi({
      deleteDiscount: () => Promise.reject(problem(409, { code: 'conflict' })),
    });
    const { router, user } = renderAdmin(PAGE, api);
    const remove = async () => {
      await user.click(await screen.findByRole('button', { name: 'Delete discount' }));
      await user.click(await screen.findByRole('button', { name: 'Delete' }));
    };
    await remove();
    expect(await screen.findByText(/Turn it off instead/)).toBeTruthy();
    api.deleteDiscount.mockImplementation(() => Promise.resolve(undefined));
    await remove();
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(DISCOUNTS);
    });
    expect(api.deleteDiscount).toHaveBeenLastCalledWith({
      params: { storeId: IDS.store, discountId: DISCOUNT.id },
      expectedVersion: 3,
    });
  });

  it('shows how often a code was used, without a way to delete it', async () => {
    const api = fakeApi({
      getDiscount: () => Promise.resolve({ ...DISCOUNT, usedCount: 12 }),
    });
    renderAdmin(PAGE, api);
    expect(await screen.findByText('12 of 100 uses.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete discount' })).toBeNull();
  });

  it('is read-only for a role that may not change discounts', async () => {
    const permissions = ['store:read', 'discounts:read'] as const;
    const api = fakeApi({
      getMe: () => Promise.resolve(me({ stores: [storeOfMe({ permissions: [...permissions] })] })),
    });
    renderAdmin(PAGE, api);
    expect(await screen.findByText(/your role does not let you change it/)).toBeTruthy();
    expect(screen.getByLabelText('Discount code').closest('fieldset')).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.queryByRole('button', { name: 'Add products' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete discount' })).toBeNull();
  });
});
