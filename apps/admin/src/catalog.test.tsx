import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { Answer } from './api.ts';
import {
  AUTOMATED_COLLECTION,
  COLLECTION,
  fakeApi,
  IDS,
  OTHER_PRODUCT,
  PRODUCT,
  problem,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const STORE = `/stores/${IDS.store}`;
const PRODUCTS = `${STORE}/products`;

describe('Products → list (P2.6.1)', () => {
  it('lists products with their status and price, and keeps the filters in the address', async () => {
    const { api, user, router } = renderAdmin(PRODUCTS);

    const table = await screen.findByRole('table', { name: 'Products' });
    expect(within(table).getByRole('link', { name: 'Brass desk lamp' })).toBeTruthy();
    expect(await within(table).findByText('€49.00')).toBeTruthy();
    expect(within(table).getByText('Draft')).toBeTruthy();

    await user.type(screen.getByLabelText('Search products'), 'brass');
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ q: 'brass' });
    });
    expect(api.listProducts).toHaveBeenLastCalledWith(
      { params: { storeId: IDS.store }, query: expect.objectContaining({ q: 'brass' }) as unknown },
      expect.anything(),
    );
  });

  it('changes the status of the selected products, each with the version it read', async () => {
    const api = fakeApi({
      updateProduct: ({ params }) =>
        Promise.resolve({
          ...(params.productId === IDS.product ? PRODUCT : OTHER_PRODUCT),
          status: 'archived',
        }),
    });
    const { user } = renderAdmin(PRODUCTS, api);

    await user.click(await screen.findByRole('checkbox', { name: 'Select Brass desk lamp' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Linen shade' }));
    expect(screen.getByText('2 selected')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Archive' }));

    expect(await screen.findByText('2 products archived')).toBeTruthy();
    expect(api.updateProduct).toHaveBeenCalledWith({
      params: { storeId: IDS.store, productId: IDS.product },
      body: { status: 'archived' },
      expectedVersion: 4,
    });
    expect(api.updateProduct).toHaveBeenCalledWith({
      params: { storeId: IDS.store, productId: IDS.otherProduct },
      body: { status: 'archived' },
      expectedVersion: 2,
    });
  });

  it('shows the empty state of a store without products', async () => {
    const api = fakeApi({
      listProducts: () => Promise.resolve({ data: [], page: { nextCursor: null, hasMore: false } }),
    });
    renderAdmin(PRODUCTS, api);

    expect(await screen.findByText('Add your first product')).toBeTruthy();
  });
});

/** What the API answers to a product created from the editor's request. */
function created(
  body: NonNullable<Parameters<ReturnType<typeof fakeApi>['createProduct']>[0]>['body'],
) {
  const variants = (body.variants ?? []).map((variant, index) => ({
    ...PRODUCT.variants[0]!,
    id: `var_01h455vb4pex5vsknk084sn${String(index + 4)}q`,
    title: (variant.optionValues ?? []).join(' / '),
    optionValues: [...(variant.optionValues ?? [])],
    position: index + 1,
    sku: variant.sku ?? null,
    price: { amount: variant.price?.amount ?? 0 },
  }));
  return {
    ...PRODUCT,
    id: IDS.otherProduct,
    title: body.title,
    status: body.status ?? 'draft',
    options: (body.options ?? []).map((option, index) => ({
      name: option.name,
      position: index + 1,
      values: [...option.values],
    })),
    variants,
    media: [],
    version: 1,
  } satisfies Answer<'getProduct'>;
}

describe('Products → editor (P2.6.2)', () => {
  it('creates a product with options, a price and a quantity for every variant', async () => {
    const api = fakeApi({
      createProduct: ({ body }) => Promise.resolve(created(body)),
      adjustInventory: () => Promise.resolve({ levels: [] }),
    });
    const { user, router } = renderAdmin(`${PRODUCTS}/new`, api);

    await user.type(await screen.findByLabelText('Title'), 'Paper lantern');
    await user.click(screen.getByRole('button', { name: 'Add options such as size or color' }));
    await user.type(screen.getByLabelText('Option 1 name'), 'Size');
    await user.type(screen.getByLabelText('Option 1 values'), 'S, M');
    await user.click(screen.getByRole('button', { name: 'Add another option' }));
    await user.type(screen.getByLabelText('Option 2 name'), 'Color');
    await user.type(screen.getByLabelText('Option 2 values'), 'Red, Blue');
    expect(await screen.findByRole('heading', { name: '4 variants' })).toBeTruthy();

    await user.type(screen.getByLabelText('Price for every variant'), '12.50');
    await user.click(screen.getAllByRole('button', { name: 'Apply' })[0]!);
    await user.type(screen.getByLabelText('Quantity for every variant'), '3');
    await user.click(screen.getAllByRole('button', { name: 'Apply' })[1]!);
    expect(screen.getByLabelText<HTMLInputElement>('Price of M / Blue').value).toBe('12.50');
    await user.click(screen.getByRole('button', { name: 'Create product' }));

    expect(await screen.findByText('Product created')).toBeTruthy();
    const [request] = api.createProduct.mock.calls[0]!;
    expect(request.body).toMatchObject({
      title: 'Paper lantern',
      status: 'draft',
      options: [
        { name: 'Size', values: ['S', 'M'] },
        { name: 'Color', values: ['Red', 'Blue'] },
      ],
    });
    expect(request.body.variants?.map(({ optionValues, price }) => [optionValues, price])).toEqual([
      [['S', 'Red'], { amount: 1250 }],
      [['S', 'Blue'], { amount: 1250 }],
      [['M', 'Red'], { amount: 1250 }],
      [['M', 'Blue'], { amount: 1250 }],
    ]);
    const [adjustment] = api.adjustInventory.mock.calls[0]!;
    expect(adjustment.body.reason).toBe('received');
    expect(
      adjustment.body.changes.map((change) => ('onHand' in change ? change.onHand : null)),
    ).toEqual([3, 3, 3, 3]);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`${PRODUCTS}/${IDS.otherProduct}`);
    });
  });

  it('checks the title and the prices before saving', async () => {
    const { api, user } = renderAdmin(`${PRODUCTS}/new`);

    await user.type(await screen.findByLabelText(/^Price/), '1,2,3');
    await user.click(screen.getByRole('button', { name: 'Create product' }));

    expect(await screen.findByText('Give the product a title.')).toBeTruthy();
    expect(screen.getByText('Enter an amount, such as 19.99.')).toBeTruthy();
    expect(api.createProduct).not.toHaveBeenCalled();
  });

  it('saves a change with the version it read, and puts the API’s issues on their fields', async () => {
    const api = fakeApi({
      updateProduct: () =>
        Promise.reject(
          problem(409, {
            errors: [{ path: 'handle', code: 'taken', message: 'Taken.' }],
          }),
        ),
    });
    const { user } = renderAdmin(`${PRODUCTS}/${IDS.product}`, api);

    const title = await screen.findByLabelText<HTMLInputElement>('Title');
    expect(title.value).toBe('Brass desk lamp');
    expect(screen.getByLabelText<HTMLInputElement>('Quantity on hand').value).toBe('8');
    await user.type(screen.getByLabelText('URL handle'), '-2');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText('Another product has this handle. Choose another.'),
    ).toBeTruthy();
    expect(api.updateProduct).toHaveBeenCalledWith({
      params: { storeId: IDS.store, productId: IDS.product },
      body: expect.objectContaining({ handle: 'brass-desk-lamp-2' }) as unknown,
      expectedVersion: 4,
    });
  });

  it('shows someone else’s change, and saves over it on request', async () => {
    let calls = 0;
    const api = fakeApi({
      updateProduct: () => {
        calls += 1;
        return calls === 1
          ? Promise.reject(
              problem(412, { current: { ...PRODUCT, title: 'Brass lamp', version: 5 } }),
            )
          : Promise.resolve({ ...PRODUCT, title: 'Brass desk lamp II', version: 6 });
      },
    });
    const { user } = renderAdmin(`${PRODUCTS}/${IDS.product}`, api);

    await user.type(await screen.findByLabelText('Title'), ' II');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Someone else changed this product')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save mine over it' }));

    expect(await screen.findByText('Product saved')).toBeTruthy();
    expect(api.updateProduct).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedVersion: 5 }),
    );
  });

  it('reorders and removes images', async () => {
    const api = fakeApi({
      getProduct: () =>
        Promise.resolve({
          ...PRODUCT,
          media: [...PRODUCT.media, { ...PRODUCT.media[0]!, id: IDS.otherMedia, position: 2 }],
        }),
      updateProduct: () => Promise.resolve({ ...PRODUCT, version: 5 }),
    });
    const { user } = renderAdmin(`${PRODUCTS}/${IDS.product}`, api);

    await user.click(await screen.findByRole('button', { name: 'Move Image 2 earlier' }));
    await user.click(screen.getByRole('button', { name: 'Remove Image 2' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(api.updateProduct).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({ media: [IDS.otherMedia] }) as unknown,
        }),
      );
    });
  });
});

