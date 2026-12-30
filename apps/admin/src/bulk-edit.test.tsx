// Changing many products at once, and the saved views of lists (P8.7.5).
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, OTHER_PRODUCT, problem, PRODUCT } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { SavedView } from './api.ts';

const LIST = `/stores/${IDS.store}/products`;
const TABLE = `${LIST}/table?ids=${encodeURIComponent(JSON.stringify([PRODUCT.id, OTHER_PRODUCT.id]))}`;

const DRAFTS: SavedView = {
  id: 'view_01h455vb4pex5vsknk084sn02q',
  list: 'products',
  name: 'Drafts',
  query: { status: 'draft' },
  deletable: true,
  createdAt: '2026-12-20T09:30:00.000Z',
};

describe('the table of products (P8.7.5)', () => {
  const products = {
    getProduct: ({ params }: { readonly params: { readonly productId: string } }) =>
      Promise.resolve(params.productId === PRODUCT.id ? PRODUCT : OTHER_PRODUCT),
  };

  it('saves the products that changed, and keeps what was refused', async () => {
    const api = fakeApi({
      ...products,
      updateProduct: ({ params, body }) =>
        params.productId === PRODUCT.id
          ? Promise.resolve({ ...PRODUCT, title: body.title ?? PRODUCT.title, version: 5 })
          : Promise.reject(problem(409, { code: 'conflict' })),
    });
    const { user } = renderAdmin(TABLE, api);
    const title = await screen.findByRole('textbox', { name: `Title, ${PRODUCT.title}` });
    await user.clear(title);
    await user.type(title, 'New lamp');
    const sku = screen.getByRole('textbox', { name: `SKU, ${OTHER_PRODUCT.title}` });
    await user.clear(sku);
    await user.type(sku, 'SHADE-2');
    await user.click(screen.getByRole('button', { name: 'Save 2 products' }));

    expect(await screen.findByText('1 product was not saved')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Not saved.');
    expect(api.updateProduct).toHaveBeenCalledWith({
      params: { storeId: IDS.store, productId: PRODUCT.id },
      body: { title: 'New lamp' },
      expectedVersion: PRODUCT.version,
    });
    expect(api.updateProduct).toHaveBeenCalledWith({
      params: { storeId: IDS.store, productId: OTHER_PRODUCT.id },
      body: { variants: [{ id: IDS.otherVariant, sku: 'SHADE-2' }] },
      expectedVersion: OTHER_PRODUCT.version,
    });
    expect(screen.getByRole('button', { name: 'Save 1 product' })).toBeTruthy();
    expect(sku).toHaveProperty('value', 'SHADE-2');
  });

  it('sends nothing while a cell cannot be read', async () => {
    const api = fakeApi({ ...products, updateProduct: () => Promise.resolve(PRODUCT) });
    const { user } = renderAdmin(TABLE, api);
    const price = await screen.findByRole('textbox', { name: `Price, ${PRODUCT.title}` });
    await user.clear(price);
    await user.click(screen.getByRole('button', { name: 'Save 1 product' }));

    expect(await screen.findByText('Enter an amount.')).toBeTruthy();
    expect(price.getAttribute('aria-invalid')).toBe('true');
    expect(api.updateProduct).not.toHaveBeenCalled();
  });
});

describe('the same change to many products (P8.7.5)', () => {
  it('asks for a job over what the list finds', async () => {
    const api = fakeApi({
      createBulkJob: () => new Promise(() => undefined),
    });
    const { user } = renderAdmin(`${LIST}?status=draft`, api);
    await user.click(await screen.findByRole('button', { name: 'Change all' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change products' });
    await user.click(within(dialog).getByRole('button', { name: 'Change products' }));
    expect(await within(dialog).findByText('Choose something to change.')).toBeTruthy();

    await user.click(within(dialog).getByRole('combobox', { name: 'Price' }));
    await user.click(await screen.findByRole('option', { name: 'Lower by a percentage' }));
    await user.type(await within(dialog).findByLabelText('Percentage'), '15');
    await user.click(within(dialog).getByRole('combobox', { name: 'Compare-at price' }));
    await user.click(await screen.findByRole('option', { name: 'The price before this change' }));
    await user.click(within(dialog).getByRole('button', { name: 'Change products' }));

    await waitFor(() => {
      expect(api.createBulkJob).toHaveBeenCalledWith({
        params: { storeId: IDS.store },
        idempotencyKey: expect.any(String) as unknown,
        body: {
          kind: 'product_edit',
          products: { filters: expect.objectContaining({ status: 'draft' }) as unknown },
          changes: {
            price: { kind: 'by_percentage', percentageBps: -1_500 },
            compareAtPrice: 'previous_price',
          },
        },
      });
    });
  });
});

describe('saved views (P8.7.5)', () => {
  it('open as the list’s address, and can be deleted', async () => {
    const api = fakeApi({
      listSavedViews: () => Promise.resolve({ data: [DRAFTS] }),
      deleteSavedView: () => Promise.resolve(undefined),
    });
    const { user, router } = renderAdmin(LIST, api);
    await user.click(await screen.findByRole('button', { name: 'Drafts' }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ status: 'draft' });
    });
    await user.click(screen.getByRole('button', { name: 'Manage views' }));
    await user.click(await screen.findByRole('button', { name: 'Delete the view Drafts' }));
    await waitFor(() => {
      expect(api.deleteSavedView).toHaveBeenCalledWith({
        params: { storeId: IDS.store, savedViewId: DRAFTS.id },
      });
    });
  });

  it('are saved under a name of their own', async () => {
    const api = fakeApi({
      listSavedViews: () => Promise.resolve({ data: [] }),
      createSavedView: ({ body }) =>
        body.name === 'Drafts'
          ? Promise.reject(problem(409, { code: 'conflict', meta: { reason: 'name_taken' } }))
          : Promise.resolve({ ...DRAFTS, name: body.name }),
    });
    const { user } = renderAdmin(`${LIST}?status=draft`, api);
    await user.click(await screen.findByRole('button', { name: 'Save this view' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save this view' });
    const name = within(dialog).getByLabelText('Name');
    await user.type(name, 'Drafts');
    await user.click(within(dialog).getByRole('button', { name: 'Save this view' }));
    expect(await within(dialog).findByText('This list has a view with this name.')).toBeTruthy();
    await user.type(name, ' of mine');
    await user.click(within(dialog).getByRole('button', { name: 'Save this view' }));

    expect(await screen.findByText('“Drafts of mine” was saved')).toBeTruthy();
    expect(api.createSavedView).toHaveBeenLastCalledWith({
      params: { storeId: IDS.store },
      body: { list: 'products', name: 'Drafts of mine', query: { status: 'draft' } },
    });
  });
});
