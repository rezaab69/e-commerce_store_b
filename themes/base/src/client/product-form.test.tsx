// The product form in the browser (SFR-003): the picker knows which combinations exist and which
// are sold out, the price and the image follow the chosen variant, and the address names it.
import { resetPageCart } from '@sb/theme-sdk/client';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BuyFields,
  type ClientVariant,
  type ClientVariants,
  Gallery,
  optionState,
  type PickerOption,
  ProductProvider,
  QuantityField,
  variantFor,
  VariantPicker,
  VariantPrice,
} from './product-form.tsx';

/** Size S or M in Red or Blue: M / Blue does not exist, S / Blue is sold out. */
const VARIANTS: ClientVariants = [
  { id: 'v-s-red', options: ['S', 'Red'], available: true, imageId: 'img-red', priceKey: 'low' },
  {
    id: 'v-s-blue',
    options: ['S', 'Blue'],
    available: false,
    imageId: 'img-blue',
    priceKey: 'low',
  },
  { id: 'v-m-red', options: ['M', 'Red'], available: true, imageId: null, priceKey: 'high' },
];
const [S_RED, S_BLUE, M_RED] = VARIANTS as unknown as [ClientVariant, ClientVariant, ClientVariant];

const OPTIONS: PickerOption[] = [
  { name: 'Size', values: ['S', 'M'].map((value) => labelled(value)) },
  { name: 'Color', values: ['Red', 'Blue'].map((value) => labelled(value)) },
];

function labelled(value: string) {
  return { value, soldOut: `${value} (sold out)`, unavailable: `${value} (unavailable)` };
}

function ProductForm({ style = 'buttons' }: { readonly style?: 'buttons' | 'dropdown' }) {
  return (
    <ProductProvider
      variants={VARIANTS}
      initialVariantId="v-s-red"
      initialMediaId="img-red"
      formId="form-1"
    >
      <Gallery
        label="Product images"
        slides={['img-red', 'img-blue'].map((id, index) => ({
          id,
          image: <span>{`large ${id}`}</span>,
          thumbnail: <span>{`small ${id}`}</span>,
          label: `Show image ${String(index + 1)} of 2`,
        }))}
      />
      <VariantPrice prices={{ low: <span>$24.00</span>, high: <span>$28.00</span> }} />
      <VariantPicker options={OPTIONS} style={style} soldOutLabel="Sold out" />
      <QuantityField label="Quantity" decrease="Decrease quantity" increase="Increase quantity" />
      <form id="form-1">
        <BuyFields
          addLabel="Add to cart"
          soldOutLabel="Sold out"
          buyNowLabel="Buy it now"
          addingLabel="Adding…"
          failedLabel="It could not be added."
        />
      </form>
    </ProductProvider>
  );
}

const NO_CART = {
  lines: [],
  itemCount: 0,
  subtotal: '$0.00',
  discount: null,
  discountCodes: [],
  automaticDiscounts: [],
  total: '$0.00',
  taxesIncluded: false,
  isPrepared: false,
  note: '',
  checkoutReady: false,
  announcement: 'No items',
  notices: [],
};
const fetchMock = vi.fn<typeof fetch>();
const assign = vi.fn<(url: string) => void>();

function answers(message: string | null): void {
  fetchMock.mockImplementation(() => Promise.resolve(Response.json({ cart: NO_CART, message })));
}
/** Lets the requests under way be answered. */
const answered = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

