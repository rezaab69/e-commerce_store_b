// The store's own conventions in its admin: dates in its time zone (NFR-I18N-03) and amounts in
// its currency, in the admin's language.
import { type CurrencyCode, isCurrencyCode } from '@sb/core';
import { createFormatters, type Formatters } from '@sb/i18n';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useParams, useRouteContext } from '@tanstack/react-router';
import { useMemo } from 'react';
import { useLocale } from 'use-intl';

import { type Answer, storeQuery } from '../api.ts';

/** The current store's details: handle, country, currency, time zone. */
export function useStoreDetails(): UseQueryResult<Answer<'getStore'>> {
  const { api } = useRouteContext({ from: '/_app/stores/$storeId' });
  const { storeId } = useParams({ from: '/_app/stores/$storeId' });
  return useQuery(storeQuery(api, storeId));
}

export function useStoreFormatters(): Formatters {
  const locale = useLocale();
  const details = useStoreDetails();
  const timeZone = details.data?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return useMemo(() => createFormatters({ locale, timeZone }), [locale, timeZone]);
}

/** The currency of the store's prices; `null` until its details have loaded. */
export function useStoreCurrency(): CurrencyCode | null {
  const code = useStoreDetails().data?.currencyCode;
  return code !== undefined && isCurrencyCode(code) ? code : null;
}
