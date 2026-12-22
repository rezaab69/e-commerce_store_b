import { useMemo } from 'react';
import { useLocale } from 'use-intl';

import { useStoreCurrency, useStoreDetails } from '../stores/use-store-formatters.ts';
import type { DiscountConventions } from './discount-form.ts';

/** What a discount's values are written in; `null` until the store's details have loaded. */
export function useDiscountConventions(): DiscountConventions | null {
  const locale = useLocale();
  const currency = useStoreCurrency();
  const timeZone = useStoreDetails().data?.timezone;
  return useMemo(
    () => (currency === null || timeZone === undefined ? null : { locale, currency, timeZone }),
    [locale, currency, timeZone],
  );
}
