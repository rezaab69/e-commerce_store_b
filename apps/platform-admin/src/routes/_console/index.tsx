import type { PlatformMetric } from '@sb/contracts';
import { Button, EmptyState, PageHeader } from '@sb/ui';
import { LineChart } from '@sb/ui/line-chart';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import type { Answer } from '../../api.ts';
import { formatters } from '../../components/facts.tsx';
import { type ChartedMetric, Funnel, isFunnelMetric } from '../../components/funnel.tsx';
import { amountText, shortAmount } from '../../money.ts';

type Series = Answer<'getPlatformMetrics'>['series'][number];

const PERIODS = [30, 90, 365] as const;

/** How much there is on a day, and not how much came with it: the last day says it all. */
const STOCKS: ReadonlySet<PlatformMetric> = new Set(['stores.active', 'revenue.recurring']);

export const Route = createFileRoute('/_console/')({
  validateSearch: z.object({
    days: z
      .union([z.literal(30), z.literal(90), z.literal(365)])
      .optional()
      .catch(undefined),
  }),
  component: MetricsPage,
});

/** The figures of the business (P7.4.7; PLT-007), one chart each. */
function MetricsPage(): JSX.Element {
  const t = useTranslations('metrics');
  const { api } = Route.useRouteContext();
  const { days = 30 } = Route.useSearch();
  const { data } = useSuspenseQuery({
    queryKey: ['metrics', days],
    queryFn: () => api.getPlatformMetrics({ query: { days: String(days) } }),
  });
  const counted = [
    ...new Set(data.series.flatMap(({ points }) => points.map(({ day }) => day))),
  ].sort();
  return (
    <>
      <PageHeader
        title={t('title')}
        description={
          data.updatedAt === null
            ? t('never')
            : t('updated', { at: formatters.dateTime(new Date(data.updatedAt)) })
        }
        actions={
          <nav aria-label={t('period')} className="flex gap-2">
            {PERIODS.map((each) => (
              <Button
                key={each}
                asChild
                size="sm"
                variant={each === days ? 'primary' : 'secondary'}
              >
                <Link to="/" search={{ days: each }} aria-current={each === days ? 'page' : false}>
                  {t('days', { count: each })}
                </Link>
              </Button>
            ))}
          </nav>
        }
      />
      {data.series.length === 0 ? (
        <EmptyState title={t('none')} />
      ) : (
        <>
          <Funnel series={data.series} />
          <div className="grid gap-4 xl:grid-cols-2">
            {data.series.flatMap((series) =>
              isFunnelMetric(series.metric)
                ? []
                : [
                    <MetricChart
                      key={`${series.metric} ${series.currency ?? ''}`}
                      metric={series.metric}
                      series={{ ...series, points: withEmptyDays(series, counted) }}
                    />,
                  ],
            )}
          </div>
        </>
      )}
    </>
  );
}

/** Amounts have no row for a day without any: that day is nothing, not a gap in the line. */
function withEmptyDays({ metric, points }: Series, counted: readonly string[]): Series['points'] {
  if (STOCKS.has(metric)) return points;
  const values = new Map(points.map(({ day, value }) => [day, value]));
  return counted.map((day) => ({ day, value: values.get(day) ?? 0 }));
}

function MetricChart({
  metric,
  series,
}: {
  readonly metric: ChartedMetric;
  readonly series: Series;
}): JSX.Element {
  const t = useTranslations('metrics');
  const { currency, points } = series;
  const format = (value: number) =>
    currency === null ? formatters.number(value) : amountText(value, currency);
  const name = t(`names.${metric.replace('.', '_') as MetricName}`);
  const title = currency === null ? name : t('inCurrency', { name, currency });
  const figure = STOCKS.has(metric)
    ? (points.at(-1)?.value ?? 0)
    : points.reduce((sum, { value }) => sum + value, 0);
  return (
    <LineChart
      title={title}
      headline={<p className="text-xl font-semibold tabular-nums">{format(figure)}</p>}
      days={points.map(({ day, value }) => ({ date: day, value }))}
      format={format}
      // The axis has no room for the currency, which the title has.
      formatShort={(value) =>
        currency === null
          ? formatters.number(value, { notation: 'compact' })
          : shortAmount(value, currency)
      }
      formatDay={(day) => formatDay.format(new Date(day))}
      labels={{
        asTable: t('asTable'),
        current: name,
        day: t('day'),
        explore: t('explore', { title }),
        value: (day, value) => t('value', { day, value }),
      }}
    />
  );
}

/** Days are the platform's, in UTC, wherever the reader is. */
const formatDay = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });

type Underscored<M extends string> = M extends `${infer A}.${infer B}` ? `${A}_${B}` : M;
type MetricName = Underscored<ChartedMetric>;