beforeEach(() => {
  resetPageCart();
  answers(null);
  assign.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('the variant logic', () => {
  it('tells which values exist and which are sold out, the other options kept', () => {
    expect(optionState(VARIANTS, S_RED, 1, 'Blue')).toBe('sold-out');
    expect(optionState(VARIANTS, M_RED, 1, 'Blue')).toBe('unavailable');
    expect(optionState(VARIANTS, S_RED, 0, 'M')).toBe('available');
  });

  it('keeps the other options when it can, else prefers an available variant', () => {
    expect(variantFor(VARIANTS, S_RED, 0, 'M')).toBe(M_RED);
    // M / Blue does not exist: S / Blue is the only Blue one.
    expect(variantFor(VARIANTS, M_RED, 1, 'Blue')).toBe(S_BLUE);
    expect(variantFor(VARIANTS, S_BLUE, 1, 'Red')).toBe(S_RED);
    expect(variantFor(VARIANTS, S_RED, 0, 'XL')).toBeNull();
  });
});

describe('the product form', () => {
  it('shows the first variant’s price, image and buttons', () => {
    render(<ProductForm />);
    expect(screen.getByText('$24.00')).toBeTruthy();
    expect(screen.getByText('large img-red')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'S' })).toHaveProperty('checked', true);
    expect(screen.getByRole('button', { name: 'Add to cart' })).toHaveProperty('disabled', false);
    expect(screen.getByRole('button', { name: 'Buy it now' })).toBeTruthy();
    // Hydrated: the variant travels in the form.
    expect(document.querySelector('input[name="id"]')).toHaveProperty('value', 'v-s-red');
  });

  it('follows the variant picked: price, image, availability and address', () => {
    render(<ProductForm />);
    fireEvent.click(screen.getByRole('radio', { name: 'M' }));
    expect(screen.getByText('$28.00')).toBeTruthy();
    expect(window.location.search).toBe('?variant=v-m-red');
    // M has no Blue: it cannot be picked.
    expect(screen.getByRole('radio', { name: 'Blue' })).toHaveProperty('disabled', true);

    fireEvent.click(screen.getByRole('radio', { name: 'S' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Blue Sold out' }));
    expect(screen.getByText('large img-blue')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sold out' })).toHaveProperty('disabled', true);
    expect(screen.queryByRole('button', { name: 'Buy it now' })).toBeNull();
    expect(window.location.search).toBe('?variant=v-s-blue');
  });

  it.each(['buttons', 'dropdown'] as const)(
    'takes over what was picked before the script ran, as %s',
    (style) => {
      const container = document.createElement('div');
      document.body.append(container);
      container.innerHTML = renderToString(<ProductForm style={style} />);
      if (style === 'buttons') {
        within(container).getByRole<HTMLInputElement>('radio', { name: 'M' }).checked = true;
      } else {
        within(container).getByRole<HTMLSelectElement>('combobox', { name: 'Size' }).value = 'M';
      }
      // The address names another variant: what the shopper picked wins.
      window.history.replaceState(null, '', '/?variant=v-s-blue');
      render(<ProductForm style={style} />, { container, hydrate: true });
      expect(container.querySelector('input[name="id"]')).toHaveProperty('value', 'v-m-red');
      expect(within(container).getByText('$28.00')).toBeTruthy();
      expect(window.location.search).toBe('?variant=v-m-red');
      container.remove();
    },
  );

  it('picks the variant the address names once hydrated', () => {
    window.history.replaceState(null, '', '/products/lantern?variant=v-m-red&preview=tok');
    render(<ProductForm />);
    expect(screen.getByText('$28.00')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'M' })).toHaveProperty('checked', true);
  });

  it('ignores a variant the product does not have', () => {
    window.history.replaceState(null, '', '/products/lantern?variant=v-gone');
    render(<ProductForm />);
    expect(screen.getByText('$24.00')).toBeTruthy();
  });

  it('offers a dropdown per option, naming sold-out and missing values', () => {
    render(<ProductForm style="dropdown" />);
    const color = screen.getByRole('combobox', { name: 'Color' });
    expect(screen.getByRole('option', { name: 'Blue (sold out)' })).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Size' }), { target: { value: 'M' } });
    expect(screen.getByRole('option', { name: 'Blue (unavailable)' })).toBeTruthy();
    fireEvent.change(color, { target: { value: 'Blue' } });
    expect(window.location.search).toBe('?variant=v-s-blue');
  });

  it('shows another image on request and changes the quantity within bounds', () => {
    render(<ProductForm />);
    const second = screen.getByRole('button', { name: 'Show image 2 of 2' });
    fireEvent.click(second);
    expect(second.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('large img-blue')).toBeTruthy();

    const quantity = screen.getByRole('spinbutton', { name: 'Quantity' });
    expect(quantity.getAttribute('form')).toBe('form-1');
    const decrease = screen.getByRole('button', { name: 'Decrease quantity' });
    expect(decrease).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'Increase quantity' }));
    expect(quantity).toHaveProperty('value', '2');
    fireEvent.click(decrease);
    expect(quantity).toHaveProperty('value', '1');
    act(() => {
      fireEvent.change(quantity, { target: { value: '5000' } });
    });
    expect(quantity).toHaveProperty('value', '999');
    fireEvent.change(quantity, { target: { value: '' } });
    expect(quantity).toHaveProperty('value', '1');
  });

  it('needs its provider', () => {
    expect(() => render(<VariantPrice prices={{}} />)).toThrow('outside its ProductProvider');
  });
});

describe('adding to the cart', () => {
  const press = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
  };

  it('adds the chosen variant and quantity once, then shows the cart', async () => {
    render(<ProductForm />);
    fireEvent.click(screen.getByRole('radio', { name: 'M' }));
    fireEvent.click(screen.getByRole('button', { name: 'Increase quantity' }));
    await answered();
    // This page has no drawer: the cart's page shows it.
    vi.spyOn(window, 'location', 'get').mockReturnValue({ search: '', assign } as never);
    fetchMock.mockClear();
    press();
    expect(screen.getByRole('button', { name: 'Adding…' })).toHaveProperty('disabled', false);
    // A second press while adding adds nothing.
    fireEvent.click(screen.getByRole('button', { name: 'Adding…' }));
    await answered();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/cart/add');
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ variantId: 'v-m-red', quantity: 2 }),
    );
    expect(assign).toHaveBeenCalledWith('/cart');
    expect(screen.getByRole('button', { name: 'Add to cart' })).toBeTruthy();
  });

  it('says why the store refused, or that it did not answer', async () => {
    render(<ProductForm />);
    await answered();
    answers('Only 3 are available.');
    press();
    await answered();
    expect(screen.getByRole('alert').textContent).toBe('Only 3 are available.');

    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    press();
    await answered();
    expect(screen.getByRole('alert').textContent).toBe('It could not be added.');
  });
});

describe('what other themes add to the picker (P5-WP10)', () => {
  it('shows a swatch beside a value and the value picked beside its option', () => {
    render(
      <ProductProvider
        variants={VARIANTS}
        initialVariantId="v-s-red"
        initialMediaId={null}
        formId="form-1"
      >
        <VariantPicker
          options={[
            { name: 'Size', values: [labelled('S'), labelled('M')] },
            {
              name: 'Color',
              values: ['Red', 'Blue'].map((value) => ({
                ...labelled(value),
                swatch: <i data-testid={value} />,
              })),
            },
          ]}
          style="buttons"
          soldOutLabel="Sold out"
          showChosen
        />
      </ProductProvider>,
    );

    expect(screen.getByTestId('Red').closest('label')?.dataset.swatch).toBe('');
    expect(screen.getByRole('radio', { name: 'M' }).closest('label')?.dataset.swatch).toBe(
      undefined,
    );
    expect(screen.getByRole('group', { name: 'Color' }).textContent).toContain('Color Red');
    fireEvent.click(screen.getByRole('radio', { name: 'Blue Sold out' }));
    expect(screen.getByRole('group', { name: 'Color' }).textContent).toContain('Color Blue');
  });
});
