// The cart in the browser (P4.2.4): the count in the header, the drawer the header's link opens,
// and the contents with every state: loading, unavailable, empty, lines that cannot be bought,
// notices and refusals. Names are checked as assistive technology reads them.
import { resetPageCart, type ShownCart, type ShownCartLine } from '@sb/theme-sdk/client';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CartContents, CartCount, CartDrawer, type CartLabels } from './cart.tsx';

const LABELS: CartLabels = {
  title: 'Your cart',
  loading: 'Loading your cart…',
  empty: 'Your cart is empty.',
  unavailable: 'Your cart is unavailable for a moment.',
  failed: 'Your cart could not be changed.',
  retry: 'Try again',
  changes: 'What changed in your cart',
  dismiss: 'Dismiss these changes',
  quantity: 'Quantity',
  decrease: 'Decrease quantity',
  increase: 'Increase quantity',
  remove: 'Remove',
  unitPrice: 'Price',
  formerPrice: 'Regular price',
  subtotal: 'Subtotal',
  discount: 'Discount',
  total: 'Total',
  later: 'Shipping and taxes are worked out at checkout.',
  laterWithTax: 'Taxes are included. Shipping is worked out at checkout.',
  note: 'Note for the store',
  discountCode: 'Discount code',
  applyCode: 'Apply',
};

function line(id: string, changes: Partial<ShownCartLine> = {}): ShownCartLine {
  return {
    id,
    title: 'Paper lantern',
    variant: null,
    href: '/products/paper-lantern',
    image: null,
    properties: [],
    quantity: 2,
    maxQuantity: 3,
    unitPrice: '$24.00',
    compareAtPrice: null,
    total: '$48.00',
    problem: null,
    ...changes,
  };
}

function cartOf(lines: ShownCartLine[], changes: Partial<ShownCart> = {}): ShownCart {
  const itemCount = lines.reduce((sum, { quantity }) => sum + quantity, 0);
  return {
    lines,
    itemCount,
    subtotal: '$50.00',
    discount: null,
    discountCodes: [],
    automaticDiscounts: [],
    total: '$48.00',
    taxesIncluded: false,
    isPrepared: false,
    note: '',
    checkoutReady: true,
    announcement: `${String(itemCount)} items`,
    notices: [],
    ...changes,
  };
}

const fetchMock = vi.fn<typeof fetch>();
const answers = (cart: ShownCart | null, message: string | null = null) => {
  fetchMock.mockImplementation(() => Promise.resolve(Response.json({ cart, message })));
};
const bodies = () =>
  fetchMock.mock.calls.flatMap(([, init]): unknown[] =>
    typeof init?.body === 'string' ? [JSON.parse(init.body)] : [],
  );
/** Lets the requests under way be answered. */
const answered = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

