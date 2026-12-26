import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  CARE_FIELD,
  fakeApi,
  IDS,
  me,
  problem,
  PRODUCT,
  REVIEW,
  storeOfMe,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const STORE = `/stores/${IDS.store}`;

const field = (
  key: string,
  type: typeof CARE_FIELD.type,
  changes: Partial<typeof CARE_FIELD> = {},
) => ({ ...CARE_FIELD, id: `mfd_${key}`, key, type, name: key, description: '', ...changes });

describe('Settings → Custom data (CAT-010, P6.8.1)', () => {
  it('lists the fields of each kind of record, and adds one', async () => {
    const api = fakeApi({
      createMetafieldDefinition: () =>
        Promise.reject(
          problem(409, {
            code: 'conflict',
            errors: [{ path: 'key', code: 'taken', message: 'Taken.' }],
          }),
        ),
    });
    const { user } = renderAdmin(`${STORE}/settings/custom-data`, api);
    const products = await screen.findByRole('region', { name: 'Products' });
    expect(within(products).getByText('Care')).toBeTruthy();
    expect(within(products).getByText('Shown to shoppers')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add field: Orders' }));
    const orders = await screen.findByRole('dialog', { name: 'Add field: Orders' });
    // What is known of an order is for staff alone.
    expect(within(orders).queryByLabelText('Show to shoppers')).toBeNull();
    await user.click(within(orders).getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Add field: Products' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add field: Products' });
    const save = within(dialog).getByRole('button', { name: 'Save' });
    await user.type(within(dialog).getByLabelText('Key'), 'Wood type');
    await user.click(save);
    expect(await within(dialog).findByText('Fill this in.')).toBeTruthy();
    expect(within(dialog).getByText(/^Begin with a letter/)).toBeTruthy();
    await user.clear(within(dialog).getByLabelText('Key'));
    await user.type(within(dialog).getByLabelText('Key'), 'wood');
    await user.type(within(dialog).getByLabelText('Name'), 'Wood');
    await user.type(within(dialog).getByLabelText('Choices'), 'Oak{enter}{enter} Pine ');
    await user.click(within(dialog).getByLabelText('Show to shoppers'));
    await user.click(save);
    expect(await within(dialog).findByText('Another field has this key.')).toBeTruthy();
    expect(api.createMetafieldDefinition.mock.lastCall?.[0].body).toEqual({
      ownerType: 'product',
      key: 'wood',
      type: 'text',
      name: 'Wood',
      description: '',
      rules: { min: null, max: null, choices: ['Oak', 'Pine'] },
      isVisible: true,
    });
    api.createMetafieldDefinition.mockImplementation(() => Promise.resolve(field('wood', 'text')));
    await user.click(save);
    await waitFor(() => {
      expect(api.listMetafieldDefinitions).toHaveBeenCalledTimes(2);
    });
  });

  it('changes and deletes a field', async () => {
    const api = fakeApi({
      updateMetafieldDefinition: () => Promise.resolve(CARE_FIELD),
      deleteMetafieldDefinition: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin(`${STORE}/settings/custom-data`, api);
    await user.click(await screen.findByRole('button', { name: 'Edit Care' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Care' });
    expect(within(dialog).queryByLabelText('Key')).toBeNull();
    await user.type(within(dialog).getByLabelText('Most characters'), '80');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(api.updateMetafieldDefinition.mock.lastCall?.[0]).toMatchObject({
        body: { rules: { min: null, max: 80, choices: [] } },
        expectedVersion: 3,
      });
    });
    await user.click(await screen.findByRole('button', { name: 'Delete Care' }));
    const asked = await screen.findByRole('alertdialog', { name: 'Delete the field Care?' });
    await user.click(within(asked).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Field deleted')).toBeTruthy();
  });
});

describe('custom data on the page of a product', () => {
  const FIELDS = [
    { definition: CARE_FIELD, value: 'Dust it' },
    { definition: field('watts', 'number'), value: null },
    { definition: field('gift', 'boolean'), value: null },
    { definition: field('story', 'multiline_text'), value: null },
    { definition: field('made', 'date'), value: null },
    { definition: field('shade', 'color'), value: null },
    { definition: field('guide', 'url'), value: null },
    { definition: field('label', 'image'), value: null },
  ];

  it('is saved apart from the product, only what changed', async () => {
    const api = fakeApi({
      getProductMetafields: () => Promise.resolve({ data: FIELDS }),
      updateProductMetafields: () =>
        Promise.reject(
          problem(422, {
            code: 'validation_error',
            errors: [{ path: 'values.shade', code: 'invalid_format', message: 'No.' }],
          }),
        ),
    });
    const { user } = renderAdmin(`${STORE}/products/${PRODUCT.id}`, api);
    const card = await screen.findByRole('region', { name: 'Custom data' });
    const save = within(card).getByRole('button', { name: 'Save custom data' });
    expect(save).toHaveProperty('disabled', true);
    expect(within(card).getByRole('button', { name: 'Choose image' })).toBeTruthy();
    await user.type(within(card).getByLabelText('watts'), 'nine');
    await user.click(save);
    expect(await within(card).findByText('Enter a number.')).toBeTruthy();
    expect(api.updateProductMetafields).not.toHaveBeenCalled();

    await user.clear(within(card).getByLabelText('watts'));
    await user.type(within(card).getByLabelText('watts'), '2.5');
    await user.type(within(card).getByLabelText('shade'), 'red');
    await user.click(within(card).getByLabelText('gift'));
    await user.click(await screen.findByRole('option', { name: 'Yes' }));
    await user.click(save);
    expect(await within(card).findByText('Check the format of this value.')).toBeTruthy();
    expect(api.updateProductMetafields.mock.lastCall?.[0].body).toEqual({
      values: { watts: 2.5, gift: true, shade: 'red' },
    });
    api.updateProductMetafields.mockImplementation(() => Promise.resolve({ data: FIELDS }));
    await user.click(save);
    expect(await screen.findByText('Custom data saved')).toBeTruthy();
    expect(api.updateProduct).not.toHaveBeenCalled();
  });

  it('is there for each variant once the store has a field for them', async () => {
    const ofVariant = field('origin', 'text', { ownerType: 'variant', name: 'Origin' });
    const api = fakeApi({
      listMetafieldDefinitions: () => Promise.resolve({ data: [ofVariant] }),
      getProductMetafields: () => Promise.resolve({ data: [] }),
      getVariantMetafields: () =>
        Promise.resolve({ data: [{ definition: ofVariant, value: 'Oslo' }] }),
    });
    renderAdmin(`${STORE}/products/${PRODUCT.id}`, api);
    const card = await screen.findByRole('region', { name: 'Custom data of the variant' });
    expect(within(card).getByLabelText('Origin')).toHaveProperty('value', 'Oslo');
    expect(screen.queryByRole('region', { name: 'Custom data' })).toBeNull();
  });
});

describe('a product that publishes itself (CAT-012, P6.8.4)', () => {
  it('is scheduled in the store’s time, while it is a draft', async () => {
    const draft = { ...PRODUCT, status: 'draft' as const, publishedAt: null };
    const api = fakeApi({
      getProduct: () => Promise.resolve(draft),
      updateProduct: () => Promise.resolve({ ...draft, version: 5 }),
    });
    const { user } = renderAdmin(`${STORE}/products/${PRODUCT.id}`, api);
    const publishOn = await screen.findByLabelText('Publish on');
    await user.type(publishOn, '2027-01-05T09:00');
    await user.type(screen.getByLabelText('Tell me when it falls to'), '3');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(api.updateProduct.mock.lastCall?.[0].body).toMatchObject({
        // Berlin is an hour ahead in winter.
        publishAt: '2027-01-05T08:00:00.000Z',
        variants: [{ lowStockThreshold: 3 }],
      });
    });
  });
});

describe('Products → Reviews (CAT-011, P6.8.2)', () => {
  it('shows what waits and why, publishes it, and finds others', async () => {
    const api = fakeApi({
      moderateReview: () => Promise.resolve({ ...REVIEW, status: 'published' as const }),
      deleteReview: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin(`${STORE}/reviews`, api);
    const card = await screen.findByRole('listitem', { name: 'Bright' });
    expect(within(card).getByRole('img', { name: '4 stars' })).toBeTruthy();
    expect(within(card).getByText('Contains a link')).toBeTruthy();
    // The shopper's words are words: an address in them is no link.
    expect(
      within(card)
        .getAllByRole('link')
        .map(({ textContent }) => textContent),
    ).toEqual(['Brass desk lamp', '#1001']);
    await user.click(within(card).getByRole('button', { name: 'Publish: Bright' }));
    expect(await screen.findByText('The review is in the store')).toBeTruthy();
    await user.click(within(card).getByRole('button', { name: 'Delete: Bright' }));
    const asked = await screen.findByRole('alertdialog', { name: 'Delete this review?' });
    await user.click(within(asked).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(api.deleteReview).toHaveBeenCalledWith({
        params: { storeId: IDS.store, reviewId: REVIEW.id },
      });
    });
    await user.click(screen.getByLabelText('Rating'));
    await user.click(await screen.findByRole('option', { name: '1 star' }));
    await waitFor(() => {
      expect(api.listReviews.mock.lastCall?.[0].query).toMatchObject({ rating: 1 });
    });
  });

  it('can be read by a role that cannot decide', async () => {
    const permissions = ['store:read', 'products:read'] as const;
    const getMe = () =>
      Promise.resolve(me({ stores: [storeOfMe({ permissions: [...permissions] })] }));
    renderAdmin(`${STORE}/reviews`, fakeApi({ getMe }));
    expect(await screen.findByRole('listitem', { name: 'Bright' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Publish: Bright' })).toBeNull();
  });

  it('has settings for asking and for what waits', async () => {
    const saved = {
      requestEmails: true,
      requestAfterDays: 7,
      moderation: 'all' as const,
      version: 2,
    };
    const api = fakeApi({ updateReviewSettings: () => Promise.resolve(saved) });
    const { user } = renderAdmin(`${STORE}/settings/reviews`, api);
    await user.click(await screen.findByLabelText('Ask shoppers for a review by email'));
    const days = screen.getByLabelText('Days to wait');
    await user.clear(days);
    await user.type(days, '7');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(api.updateReviewSettings.mock.lastCall?.[0]).toMatchObject({
        body: { requestEmails: true, requestAfterDays: 7, moderation: 'all' },
        expectedVersion: 1,
      });
    });
  });
});
