import {
  HANDLE_PATTERN,
  INVENTORY_POLICIES as CONTRACT_INVENTORY_POLICIES,
  PRODUCT_HANDLE_MAX_LENGTH,
  PRODUCT_STATUSES as CONTRACT_PRODUCT_STATUSES,
} from '@sb/contracts';
import {
  INVENTORY_POLICIES as TABLE_INVENTORY_POLICIES,
  PRODUCT_STATUSES as TABLE_PRODUCT_STATUSES,
} from '@sb/db';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { handleFromTitle, handleWithNumber, nextFreeHandle } from './handles.ts';
import { normalizeTags, optionIssues } from './product-rules.ts';
import {
  combinationsOf,
  followOptions,
  type OptionSpec,
  variantIssues,
  variantTitle,
} from './variant-matrix.ts';

describe('the catalog’s vocabulary', () => {
  it('is the same in the contracts and the tables', () => {
    expect(CONTRACT_PRODUCT_STATUSES).toEqual(TABLE_PRODUCT_STATUSES);
    expect(CONTRACT_INVENTORY_POLICIES).toEqual(TABLE_INVENTORY_POLICIES);
  });
});

describe('handles (CAT-001)', () => {
  it('are made from titles in any script, lowercase, in hyphenated words', () => {
    expect(handleFromTitle('Linen Shirt')).toBe('linen-shirt');
    expect(handleFromTitle('  Ein Hemd (Größe L) — 100 % Leinen!  ')).toBe(
      'ein-hemd-größe-l-100-leinen',
    );
    expect(handleFromTitle('قميص كتان')).toBe('قميص-كتان');
    expect(handleFromTitle('亚麻衬衫')).toBe('亚麻衬衫');
    expect(handleFromTitle('Café au lait')).toBe('café-au-lait');
    expect(handleFromTitle('!!!')).toBe('product');
  });

  it('always fit the handle rules, whatever the title', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme', maxLength: 400 }), (title) => {
        const handle = handleFromTitle(title);
        expect(handle).toMatch(HANDLE_PATTERN);
        expect(Array.from(handle).length).toBeLessThanOrEqual(PRODUCT_HANDLE_MAX_LENGTH);
      }),
    );
  });

  it('take a number when taken, staying within the length limit', () => {
    expect(nextFreeHandle('shirt', [])).toBe('shirt');
    expect(nextFreeHandle('shirt', ['shirt'])).toBe('shirt-2');
    expect(nextFreeHandle('shirt', ['SHIRT', 'shirt-2', 'shirt-4'])).toBe('shirt-3');
    const long = 'a'.repeat(PRODUCT_HANDLE_MAX_LENGTH);
    expect(handleWithNumber(long, 12)).toBe(`${'a'.repeat(PRODUCT_HANDLE_MAX_LENGTH - 3)}-12`);
    expect(handleWithNumber(`${'a'.repeat(PRODUCT_HANDLE_MAX_LENGTH - 2)}-b`, 7)).toMatch(
      HANDLE_PATTERN,
    );
  });
});

describe('tags', () => {
  it('keep their first spelling once, case aside, in their order', () => {
    expect(normalizeTags(['Sale', 'linen', 'SALE', 'summer', 'Linen'])).toEqual([
      'Sale',
      'linen',
      'summer',
    ]);
  });
});

describe('options (CAT-002)', () => {
  it('have unique names and values, case aside', () => {
    expect(
      optionIssues([
        { name: 'Size', values: ['S', 'M', 's'] },
        { name: 'size', values: ['Red'] },
      ]),
    ).toEqual([
      expect.objectContaining({ path: 'options[0].values[2]', code: 'duplicate' }),
      expect.objectContaining({ path: 'options[1].name', code: 'duplicate' }),
    ]);
    expect(optionIssues([{ name: 'Size', values: ['S', 'M'] }])).toEqual([]);
  });
});

const SIZE: OptionSpec = { name: 'Size', values: ['S', 'M', 'L'] };
const COLOR: OptionSpec = { name: 'Color', values: ['Red', 'Blue'] };

interface Variant {
  readonly id: string;
  readonly optionValues: readonly string[];
}

/** Variants for every combination of `options`, named by their values. */
function matrix(options: readonly OptionSpec[]): Variant[] {
  return combinationsOf(options).map((values) => ({
    id: values.join('|') || 'default',
    optionValues: values,
  }));
}

