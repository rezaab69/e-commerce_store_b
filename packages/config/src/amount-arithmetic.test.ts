// The money lint rule (P4.1.5; engineering standards §3): no arithmetic on amount fields outside
// @sb/pricing, which computes every amount.
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

import { AMOUNT_ARITHMETIC_RESTRICTIONS, createConfig } from '../eslint/index.js';

const linter = new Linter({ configType: 'flat' });
const config = [
  {
    files: ['**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    rules: { 'no-restricted-syntax': ['error', ...AMOUNT_ARITHMETIC_RESTRICTIONS] },
  },
] satisfies Linter.Config[];

/** How many times the rule refuses `code`. */
function refusals(code: string): number {
  return linter.verify(code, config, 'apps/api/src/modules/cart/domain/cart.ts').length;
}

describe('the amount arithmetic rule', () => {
  it.each([
    'const total = line.amount + shipping.amount;',
    'const doubled = price.amount * 2;',
    'const half = price.amount / 2;',
    'const left = 100 - discount.amount;',
    'const rest = price.amount % 7;',
    'const squared = price.amount ** 2;',
    'const total = subtotalAmount + taxAmount;',
    'const net = order.totalAmount - order.refundedAmount;',
    'const sum = amount + 1;',
    'total.amount += line.amount;',
    'let amount = 0; amount -= 5;',
    'price.amount++;',
    'const negative = -refund.amount;',
    'const rounded = Math.round(price.amount);',
  ])('refuses %s', (code) => {
    expect(refusals(code)).toBeGreaterThan(0);
  });

  it.each([
    'const cheaper = price.amount < compareAt.amount;',
    'if (amount === 0) {}',
    'const free = order.totalAmount <= 0;',
    'const label = `${String(price.amount)} ${price.currency}`;',
    'const copy = { amount: price.amount, currency: price.currency };',
    'const count = items.length + 1;',
    'const amounts = values.map((value) => value.amount);',
    'const paramount = level + 1;',
    'const position = row.amounts.length - 1;',
  ])('allows %s', (code) => {
    expect(refusals(code)).toBe(0);
  });

  it('is part of every package’s configuration except the one that computes amounts', () => {
    const restrictedSyntaxOf = (configs: ReturnType<typeof createConfig>) =>
      configs.flatMap((entry) => {
        const rule = entry.rules?.['no-restricted-syntax'];
        return Array.isArray(rule) ? rule.slice(1) : [];
      });
    const selectors = (configs: ReturnType<typeof createConfig>) =>
      restrictedSyntaxOf(configs).map((option: unknown) =>
        typeof option === 'object' && option !== null && 'selector' in option
          ? option.selector
          : option,
      );
    const amountSelectors = AMOUNT_ARITHMETIC_RESTRICTIONS.map(({ selector }) => selector);

    expect(selectors(createConfig({ tsconfigRootDir: '.' }))).toEqual(
      expect.arrayContaining(amountSelectors),
    );
    const pricing = selectors(createConfig({ tsconfigRootDir: '.', computesAmounts: true }));
    expect(pricing.filter((selector) => amountSelectors.includes(selector as string))).toEqual([]);
    expect(pricing).toContain('TSEnumDeclaration');
  });
});
