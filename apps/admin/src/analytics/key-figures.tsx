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
    return <span className="text-sm text-fg-muted">{t('nothingBefore')}</span>;
  }
  const share = formatters.number(Math.abs(change) / 10_000, {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  const direction = change > 0 ? 'up' : change < 0 ? 'down' : 'same';
  const Icon = { up: TrendingUpIcon, down: TrendingDownIcon, same: MinusIcon }[direction];
  const tone = { up: 'text-success', down: 'text-danger', same: 'text-fg-muted' }[direction];
  return (
    <span className="inline-flex items-center gap-1 text-sm text-fg-muted">
      <Icon aria-hidden className={`size-4 ${tone}`} />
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
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-3">
      {FIGURES.map((figure) => (
        <div
          key={figure}
          className="flex flex-col gap-1 rounded-lg border border-border bg-surface-raised p-4"
        >
          <dt className="text-sm text-fg-muted">{t(figure)}</dt>
          {overview === undefined ? (
            <dd>
              <Skeleton className="h-8 w-24" />
            </dd>
          ) : (
            <>
              <dd className="text-2xl font-semibold break-words">
                {text(overview[figure].current, figure === 'conversionBps')}
              </dd>
              <dd>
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
