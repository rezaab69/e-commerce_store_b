// The way from the site to a paying store (P7.9.2), step by step: how many got there, and how many
// of those of the step before. The first two are counted visits; the rest follow the accounts made
// in the period, so an account of today may still go further.
import type { PlatformMetric } from '@sb/contracts';
import {
  Table,
  TableBody,
  TableCaption,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@sb/ui';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import type { Answer } from '../api.ts';
import { formatters } from './facts.tsx';

const STEPS = [
  ['visited', 'funnel.site_visited'],
  ['opened', 'funnel.sign_up_opened'],
  ['account', 'accounts.created'],
  ['verified', 'funnel.verified'],
  ['store', 'funnel.store_created'],
  ['launched', 'funnel.launched'],
  ['order', 'funnel.first_order'],
  ['subscribed', 'funnel.subscribed'],
] as const satisfies readonly (readonly [string, PlatformMetric])[];

type FunnelMetric = Extract<PlatformMetric, `funnel.${string}`>;

/** The figures that are not in the funnel alone, each of which has a chart. */
export type ChartedMetric = Exclude<PlatformMetric, FunnelMetric>;

export const isFunnelMetric = (metric: PlatformMetric): metric is FunnelMetric =>
  metric.startsWith('funnel.');

export function Funnel({
  series,
}: {
  readonly series: Answer<'getPlatformMetrics'>['series'];
}): JSX.Element {
  const t = useTranslations('funnel');
  const counts = STEPS.map(([, metric]) =>
    series
      .filter((each) => each.metric === metric)
      .flatMap(({ points }) => points)
      .reduce((sum, { value }) => sum + value, 0),
  );
  const most = Math.max(...counts, 1);
  return (
    <section className="flex flex-col gap-3" aria-labelledby="funnel">
      <h2 id="funnel" className="text-base font-semibold">
        {t('title')}
      </h2>
      <p className="text-sm text-fg-muted">{t('description')}</p>
      <TableCard>
        <Table>
          <TableCaption className="sr-only">{t('title')}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>{t('step')}</TableHead>
              <TableHead className="w-1/2" aria-hidden />
              <TableHead className="text-end">{t('count')}</TableHead>
              <TableHead className="text-end">{t('ofPrevious')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {STEPS.map(([step], index) => {
              const count = counts[index] ?? 0;
              const before = counts[index - 1] ?? 0;
              return (
                <TableRow key={step}>
                  <TableHead scope="row" className="text-sm text-fg">
                    {t(`steps.${step}`)}
                  </TableHead>
                  <TableCell aria-hidden>
                    <span
                      className="block h-3 rounded-e-sm bg-accent"
                      style={{ inlineSize: `${String((count / most) * 100)}%` }}
                    />
                  </TableCell>
                  <TableCell className="text-end tabular-nums">
                    {formatters.number(count)}
                  </TableCell>
                  <TableCell className="text-end tabular-nums">
                    {before === 0
                      ? '–'
                      : formatters.number(count / before, {
                          style: 'percent',
                          maximumFractionDigits: 1,
                        })}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableCard>
    </section>
  );
}
