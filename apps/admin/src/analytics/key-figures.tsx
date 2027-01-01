// The key figures of a period (ANL-001), each beside the same figure of the days before.
import type { Money } from '@sb/contracts';
import { Skeleton } from '@sb/ui';
import { MinusIcon, TrendingDownIcon, TrendingUpIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import type { z } from 'zod';

import type { Answer } from '../api.ts';
import { moneyText } from '../orders/order-text.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';
import { changeBps } from './scale.ts';

export type Overview = Answer<'getAnalyticsOverview'>;
type Amount = z.output<typeof Money>;

function Change({
  current,
  previous,
}: {
  readonly current: number | null;
  readonly previous: number | null;
}): JSX.Element {
  const t = useTranslations('admin.analytics.change');
  const formatters = useStoreFormatters();
  const change = changeBps(current ?? 0, previous ?? 0);
  if (change === null) {
    return <span className="block min-h-4 text-xs text-fg-muted">{t('nothingBefore')}</span>;
  }
  const share = formatters.number(Math.abs(change) / 10_000, {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  const direction = change > 0 ? 'up' : change < 0 ? 'down' : 'same';
  const Icon = { up: TrendingUpIcon, down: TrendingDownIcon, same: MinusIcon }[direction];
  const tone = { up: 'text-success', down: 'text-danger', same: 'text-fg-muted' }[direction];
  return (
    <span className="inline-flex items-center gap-1 text-xs text-fg-muted">
      <Icon aria-hidden className={`size-4 shrink-0 ${tone}`} />
      {t(direction, { share })}
    </span>
  );
}

const FIGURES = ['sales', 'orders', 'averageOrderValue', 'sessions', 'conversionBps'] as const;

export function KeyFigures({ overview }: { readonly overview: Overview | undefined }): JSX.Element {
  const t = useTranslations('admin.analytics.figures');
  const formatters = useStoreFormatters();
  const text = (value: number | Amount | null, isShare: boolean): string => {
    if (value === null) return t('none');
    if (typeof value !== 'number') return moneyText(formatters, value);
    return isShare
      ? formatters.number(value / 10_000, { style: 'percent', maximumFractionDigits: 2 })
      : formatters.number(value);
  };
  const plain = (value: number | Amount | null) =>
    value === null || typeof value === 'number' ? value : value.amount;
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-6 md:gap-4 xl:grid-cols-5">
      {FIGURES.map((figure) => (
        <div
          key={figure}
          // Five figures fill every row, as high as the highest: 1, 2 and 2; then 2 and 3; then all.
          className="flex flex-col gap-1 rounded-lg border border-border bg-surface-raised p-4 shadow-sm first:col-span-2 md:col-span-2 md:first:col-span-3 md:nth-2:col-span-3 xl:col-span-1 xl:first:col-span-1 xl:nth-2:col-span-1"
        >
          <dt className="text-sm text-fg-muted">{t(figure)}</dt>
          {overview === undefined ? (
            <dd>
              <Skeleton className="h-8 w-24" />
            </dd>
          ) : (
            <>
              <dd className="text-xl font-semibold tracking-tight break-words tabular-nums md:text-2xl xl:text-xl 2xl:text-2xl">
                {text(overview[figure].current, figure === 'conversionBps')}
              </dd>
              <dd className="mt-auto flex min-h-5 items-center pt-1">
                <Change
                  current={plain(overview[figure].current)}
                  previous={plain(overview[figure].previous)}
                />
              </dd>
            </>
          )}
        </div>
      ))}
    </dl>
  );
}
