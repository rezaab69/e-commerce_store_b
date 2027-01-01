// The store's own conventions in its admin: dates in its time zone (NFR-I18N-03) and amounts in
// its currency, in the admin's language.
import { type CurrencyCode, isCurrencyCode, systemClock } from '@sb/core';
import { createFormatters, currencyUnitOf, dateTimeInputOf, type Formatters } from '@sb/i18n';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useParams, useRouteContext } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { useLocale } from 'use-intl';

import { type AdminApi, type Answer, storeQuery } from '../api.ts';

/** The current store's details: handle, country, currency, time zone. */
export function useStoreDetails(): UseQueryResult<Answer<'getStore'>> {
  const { api } = useRouteContext({ from: '/_app/stores/$storeId' });
  const { storeId } = useParams({ from: '/_app/stores/$storeId' });
  return useQuery(storeQuery(api, storeId));
}

function useFormattersIn(timeZone: string | undefined): Formatters {
  const locale = useLocale();
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return useMemo(
    () => createFormatters({ locale, timeZone: zone, amounts: 'unit-last' }),
    [locale, zone],
  );
}

export function useStoreFormatters(): Formatters {
  return useFormattersIn(useStoreDetails().data?.timezone);
}

/** The formatters of a store outside its admin's pages, as in the full-screen editor. */
export function useFormattersOf(api: AdminApi, storeId: string): Formatters {
  return useFormattersIn(useQuery(storeQuery(api, storeId)).data?.timezone);
}

/** The currency of the store's prices; `null` until its details have loaded. */
export function useStoreCurrency(): CurrencyCode | null {
  const code = useStoreDetails().data?.currencyCode;
  return code !== undefined && isCurrencyCode(code) ? code : null;
}

/** How amounts are typed: in the store's currency and the admin's language; `null` until known. */
export function useMoneyConventions(): {
  readonly locale: string;
  readonly currency: CurrencyCode;
} | null {
  const locale = useLocale();
  const currency = useStoreCurrency();
  return useMemo(() => (currency === null ? null : { locale, currency }), [locale, currency]);
}

/** What a field's label calls the currency: its code, or in Persian the word for it, `ریال`. */
export function useCurrencyUnit(currency: string): string {
  const locale = useLocale();
  return isCurrencyCode(currency) ? currencyUnitOf(currency, locale) : currency;
}

/** The store's day today, as `2026-12-31`; `null` until its time zone is known. */
export function useStoreToday(): string | null {
  const timeZone = useStoreDetails().data?.timezone;
  // Of the moment the page was opened, so that a period does not move while it is read.
  const [now] = useState(() => systemClock.now());
  return timeZone === undefined ? null : dateTimeInputOf(now, timeZone).slice(0, 10);
}
