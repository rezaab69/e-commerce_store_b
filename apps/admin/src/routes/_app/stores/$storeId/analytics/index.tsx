import { type CurrencyCode, isCurrencyCode, money } from '@sb/core';
import { cn, PageHeader, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useLocale, useTranslations } from 'use-intl';
import { z } from 'zod';

import { BarList } from '../../../../../analytics/bar-list.tsx';
import { KeyFigures, type Overview } from '../../../../../analytics/key-figures.tsx';
import { type ChartDay, LineChart } from '../../../../../analytics/line-chart.tsx';
import { overviewQuery } from '../../../../../analytics/queries.ts';
import { sourceText } from '../../../../../analytics/source-text.ts';
import {
  type DateRange,
  dateRangeSearchFields,
  rangeOfSearch,
} from '../../../../../lists/date-range-search.ts';
import { DateRangeFilter } from '../../../../../lists/date-range.tsx';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import { moneyText } from '../../../../../orders/order-text.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreFormatters, useStoreToday } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

/** The dashboard of a period (ANL-001, P6.4.3). */
export const Route = createFileRoute('/_app/stores/$storeId/analytics/')({
  validateSearch: z.object(dateRangeSearchFields),
  component: AnalyticsPage,
});

function AnalyticsPage(): JSX.Element {
  const t = useTranslations('admin.analytics');
  const store = useCurrentStore();
  const today = useStoreToday();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <RequirePermission store={store} permission="analytics:read">
      <div className="flex flex-col gap-4">
        <PageHeader title={t('title')} description={t('description')} />
        {today === null ? null : (
          <>
            <search className="flex flex-wrap items-center gap-2">
              <DateRangeFilter
                search={search}
                today={today}
                onChange={(next) => {
                  void navigate({ search: next });
                }}
              />
            </search>
            <Dashboard range={rangeOfSearch(search, today)} />
          </>
        )}
      </div>
    </RequirePermission>
  );
}

function Dashboard({ range }: { readonly range: DateRange }): JSX.Element {
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const overview = useQuery(overviewQuery(api, store.id, range));
  if (overview.isError) {
    return <ListFailed error={overview.error} retry={() => void overview.refetch()} />;
  }
  return (
    <div
      aria-busy={overview.isFetching}
      className={cn('flex flex-col gap-4', overview.isPlaceholderData && 'opacity-60')}
    >
      <KeyFigures overview={overview.data} />
      {overview.data === undefined ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <Details overview={overview.data} />
      )}
    </div>
  );
}

/** Amounts on an axis are shortened, and need no more precision than the pixels they stand at. */
function useAxisMoney(currency: CurrencyCode | null): (amount: number) => string {
  const locale = useLocale();
  const formatters = useStoreFormatters();
  if (currency === null) return (amount) => formatters.number(amount);
  const short = new Intl.NumberFormat(locale, { style: 'currency', currency, notation: 'compact' });
  const digits = new Intl.NumberFormat(locale, { style: 'currency', currency }).resolvedOptions()
    .maximumFractionDigits;
  // eslint-disable-next-line no-restricted-syntax -- the place on an axis, not an amount
  return (amount) => short.format(amount / 10 ** (digits ?? 0));
}

const STEPS = [
  'sessions',
  'viewedProduct',
  'addedToCart',
  'startedCheckout',
  'purchased',
] as const satisfies readonly (keyof Overview['funnel'])[];

function Details({ overview }: { readonly overview: Overview }): JSX.Element {
  const t = useTranslations('admin.analytics');
  const store = useCurrentStore();
  const formatters = useStoreFormatters();
  const locale = useLocale();
  const { days, funnel, previousDays, topProducts, topSources } = overview;
  const currency = isCurrencyCode(overview.currency) ? overview.currency : null;
  const axisMoney = useAxisMoney(currency);
  // The days are the store's already: each is shown as it is, wherever that is.
  const dayFormat = new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const formatDay = (date: string) => dayFormat.format(new Date(date));
  const series = (read: (day: Overview['days'][number]) => number) => ({
    days: days.map((day): ChartDay => ({ date: day.date, value: read(day) })),
    previousDays: previousDays.map((day): ChartDay => ({ date: day.date, value: read(day) })),
    formatDay,
  });
  const count = (value: number) => formatters.number(value);
  const shortCount = (value: number) => formatters.number(value, { notation: 'compact' });
  return (
    <>
      <div className="grid gap-4 xl:grid-cols-2">
        <LineChart
          title={t('charts.sales')}
          {...series(({ sales }) => sales.amount)}
          format={(amount) =>
            currency === null ? count(amount) : formatters.money(money(amount, currency))
          }
          formatShort={axisMoney}
        />
        <LineChart
          title={t('charts.sessions')}
          {...series(({ sessions }) => sessions)}
          format={count}
          formatShort={shortCount}
        />
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <BarList
          id="analytics-funnel"
          title={t('funnel.title')}
          description={t('funnel.description')}
          empty={t('funnel.empty')}
          items={
            funnel.sessions === 0
              ? []
              : STEPS.map((step) => ({
                  key: step,
                  name: t(`funnel.${step}`),
                  note: formatters.number(funnel[step] / funnel.sessions, {
                    style: 'percent',
                    maximumFractionDigits: 1,
                  }),
                  value: funnel[step],
                  text: count(funnel[step]),
                }))
          }
        />
        <BarList
          id="analytics-products"
          title={t('products.title')}
          description={t('products.description')}
          empty={t('products.empty')}
          items={topProducts.map(({ productId, title, quantity, sales }) => ({
            key: productId,
            name: (
              <Link
                to="/stores/$storeId/products/$productId"
                params={{ storeId: store.id, productId }}
                className="font-medium hover:underline"
              >
                {title}
              </Link>
            ),
            note: t('products.sold', { quantity }),
            value: sales.amount,
            text: moneyText(formatters, sales),
          }))}
        />
        <BarList
          id="analytics-sources"
          title={t('sources.title')}
          description={t('sources.description')}
          empty={t('sources.empty')}
          items={topSources.map(({ source, sessions }) => ({
            key: source,
            name: sourceText(source, t('sources.direct')),
            value: sessions,
            text: count(sessions),
          }))}
        />
      </div>
    </>
  );
}
