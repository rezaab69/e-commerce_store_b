import { isCurrencyCode, money } from '@sb/core';
import type { Formatters } from '@sb/i18n';
import { useCallback } from 'react';
import { useTranslations } from 'use-intl';

import type { Discount } from '../api.ts';
import { percentOf } from './discount-form.ts';

export const DISCOUNT_TONES = {
  active: 'success',
  scheduled: 'accent',
  expired: 'neutral',
  disabled: 'neutral',
} as const;

/** What the merchant finds a discount by: its code, or the title of one without. */
export const nameOf = ({ code, title }: Pick<Discount, 'code' | 'title'>): string =>
  code === '' ? title : code;

/** What a discount takes off and off what, such as "10% off, 2 collections". */
export function useDiscountSummary(formatters: Formatters): (discount: Discount) => string {
  const t = useTranslations('admin.discounts');
  return useCallback(
    ({ value, buyXGetY, target, currency }: Discount) => {
      if (value.kind === 'free_shipping') return t('values.freeShipping');
      const percent = (basisPoints: number) =>
        // A percent format takes the fraction: its digits stay exact as text.
        new Intl.NumberFormat(formatters.locale, {
          style: 'unit',
          unit: 'percent',
          maximumFractionDigits: 2,
        }).format(percentOf(basisPoints));
      if (buyXGetY !== null && value.kind === 'percentage') {
        const counts = { buy: buyXGetY.buyQuantity, get: buyXGetY.getQuantity };
        return value.percentageBps === 10_000
          ? t('values.buyXGetYFree', counts)
          : t('values.buyXGetY', { ...counts, percent: percent(value.percentageBps) });
      }
      const off =
        value.kind === 'percentage'
          ? t('values.percentage', { percent: percent(value.percentageBps) })
          : t('values.fixedAmount', {
              amount: isCurrencyCode(currency)
                ? formatters.money(money(value.amount.amount, currency))
                : '',
            });
      const scope =
        target.type === 'order'
          ? t('scopes.order')
          : t(`scopes.${target.type}`, { count: target.items.length });
      return t('summary', { value: off, scope });
    },
    [t, formatters],
  );
}
