import { describe, expect, it } from 'vitest';

import { DRAFT_ORDER } from '../../../test/fake-api.ts';
import { draftBody, draftFieldOf, type DraftValues, draftValues } from './draft-form.ts';

const EUR = { currency: 'EUR', locale: 'en' } as const;

const valuesOf = (changes: Partial<DraftValues> = {}): DraftValues => ({
  ...draftValues(null, EUR),
  lines: [
    {
      variantId: null,
      title: 'Engraving',
      detail: '',
      quantity: '1',
      price: '12.50',
      taxable: true,
      requiresShipping: false,
    },
  ],
  ...changes,
});

describe('the form of a draft order (ORD-008)', () => {
  it('sends a draft back as it was read', () => {
    const request = draftBody(draftValues(DRAFT_ORDER, EUR), EUR);
    expect(request).toMatchObject({
      ok: true,
      body: {
        email: DRAFT_ORDER.email,
        lines: [
          { variantId: DRAFT_ORDER.lines[0]?.variantId, title: null, price: null, quantity: 2 },
          { variantId: null, title: 'Gift wrapping', price: { amount: 350 }, quantity: 1 },
        ],
        shipping: { name: 'Courier', price: { amount: 900 } },
      },
    });
  });

  it('leaves the price of a product to the catalog, and asks for that of an own item', () => {
    const [line] = valuesOf().lines;
    if (line === undefined) throw new Error('The values have a line');
    const request = draftBody(
      valuesOf({
        lines: [
          { ...line, variantId: 'var_01h455vb4pex5vsknk084sn02q', price: '' },
          { ...line, price: '' },
          { ...line, title: ' ', quantity: '1.5', price: 'ten' },
        ],
      }),
      EUR,
    );
    expect(request.ok).toBe(false);
    const issues = request.ok ? [] : request.issues.map(({ path, code }) => `${path} ${code}`);
    expect(issues).toEqual(
      expect.arrayContaining([
        'lines.1.price required',
        'lines.2.price invalid_amount',
        'lines.2.title too_small',
        'lines.2.quantity invalid_units',
      ]),
    );
    expect(issues.some((issue) => issue.startsWith('lines.0'))).toBe(false);
  });

  it('needs an item, and a name and a price for shipping that was agreed on', () => {
    const request = draftBody(valuesOf({ lines: [], shipping: 'agreed' }), EUR);
    expect(request.ok ? [] : request.issues.map(({ path }) => path)).toEqual([
      'shippingPrice',
      'lines',
      'shippingName',
    ]);
  });

  it('finds the field of what the API refuses', () => {
    expect(draftFieldOf('lines[2].variantId')).toBe('lines.2.quantity');
    expect(draftFieldOf('lines[2].price.amount')).toBe('lines.2.price');
    expect(draftFieldOf('shipping.price.amount')).toBe('shippingPrice');
    expect(draftFieldOf('email')).toBe('email');
  });
});