describe('the variant matrix (CAT-002)', () => {
  it('has every combination once, the first option varying slowest', () => {
    expect(combinationsOf([SIZE, COLOR])).toEqual([
      ['S', 'Red'],
      ['S', 'Blue'],
      ['M', 'Red'],
      ['M', 'Blue'],
      ['L', 'Red'],
      ['L', 'Blue'],
    ]);
    expect(combinationsOf([])).toEqual([[]]);
    expect(variantTitle(['M', 'Red'])).toBe('M / Red');
    expect(variantTitle([])).toBe('Default');
  });

  it('keeps every variant when a value is added, and adds the new combinations', () => {
    const before = matrix([SIZE, COLOR]);
    const after = followOptions(
      [SIZE, COLOR],
      [{ ...SIZE, values: ['S', 'M', 'L', 'XL'] }, COLOR],
      before,
    );

    expect(after.map((planned) => planned.from)).toEqual([
      'S|Red',
      'S|Blue',
      'M|Red',
      'M|Blue',
      'L|Red',
      'L|Blue',
      null,
      null,
    ]);
    expect(after.at(-1)?.optionValues).toEqual(['XL', 'Blue']);
  });

  it('removes the variants of a removed value', () => {
    const after = followOptions(
      [SIZE, COLOR],
      [{ ...SIZE, values: ['S', 'L'] }, COLOR],
      matrix([SIZE, COLOR]),
    );
    expect(after.map((planned) => planned.from)).toEqual(['S|Red', 'S|Blue', 'L|Red', 'L|Blue']);
  });

  it('follows a renamed value or option at the same place', () => {
    const after = followOptions(
      [SIZE, COLOR],
      [SIZE, { name: 'Colour', values: ['Crimson', 'Blue'] }],
      matrix([SIZE, COLOR]),
    );
    expect(after.map(({ from, optionValues }) => [from, optionValues.join('|')])).toEqual([
      ['S|Red', 'S|Crimson'],
      ['S|Blue', 'S|Blue'],
      ['M|Red', 'M|Crimson'],
      ['M|Blue', 'M|Blue'],
      ['L|Red', 'L|Crimson'],
      ['L|Blue', 'L|Blue'],
    ]);
  });

  it('gives existing variants the first value of a new option', () => {
    const after = followOptions([SIZE], [SIZE, COLOR], matrix([SIZE]));
    expect(after.map(({ from, optionValues }) => [from, optionValues.join('|')])).toEqual([
      ['S', 'S|Red'],
      [null, 'S|Blue'],
      ['M', 'M|Red'],
      [null, 'M|Blue'],
      ['L', 'L|Red'],
      [null, 'L|Blue'],
    ]);
  });

  it('keeps the first variant of each combination when an option is removed', () => {
    const after = followOptions([SIZE, COLOR], [COLOR], matrix([SIZE, COLOR]));
    expect(after.map(({ from, optionValues }) => [from, optionValues.join('|')])).toEqual([
      ['S|Red', 'Red'],
      ['S|Blue', 'Blue'],
    ]);
  });

  it('turns the default variant into the first combination when options arrive', () => {
    const after = followOptions([], [SIZE], [{ id: 'default', optionValues: [] }]);
    expect(after.map(({ from }) => from)).toEqual(['default', null, null]);
  });

  it('matches values case aside, taking the new spelling', () => {
    const after = followOptions([SIZE], [{ ...SIZE, values: ['s', 'M', 'L'] }], matrix([SIZE]));
    expect(after[0]).toEqual({ from: 'S', optionValues: ['s'] });
  });
});

const optionsArbitrary: fc.Arbitrary<OptionSpec[]> = fc
  .array(
    fc.record({
      name: fc.constantFrom('Size', 'Color', 'Material', 'Fit'),
      values: fc.uniqueArray(fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f'), {
        minLength: 1,
        maxLength: 4,
      }),
    }),
    { maxLength: 3 },
  )
  .filter((options) => new Set(options.map(({ name }) => name)).size === options.length);

describe('the variant matrix, for any options (property)', () => {
  it('has the product of the value counts, every combination valid and once', () => {
    fc.assert(
      fc.property(optionsArbitrary, optionsArbitrary, (previous, next) => {
        const after = followOptions(previous, next, matrix(previous));
        const expected = next.reduce((count, option) => count * option.values.length, 1);
        const keys = after.map(({ optionValues }) => optionValues.join('\u0000'));

        expect(after).toHaveLength(expected);
        expect(new Set(keys).size).toBe(expected);
        expect(variantIssues(next, after, expected)).toEqual([]);
        // An existing variant is kept at most once.
        const kept = after.flatMap(({ from }) => (from === null ? [] : [from]));
        expect(new Set(kept).size).toBe(kept.length);
      }),
    );
  });

  it('keeps every variant when the options do not change', () => {
    fc.assert(
      fc.property(optionsArbitrary, (options) => {
        const before = matrix(options);
        const after = followOptions(options, options, before);
        expect(after.map(({ from }) => from)).toEqual(before.map(({ id }) => id));
      }),
    );
  });

  it('keeps every variant whose values all remain', () => {
    fc.assert(
      fc.property(optionsArbitrary, fc.infiniteStream(fc.boolean()), (options, keep) => {
        const next = options.map((option) => {
          const values = option.values.filter(() => keep.next().value === true);
          return { ...option, values: values.length > 0 ? values : [...option.values] };
        });
        const after = followOptions(options, next, matrix(options));
        const kept = new Set(after.map(({ from }) => from));
        for (const variant of matrix(options)) {
          const remains = variant.optionValues.every((value, index) =>
            next[index]?.values.includes(value),
          );
          if (remains) expect(kept).toContain(variant.id);
        }
      }),
    );
  });
});

describe('variants given by the merchant (CAT-002)', () => {
  it('have one value of each option, from its values, and no two alike', () => {
    expect(
      variantIssues(
        [SIZE, COLOR],
        [
          { optionValues: ['S', 'Red'] },
          { optionValues: ['S'] },
          { optionValues: ['XL', 'Red'] },
          { optionValues: ['s', 'red'] },
        ],
        100,
      ),
    ).toEqual([
      expect.objectContaining({ path: 'variants[1].optionValues', code: 'invalid' }),
      expect.objectContaining({ path: 'variants[2].optionValues[0]', code: 'invalid' }),
      expect.objectContaining({ path: 'variants[3].optionValues', code: 'duplicate' }),
    ]);
  });

  it('are one, without options', () => {
    expect(variantIssues([], [{ optionValues: [] }, { optionValues: [] }], 100)).toEqual([
      expect.objectContaining({ path: 'variants', code: 'too_big' }),
    ]);
  });

  it('stay within the limit', () => {
    const issues = variantIssues([SIZE, COLOR], matrix([SIZE, COLOR]), 5);
    expect(issues).toEqual([expect.objectContaining({ path: 'variants', code: 'too_big' })]);
  });
});