beforeEach(() => {
  resetPageCart();
  window.sessionStorage.clear();
  document.documentElement.lang = 'en';
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const contents = (showNote = false, showDiscountCode = false) => (
  <CartContents
    labels={LABELS}
    showNote={showNote}
    showDiscountCode={showDiscountCode}
    emptyAction={<a href="/collections">Continue shopping</a>}
    checkout={<a href="/checkout">Check out</a>}
    footer={<a href="/cart">View cart</a>}
  />
);

describe('the cart’s contents', () => {
  it('lead to the checkout while everything in the cart can be bought', async () => {
    for (const checkoutReady of [true, false]) {
      resetPageCart();
      answers(cartOf([line('a')], { checkoutReady }));
      const { unmount } = render(contents());
      await answered();
      expect(screen.queryByRole('link', { name: 'Check out' }) !== null).toBe(checkoutReady);
      unmount();
    }
  });

  it('load, then show each line, its price and the totals', async () => {
    answers(
      cartOf(
        [
          line('a', {
            variant: 'Large / Red',
            compareAtPrice: '$30.00',
            properties: [{ name: 'Engraving', value: 'Ada' }],
            image: { url: 'https://img.example/l.webp', alt: 'x', width: 128, height: 128 },
          }),
          line('b', { title: 'Oak lamp', href: null, problem: 'Sold out.', quantity: 1 }),
        ],
        { discount: '$2.00' },
      ),
    );
    render(contents());
    expect(screen.getByText('Loading your cart…')).toBeTruthy();
    await answered();

    const [first, second] = screen
      .getAllByRole('listitem')
      .filter((item) => item.matches('.cart-line'));
    if (first === undefined || second === undefined) throw new Error('Two lines are shown');
    expect(within(first).getByRole('link', { name: 'Paper lantern' })).toBeTruthy();
    for (const text of ['Large / Red', 'Engraving: Ada', '$24.00', '$30.00', '$48.00']) {
      expect(within(first).getByText(text)).toBeTruthy();
    }
    expect(within(second).queryByRole('link')).toBeNull();
    expect(within(second).getByText('Sold out.')).toBeTruthy();
    expect(screen.getByText('Subtotal')).toBeTruthy();
    expect(screen.getByText('$2.00')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('3 items');
    expect(screen.getByRole('link', { name: 'View cart' })).toBeTruthy();
    expect(screen.queryByLabelText('Note for the store')).toBeNull();
  });

  it.each([
    [false, LABELS.later],
    [true, LABELS.laterWithTax],
  ])(
    'tell what checkout still adds; prices with tax: %s (TAX-001)',
    async (taxesIncluded, text) => {
      answers(cartOf([line('a')], { taxesIncluded }));
      render(contents());
      await answered();
      expect(screen.getByText(text)).toBeTruthy();
    },
  );

  it('offer no change of what the store put together (ORD-008)', async () => {
    answers(cartOf([line('a')], { isPrepared: true }));
    render(contents());
    await answered();
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(screen.queryByLabelText(LABELS.discountCode)).toBeNull();
    expect(screen.getByText('Total')).toBeTruthy();
  });

  it('say that the cart is empty, with a way on', async () => {
    answers(cartOf([]));
    render(contents());
    await answered();
    expect(screen.getByText('Your cart is empty.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Continue shopping' })).toBeTruthy();
    expect(screen.queryByText('Total')).toBeNull();
  });

  it('say that the cart is unavailable, and try again', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    render(contents());
    await answered();
    expect(screen.getByRole('alert').textContent).toBe('Your cart is unavailable for a moment.');

    answers(cartOf([line('a')]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await answered();
    expect(screen.getByText('Paper lantern')).toBeTruthy();
  });

  it('change a quantity with the buttons, up to what is left', async () => {
    answers(cartOf([line('a')]));
    render(contents());
    await answered();
    const increase = screen.getByRole('button', { name: 'Increase quantity Paper lantern' });
    answers(cartOf([line('a', { quantity: 3, total: '$72.00' })], { total: '$72.00' }));
    fireEvent.click(increase);
    // At once, before the store has answered.
    expect(screen.getByRole('spinbutton', { name: 'Quantity Paper lantern' })).toHaveProperty(
      'value',
      '3',
    );
    expect(increase).toHaveProperty('disabled', true);
    await answered();
    expect(screen.getAllByText('$72.00')).toHaveLength(2);
    expect(bodies()).toEqual([{ lineId: 'a', quantity: 3 }]);
  });

  it('change a typed quantity once the field is left or Enter pressed, and no other', async () => {
    answers(cartOf([line('a')]));
    render(contents());
    await answered();
    const field = screen.getByRole('spinbutton');
    fireEvent.change(field, { target: { value: '1' } });
    expect(bodies()).toEqual([]);
    fireEvent.change(field, { target: { value: '12' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await answered();
    for (const nothing of ['', '0', '-3', '2']) {
      fireEvent.change(field, { target: { value: nothing } });
      fireEvent.blur(field);
    }
    await answered();
    expect(bodies()).toEqual([{ lineId: 'a', quantity: 12 }]);
    expect(field).toHaveProperty('value', '2');
  });

  it('remove a line, keep focus in the cart, and say why a change was refused', async () => {
    answers(cartOf([line('a'), line('b', { title: 'Oak lamp' })]));
    const { container } = render(contents());
    await answered();
    answers(cartOf([line('a')]), 'This cart is being paid for.');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Oak lamp' }));
    expect(screen.queryByText('Oak lamp')).toBeNull();
    expect(document.activeElement).toBe(container.querySelector('.cart'));
    await answered();
    expect(screen.getByRole('alert').textContent).toBe('This cart is being paid for.');

    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    fireEvent.click(screen.getByRole('button', { name: 'Decrease quantity Paper lantern' }));
    await answered();
    expect(screen.getByRole('alert').textContent).toBe('Your cart could not be changed.');
  });

  it('tell what changed until it is dismissed', async () => {
    answers(cartOf([line('a')], { notices: [{ lineId: 'a', text: 'The price changed.' }] }));
    render(contents());
    await answered();
    const notices = screen.getByRole('group', { name: 'What changed in your cart' });
    expect(within(notices).getByText('The price changed.')).toBeTruthy();
    fireEvent.click(within(notices).getByRole('button', { name: 'Dismiss these changes' }));
    expect(screen.queryByText('The price changed.')).toBeNull();
  });

  it('save the shopper’s note when the field is left', async () => {
    answers(cartOf([line('a')], { note: 'Ring twice' }));
    render(contents(true));
    await answered();
    const note = screen.getByLabelText('Note for the store');
    expect(note).toHaveProperty('value', 'Ring twice');
    fireEvent.blur(note);
    fireEvent.change(note, { target: { value: 'Ring once' } });
    fireEvent.blur(note);
    await answered();
    expect(bodies()).toEqual([{ note: 'Ring once' }]);
  });
});

describe('automatic discounts (DSC-003)', () => {
  it('say what they do, and are not the shopper’s to take away', async () => {
    const automaticDiscounts = [{ title: 'Summer sale', effect: '$2.00 off' }];
    answers(cartOf([line('a')], { discount: '$2.00', automaticDiscounts }));
    render(contents());
    const item = (await screen.findByText('Summer sale')).closest('li');
    expect(item?.textContent).toContain('$2.00 off');
    expect(item?.querySelector('button')).toBeNull();
  });
});

describe('a discount code', () => {
  const code = { code: 'TEN', title: 'Summer', effect: '$4.80 off', problem: null };

  it('is entered on the page, and says beside the field why it was refused', async () => {
    answers(cartOf([line('a')]));
    render(contents(false, true));
    await answered();
    const field = screen.getByLabelText('Discount code');
    const apply = screen.getByRole('button', { name: 'Apply' });
    fireEvent.click(apply);
    expect(bodies()).toEqual([]);

    answers(cartOf([line('a')]), 'This code has expired.');
    fireEvent.change(field, { target: { value: ' ten ' } });
    fireEvent.click(apply);
    await answered();
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
      'This code has expired.',
    ]);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field).toHaveProperty('value', ' ten ');
    fireEvent.change(field, { target: { value: 'ten' } });
    expect(screen.queryByRole('alert')).toBeNull();

    answers(cartOf([line('a')], { discount: '$4.80', discountCodes: [code] }));
    fireEvent.click(apply);
    await answered();
    expect(screen.getByText('$4.80 off')).toBeTruthy();
    expect(field).toHaveProperty('value', '');
    expect(bodies()).toEqual([
      { code: 'ten', applied: true },
      { code: 'ten', applied: true },
    ]);
  });

  it('says that nothing answered, and keeps what was typed', async () => {
    answers(cartOf([line('a')]));
    render(contents(false, true));
    await answered();
    fetchMock.mockRejectedValue(new Error('offline'));
    const field = screen.getByLabelText('Discount code');
    fireEvent.change(field, { target: { value: 'TEN' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await answered();
    expect(screen.getByRole('alert').textContent).toBe('Your cart could not be changed.');
    expect(field).toHaveProperty('value', 'TEN');
  });

  it('is removed in the drawer too, where there is no field for one', async () => {
    const problem = 'This code needs an order of at least $50.00.';
    answers(
      cartOf([line('a')], { discountCodes: [{ ...code, title: null, effect: null, problem }] }),
    );
    render(contents());
    await answered();
    expect(screen.queryByLabelText('Discount code')).toBeNull();
    expect(screen.getByText(problem)).toBeTruthy();
    answers(cartOf([line('a')]));
    fireEvent.click(screen.getByRole('button', { name: 'Remove TEN' }));
    expect(screen.queryByText('TEN')).toBeNull();
    expect(document.activeElement?.className).toBe('cart');
    await answered();
    expect(bodies()).toEqual([{ code: 'TEN', applied: false }]);
  });
});

describe('the cart in the header', () => {
  const header = (
    <CartDrawer
      link={
        <a href="/cart">
          Cart <CartCount />
        </a>
      }
      cartPath="/cart"
      closeLabel="Close the cart"
      labels={LABELS}
      emptyAction={null}
      checkout={<a href="/checkout">Check out</a>}
      footer={null}
    />
  );

  it('shows the count once known, and none for an empty cart', async () => {
    answers(cartOf([line('a')]));
    render(header);
    expect(screen.getByRole('link', { name: 'Cart' })).toBeTruthy();
    await answered();
    expect(screen.getByRole('link', { name: 'Cart 2 items' })).toBeTruthy();

    cleanup();
    resetPageCart();
    answers(cartOf([]));
    render(header);
    await answered();
    expect(screen.getByRole('link', { name: 'Cart' })).toBeTruthy();
  });

  it('opens the cart in a drawer that closes by its button and its backdrop', async () => {
    answers(cartOf([line('a')]));
    render(header);
    await answered();
    fireEvent.click(screen.getByRole('link', { name: /^Cart/ }));
    const drawer = screen.getByRole('dialog', { name: 'Your cart' });
    expect(within(drawer).getByText('Paper lantern')).toBeTruthy();
    fireEvent.click(within(drawer).getByText('Paper lantern'));
    expect(screen.queryByRole('dialog')).not.toBeNull();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close the cart' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('link', { name: /^Cart/ }));
    fireEvent.click(screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays a link for a new tab, and on the cart’s own page', async () => {
    answers(cartOf([line('a')]));
    render(header);
    await answered();
    const link = screen.getByRole('link', { name: /^Cart/ });
    // Not prevented: the browser follows the link itself.
    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    cleanup();
    window.history.replaceState(null, '', '/cart');
    render(header);
    expect(fireEvent.click(screen.getByRole('link', { name: /^Cart/ }))).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
