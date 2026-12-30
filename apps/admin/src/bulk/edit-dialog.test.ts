import { describe, expect, it } from 'vitest';

import { changesOf, type EditValues } from './edit-dialog.tsx';

const hundredths = (text: string): number | null => {
  const value = Math.round(Number(text) * 100);
  return text === '' || Number.isNaN(value) || value < 0 ? null : value;
};
const asked = (values: Partial<EditValues>) =>
  changesOf(
    {
      status: '',
      vendor: '',
      clearVendor: false,
      productType: '',
      clearProductType: false,
      addTags: '',
      removeTags: '',
      price: '',
      priceValue: '',
      compareAtPrice: '',
      ...values,
    },
    { price: hundredths, percent: hundredths },
  );

describe('what the dialog asks for (P8.7.5)', () => {
  it('leaves out what stays, and clears what is to be cleared', () => {
    expect(asked({ status: 'archived', clearVendor: true, vendor: 'typed before' })).toEqual({
      status: 'archived',
      vendor: null,
    });
  });

  it('reads tags with either comma', () => {
    expect(asked({ addTags: 'Sale, New ,', removeTags: 'الف، ب' })).toEqual({
      addTags: ['Sale', 'New'],
      removeTags: ['الف', 'ب'],
    });
  });

  it.each([
    ['raise_percent', '12.5', { kind: 'by_percentage', percentageBps: 1_250 }],
    ['lower_percent', '100', { kind: 'by_percentage', percentageBps: -10_000 }],
    ['raise_amount', '2', { kind: 'by_amount', amount: 200 }],
    ['lower_amount', '2', { kind: 'by_amount', amount: -200 }],
    ['set', '0', { kind: 'set', price: { amount: 0 } }],
  ] as const)('%s %s', (price, priceValue, expected) => {
    expect(asked({ price, priceValue })).toEqual({ price: expected });
  });

  it.each([
    [{}, 'status', 'nothing'],
    [{ price: 'lower_percent', priceValue: '101' }, 'priceValue', 'invalid_percent'],
    [{ price: 'raise_percent', priceValue: '901' }, 'priceValue', 'invalid_percent'],
    [{ price: 'raise_percent', priceValue: '0' }, 'priceValue', 'invalid_percent'],
    [{ price: 'set', priceValue: 'x' }, 'priceValue', 'invalid_amount'],
    [{ compareAtPrice: 'previous_price' }, 'compareAtPrice', 'needs_price'],
  ] as const)('refuses %o at %s', (values, field, type) => {
    expect(asked(values)).toEqual({ field, type });
  });
});
