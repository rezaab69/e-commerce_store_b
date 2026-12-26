import { useQuery } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import { useMemo } from 'react';
import { useLocale } from 'use-intl';

import { generalSettingsQuery, type MeStore } from '../api.ts';
import { can } from '../shell/navigation.ts';
import { useStoreCurrency, useStoreDetails } from '../stores/use-store-formatters.ts';
import type { Conventions } from './product-form.ts';

/**
 * What the catalog's values are written in: the admin's language, the store's currency and its
 * weight unit. A role that cannot read the settings sees weights in grams, which are exact.
 * `null` until the store's details have loaded.
 */
export function useCatalogConventions(store: MeStore): Conventions | null {
  const locale = useLocale();
  const { api } = useRouteContext({ from: '/_app/stores/$storeId' });
  const currency = useStoreCurrency();
  const timeZone = useStoreDetails().data?.timezone;
  const readsSettings = can(store, 'settings:read');
  const settings = useQuery({ ...generalSettingsQuery(api, store.id), enabled: readsSettings });
  const weightUnit = readsSettings ? settings.data?.weightUnit : 'g';
  return useMemo(
    () =>
      currency === null || weightUnit === undefined || timeZone === undefined
        ? null
        : { locale, currency, weightUnit, timeZone },
    [locale, currency, weightUnit, timeZone],
  );
}
