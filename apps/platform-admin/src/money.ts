import { decimalAmount, isCurrencyCode, money } from '@sb/core';
import { parseAmountInput } from '@sb/i18n';
import { z } from 'zod';

import { formatters } from './components/facts.tsx';

/** An amount of minor units in its currency. */
export function amountText(amount: number, currency: string): string {
  return isCurrencyCode(currency)
    ? formatters.money(money(amount, currency))
    : `${String(amount)} ${currency}`;
}

/** The same for the axis of a chart, shortened and without the currency. */
export function shortAmount(amount: number, currency: string): string {
  const units = isCurrencyCode(currency) ? Number(decimalAmount(money(amount, currency))) : amount;
  return formatters.number(units, { notation: 'compact' });
}

/** An amount as people write it, in minor units; `null` when it is none. */
export function minorUnits(text: string, currency: string): number | null {
  return isCurrencyCode(currency) ? parseAmountInput(text, currency, 'en') : null;
}

/** What a form asks: an amount as people write it, in the currency beside it. */
export const typedAmount = z
  .object({ amount: z.string(), currency: z.string().trim().toUpperCase() })
  .transform(({ amount, currency }, context) => {
    if (!isCurrencyCode(currency)) {
      context.addIssue({ code: 'custom', path: ['currency'] });
      return z.NEVER;
    }
    const minor = minorUnits(amount, currency);
    if (minor === null || minor === 0) {
      context.addIssue({ code: 'custom', path: ['amount'] });
      return z.NEVER;
    }
    return { amount: minor, currency };
  });