describe('Collections (P2.6.3)', () => {
  it('lists collections with their type and visibility', async () => {
    renderAdmin(`${STORE}/collections`);

    const table = await screen.findByRole('table', { name: 'Collections' });
    expect(within(table).getByRole('link', { name: 'Desk lamps' })).toBeTruthy();
    expect(within(table).getByText('Automated')).toBeTruthy();
  });

  it('counts the products an automated collection’s rules match while they are written', async () => {
    const api = fakeApi({
      previewCollectionRules: () => Promise.resolve({ count: 3 }),
      createCollection: ({ body }) =>
        Promise.resolve({ ...AUTOMATED_COLLECTION, title: body.title, version: 1 }),
    });
    const { user } = renderAdmin(`${STORE}/collections/new`, api);

    await user.type(await screen.findByLabelText('Title'), 'Brass');
    await user.click(screen.getByRole('combobox', { name: 'Type' }));
    await user.click(await screen.findByRole('option', { name: 'Automated' }));
    expect(screen.getByText('Complete the rules to see how many products match.')).toBeTruthy();
    await user.type(screen.getByLabelText('Rule 1 value'), 'brass');

    expect(await screen.findByText('3 products match now')).toBeTruthy();
    expect(api.previewCollectionRules).toHaveBeenLastCalledWith(
      {
        params: { storeId: IDS.store },
        query: {
          rules: JSON.stringify([{ field: 'tag', relation: 'equals', value: 'brass' }]),
          rulesMatch: 'all',
        },
      },
      expect.anything(),
    );
    await user.click(screen.getByRole('button', { name: 'Create collection' }));
    expect(await screen.findByText('Collection created')).toBeTruthy();
    expect(api.createCollection).toHaveBeenCalledWith({
      params: { storeId: IDS.store },
      body: expect.objectContaining({
        kind: 'automated',
        rules: [{ field: 'tag', relation: 'equals', value: 'brass' }],
      }) as unknown,
    });
  });

  it('adds products to a manual collection, orders them and saves the order', async () => {
    const api = fakeApi({
      setCollectionProducts: () => Promise.resolve({ ...COLLECTION, productsCount: 2, version: 4 }),
    });
    const { user } = renderAdmin(`${STORE}/collections/${IDS.collection}`, api);

    await user.click(await screen.findByRole('button', { name: 'Add products' }));
    const picker = await screen.findByRole('dialog', { name: 'Add products' });
    expect(
      within(picker).getByRole<HTMLInputElement>('checkbox', { name: /Brass desk lamp/ }).disabled,
    ).toBe(true);
    await user.click(within(picker).getByRole('checkbox', { name: /Linen shade/ }));
    await user.click(within(picker).getByRole('button', { name: 'Add 1 product' }));
    await user.click(screen.getByRole('button', { name: 'Move Linen shade earlier' }));
    await user.click(screen.getByRole('button', { name: 'Save products' }));

    expect(await screen.findByText('Products saved')).toBeTruthy();
    expect(api.setCollectionProducts).toHaveBeenCalledWith({
      params: { storeId: IDS.store, collectionId: IDS.collection },
      body: { productIds: [IDS.otherProduct, IDS.product] },
      expectedVersion: 3,
    });
  });
});
