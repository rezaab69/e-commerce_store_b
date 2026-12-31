// Adding a piece from where it is listed: the choice, what is sold out, the cart it goes into, and the
// link to its page that remains whenever that is what the shopper asks for.
import type { ShownCart } from '@sb/theme-sdk/client';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fetchMock, likeABrowser } from '../../test/browser.ts';
import { canChoose, QuickAdd, type QuickOption, type QuickVariant } from './quick-add.tsx';

/** Red in S and M; Blue in S, sold out in M. */
const VARIANTS: readonly QuickVariant[] = [
  { id: 'red-s', available: true, options: ['Red', 'S'] },
  { id: 'red-m', available: true, options: ['Red', 'M'] },
  { id: 'blue-s', available: true, options: ['Blue', 'S'] },
  { id: 'blue-m', available: false, options: ['Blue', 'M'] },
];
const OPTIONS: readonly QuickOption[] = [
  { name: 'Color', values: [{ value: 'Red' }, { value: 'Blue' }], choose: 'Please choose: Color' },
  { name: 'Size', values: [{ value: 'S' }, { value: 'M' }], choose: 'Please choose a size' },
];
const LABELS = {
  add: 'Add to bag',
  adding: 'Adding…',
  soldOut: 'Sold out',
  close: 'Close',
  details: 'View product',
  failed: 'That did not work.',
};

const show = (variants = VARIANTS, options = OPTIONS) =>
  render(
    <QuickAdd
      link={<a href="/products/dress">Quick add: Dress</a>}
      href="/products/dress"
      title="Dress"
      picture={<span>picture</span>}
      price={<span>$10</span>}
      options={options}
      variants={variants}
      labels={LABELS}
    />,
  );
const press = () => fireEvent.click(screen.getByRole('link', { name: 'Quick add: Dress' }));
const CART: ShownCart = {
  itemCount: 1,
  lines: [],
  subtotal: '$10.00',
  discount: null,
  discountCodes: [],
  automaticDiscounts: [],
  total: '$10.00',
  taxesIncluded: false,
  isPrepared: false,
  note: '',
  checkoutReady: true,
  announcement: '1 item',
  notices: [],
};
const answer = (message: string | null) => {
  fetchMock.mockImplementation(() => Promise.resolve(Response.json({ cart: CART, message })));
};
const sent = () =>
  fetchMock.mock.calls.flatMap(([, init]): unknown[] =>
    typeof init?.body === 'string' ? [JSON.parse(init.body)] : [],
  );

likeABrowser();

describe('canChoose', () => {
  it('knows what can be bought with what is picked', () => {
    expect(canChoose(VARIANTS, [null, null], 1, 'M')).toBe(true);
    expect(canChoose(VARIANTS, ['Blue', null], 1, 'M')).toBe(false);
    expect(canChoose(VARIANTS, ['Red', 'M'], 0, 'Blue')).toBe(false);
    expect(canChoose(VARIANTS, ['Red', 'M'], 0, 'Red')).toBe(true);
    expect(canChoose([], [null], 0, 'Red')).toBe(false);
  });
});

describe('the quick add of a piece', () => {
  it('asks for what is missing, then puts the choice into the cart and closes', async () => {
    answer(null);
    show();
    expect(screen.queryByRole('dialog')).toBeNull();
    press();
    const sheet = within(screen.getByRole('dialog', { name: 'Dress' }));
    expect(sheet.getByRole('link', { name: 'View product' }).getAttribute('href')).toBe(
      '/products/dress',
    );
    fireEvent.click(sheet.getByRole('button', { name: 'Add to bag' }));
    expect(sheet.getByRole('alert').textContent).toBe('Please choose: Color');
    fireEvent.click(sheet.getByRole('radio', { name: 'Red' }));
    expect(sheet.getByRole('alert').textContent).toBe('');
    fireEvent.click(sheet.getByRole('button', { name: 'Add to bag' }));
    expect(sheet.getByRole('alert').textContent).toBe('Please choose a size');
    expect(sent()).toEqual([]);
    fireEvent.click(sheet.getByRole('radio', { name: 'M' }));
    fireEvent.click(sheet.getByRole('button', { name: 'Add to bag' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent()).toEqual([expect.objectContaining({ variantId: 'red-m', quantity: 1 })]);
  });

  it('says what is sold out with the color picked, and does not add it', () => {
    show();
    press();
    fireEvent.click(screen.getByRole('radio', { name: 'Blue' }));
    fireEvent.click(screen.getByRole('radio', { name: 'M Sold out' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to bag' }));
    expect(screen.getByRole('alert').textContent).toBe('Sold out');
    expect(sent()).toEqual([]);
  });

  it('says what the store answered when it refused, and stays open', async () => {
    answer('Only one is left.');
    show();
    press();
    fireEvent.click(screen.getByRole('radio', { name: 'Red' }));
    fireEvent.click(screen.getByRole('radio', { name: 'S' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to bag' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('Only one is left.');
    });
    expect(screen.getByRole('dialog', { name: 'Dress' })).toBeDefined();
  });

  it('adds a piece without choices at once', async () => {
    answer(null);
    show([{ id: 'only', available: true, options: [] }], []);
    press();
    await waitFor(() => {
      expect(sent()).toEqual([expect.objectContaining({ variantId: 'only', quantity: 1 })]);
    });
    expect(screen.queryByRole('dialog', { name: 'Dress' })).toBeNull();
  });

  it('leaves a click for a new tab to the browser', () => {
    show();
    const opened = fireEvent.click(screen.getByRole('link', { name: 'Quick add: Dress' }), {
      ctrlKey: true,
    });
    expect(opened).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
