import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  CUSTOMER,
  CUSTOMER_ADDRESS,
  DRAFT_ORDER,
  fakeApi,
  IDS,
  me,
  ORDER,
  problem,
  PRODUCT,
  storeOfMe,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const DRAFTS = `/stores/${IDS.store}/orders/drafts`;
const PAGE = `${DRAFTS}/${DRAFT_ORDER.id}`;
const NO_PAGE = { nextCursor: null, hasMore: false };

const readOnly = () =>
  Promise.resolve(me({ stores: [storeOfMe({ permissions: ['store:read', 'orders:read'] })] }));

describe('Orders → Drafts (ORD-008, P6.7.3)', () => {
  it('lists drafts with whose they are, and finds them in the address', async () => {
    const { api, router, user } = renderAdmin(DRAFTS);
    const table = await screen.findByRole('table', { name: 'Drafts' });
    for (const text of ['#D7', 'Ada Byron', 'Open', '57.50 EUR']) {
      expect(within(table).getByText(text)).toBeTruthy();
    }
    await user.type(screen.getByLabelText('Search drafts'), 'ada');
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ q: 'ada' });
    });
    api.listDraftOrders.mockImplementation(() => Promise.resolve({ data: [], page: NO_PAGE }));
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Sent' }));
    expect(await screen.findByText('No drafts match')).toBeTruthy();
    expect(api.listDraftOrders.mock.lastCall?.[0].query).toMatchObject({
      q: 'ada',
      status: 'sent',
    });
  });

  it('is made of a product, an own item and a customer of the store', async () => {
    const api = fakeApi({
      getCustomer: () => Promise.resolve({ ...CUSTOMER, addresses: [CUSTOMER_ADDRESS] }),
      createDraftOrder: () => Promise.resolve(DRAFT_ORDER),
    });
    const { router, user } = renderAdmin(`${DRAFTS}/new`, api);
    await user.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Add at least one item.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add product' }));
    const products = await screen.findByRole('dialog', { name: 'Add product' });
    await user.click(await within(products).findByRole('radio', { name: /Brass desk lamp/ }));
    await user.click(within(products).getByRole('button', { name: 'Add product' }));
    expect(await screen.findByRole('button', { name: `Remove ${PRODUCT.title}` })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add your own item' }));
    await user.type(screen.getByLabelText('Item'), 'Engraving');
    const [ofProduct, ofOwn] = screen.getAllByLabelText('Price of one (EUR)');
    if (ofProduct === undefined || ofOwn === undefined) throw new Error('Two items have prices');

    await user.click(screen.getByRole('button', { name: 'Choose customer' }));
    const customers = await screen.findByRole('dialog', { name: 'Choose customer' });
    await user.click(await within(customers).findByRole('radio', { name: /Ada Byron/ }));
    await user.click(within(customers).getByRole('button', { name: 'Choose customer' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Email')).toHaveProperty('value', CUSTOMER.email);
    });
    expect(screen.getByText(/The order goes to this customer’s account/)).toBeTruthy();

    // An item of the merchant's own has no price in the catalog.
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Fill this in.')).toBeTruthy();
    expect(api.createDraftOrder).not.toHaveBeenCalled();
    await user.type(ofOwn, '12.50');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(PAGE);
    });
    expect(api.createDraftOrder.mock.lastCall?.[0].body).toMatchObject({
      customerId: CUSTOMER.id,
      email: CUSTOMER.email,
      lines: [
        { variantId: PRODUCT.variants[0]?.id, title: null, price: null, quantity: 1 },
        { variantId: null, title: 'Engraving', price: { amount: 1_250 }, quantity: 1 },
      ],
      shipping: null,
      shippingAddress: { city: CUSTOMER_ADDRESS.city, countryCode: CUSTOMER_ADDRESS.countryCode },
    });
  });

  it('asks which variants of a product with several', async () => {
    const [variant] = PRODUCT.variants;
    if (variant === undefined) throw new Error('The product has a variant');
    const api = fakeApi({
      getProduct: () =>
        Promise.resolve({
          ...PRODUCT,
          options: [{ name: 'Size', values: ['Small', 'Large'] }],
          variants: [
            { ...variant, title: 'Small', sku: 'S' },
            { ...variant, id: IDS.otherVariant, title: 'Large', sku: 'L' },
          ],
        } as typeof PRODUCT),
    });
    const { user } = renderAdmin(`${DRAFTS}/new`, api);
    await user.click(await screen.findByRole('button', { name: 'Add product' }));
    const products = await screen.findByRole('dialog', { name: 'Add product' });
    await user.click(await within(products).findByRole('radio', { name: /Brass desk lamp/ }));
    await user.click(within(products).getByRole('button', { name: 'Add product' }));
    const variants = await screen.findByRole('dialog', {
      name: 'Choose variants of Brass desk lamp',
    });
    await user.click(within(variants).getByRole('checkbox', { name: /Large/ }));
    await user.click(within(variants).getByRole('button', { name: 'Add 1 variant' }));
    expect(await screen.findByText('Large · L')).toBeTruthy();
    expect(screen.queryByText('Small · S')).toBeNull();
  });

  it('is sent with a message, once its changes are saved', async () => {
    const sent = {
      ...DRAFT_ORDER,
      status: 'sent' as const,
      sentAt: '2026-12-22T09:30:00.000Z',
      version: 4,
    };
    const api = fakeApi({
      replaceDraftOrder: () => Promise.resolve({ ...DRAFT_ORDER, note: 'Blue', version: 3 }),
      sendDraftOrder: () => Promise.resolve(sent),
    });
    const { user } = renderAdmin(PAGE, api);
    expect(await screen.findByRole('heading', { name: 'Draft #D7' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Total' }).textContent).toContain('57.50\u00a0EUR');
    await user.type(screen.getByLabelText('Note (optional)'), 'Blue');
    expect(screen.getByRole('button', { name: 'Send link' })).toHaveProperty('disabled', true);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Draft saved')).toBeTruthy();
    expect(api.replaceDraftOrder.mock.lastCall?.[0]).toMatchObject({
      expectedVersion: 2,
      body: { note: 'Blue', shipping: { name: 'Courier', price: { amount: 900 } } },
    });

    await user.click(screen.getByRole('button', { name: 'Send link' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send draft #D7' });
    await user.type(within(dialog).getByLabelText('Message (optional)'), 'As agreed');
    await user.click(within(dialog).getByRole('button', { name: 'Send link' }));
    expect(await screen.findByText(/^Sent on /)).toBeTruthy();
    expect(api.sendDraftOrder.mock.lastCall?.[0]).toMatchObject({
      body: { message: 'As agreed' },
      idempotencyKey: expect.any(String) as unknown,
    });
  });

  it('becomes an order of what is paid elsewhere, or says what is missing', async () => {
    const api = fakeApi({
      completeDraftOrder: () => Promise.reject(problem(422, { code: 'validation_error' })),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Make it an order' }));
    const dialog = await screen.findByRole('dialog', { name: 'Make draft #D7 an order?' });
    const confirm = within(dialog).getByRole('button', { name: 'Make it an order' });
    await user.click(confirm);
    expect(await within(dialog).findByText(/Something is missing/)).toBeTruthy();
    api.completeDraftOrder.mockImplementation(() =>
      Promise.resolve({
        ...DRAFT_ORDER,
        status: 'completed',
        order: { id: ORDER.id, name: ORDER.name },
        paymentUrl: null,
        version: 3,
      }),
    );
    await user.click(confirm);
    expect(await screen.findByText('This draft became order #1001.')).toBeTruthy();
    expect(api.completeDraftOrder.mock.lastCall?.[0].body).toEqual({
      paid: true,
      paymentName: 'Bank transfer',
    });
    for (const name of ['Send link', 'Delete', 'Save']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('is deleted after asking, unless it is being paid for', async () => {
    const api = fakeApi({
      deleteDraftOrder: () =>
        Promise.reject(problem(409, { code: 'conflict', meta: { reason: 'being_paid' } })),
    });
    const { router, user } = renderAdmin(PAGE, api);
    const remove = async () => {
      await user.click(await screen.findByRole('button', { name: 'Delete' }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Delete draft #D7?' });
      await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    };
    await remove();
    expect(await screen.findByText(/The customer is paying for it right now/)).toBeTruthy();
    api.deleteDraftOrder.mockImplementation(() => Promise.resolve(undefined));
    await remove();
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(DRAFTS);
    });
  });

  it('keeps what is on the screen when somebody else changed it, and puts refusals on fields', async () => {
    const api = fakeApi({
      replaceDraftOrder: () =>
        Promise.reject(problem(412, { current: { ...DRAFT_ORDER, version: 9 } })),
    });
    const { user } = renderAdmin(PAGE, api);
    const [quantity] = await screen.findAllByLabelText('Quantity');
    if (quantity === undefined) throw new Error('The draft has items');
    await user.clear(quantity);
    await user.type(quantity, '5');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Someone else changed this draft')).toBeTruthy();
    api.replaceDraftOrder.mockImplementation(() =>
      Promise.reject(
        problem(422, {
          code: 'validation_error',
          errors: [{ path: 'lines[0].variantId', code: 'unavailable', message: 'Not for sale.' }],
        }),
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('This is not for sale any more.')).toBeTruthy();
    expect(api.replaceDraftOrder.mock.lastCall?.[0].expectedVersion).toBe(9);
    expect(quantity).toHaveProperty('value', '5');
  });

  it('gives its link to copy, and can be read by a role that cannot change it', async () => {
    const { user } = renderAdmin(PAGE, fakeApi({ getMe: readOnly }));
    const written = vi.spyOn(navigator.clipboard, 'writeText');
    await user.click(await screen.findByRole('button', { name: 'Copy' }));
    expect(written).toHaveBeenCalledWith(DRAFT_ORDER.paymentUrl);
    for (const name of ['Send link', 'Delete', 'Save', 'Choose customer']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    const add = screen.getByRole('button', { name: 'Add product' });
    expect(add.closest('fieldset')).toHaveProperty('disabled', true);
  });
});
