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

/** What a discount takes off and off what, such as "10% off, 2 collections". */
export function useDiscountSummary(formatters: Formatters): (discount: Discount) => string {
  const t = useTranslations('admin.discounts');
  return useCallback(
    ({ value, target, currency }: Discount) => {
      if (value.kind === 'free_shipping') return t('values.freeShipping');
      const off =
        value.kind === 'percentage'
          ? t('values.percentage', {
              // A percent format takes the fraction: its digits stay exact as text.
              percent: new Intl.NumberFormat(formatters.locale, {
                style: 'unit',
                unit: 'percent',
                maximumFractionDigits: 2,
              }).format(percentOf(value.percentageBps)),
            })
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
