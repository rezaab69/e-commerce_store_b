import { describe, expect, it } from 'vitest';

import { PRODUCT, VARIANT } from '../../test/fake-api.ts';
import { cellOf, updateOf, variantText } from './edit-table.ts';

const EUR = { currency: 'EUR', locale: 'en' } as const;
const second = { ...VARIANT, id: 'var_01h455vb4pex5vsknk084sn02z', sku: null };
const product = { ...PRODUCT, variants: [VARIANT, second] };

describe('what the table of products sends (P8.7.5)', () => {
  it('is nothing for what was typed back as it was', () => {
    const typed = {
      [cellOf(PRODUCT.id, 'title')]: ` ${PRODUCT.title} `,
      [cellOf(VARIANT.id, 'price')]: variantText(VARIANT, 'price', EUR),
    };
    expect(updateOf(product, typed, EUR)).toEqual({ kind: 'unchanged' });
    expect(updateOf(product, {}, EUR)).toEqual({ kind: 'unchanged' });
  });

  it('is the fields that changed, and every variant once one did', () => {
    const typed = {
      [cellOf(PRODUCT.id, 'vendor')]: '',
      [cellOf(PRODUCT.id, 'status')]: 'archived',
      [cellOf(second.id, 'price')]: '12.50',
      [cellOf(second.id, 'compareAtPrice')]: '',
      [cellOf(second.id, 'sku')]: 'NEW-1',
    };
    expect(updateOf(product, typed, EUR)).toEqual({
      kind: 'changed',
      body: {
        status: 'archived',
        vendor: null,
        variants: [
          { id: VARIANT.id },
          expect.objectContaining({ id: second.id, sku: 'NEW-1', price: { amount: 1_250 } }),
        ],
      },
    });
  });

  it('names the cells that cannot be read', () => {
    const typed = {
      [cellOf(PRODUCT.id, 'title')]: ' ',
      [cellOf(VARIANT.id, 'price')]: 'cheap',
    };
    expect(updateOf(product, typed, EUR)).toEqual({
      kind: 'wrong',
      errors: {
        [cellOf(PRODUCT.id, 'title')]: 'required',
        [cellOf(VARIANT.id, 'price')]: 'invalid_amount',
      },
    });
  });
});
