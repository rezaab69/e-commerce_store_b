// The shared line chart in the admin's words, and in its reading direction (P6.4.3).
import { textDirection } from '@sb/i18n';
import {
  type ChartDay,
  LineChart as Chart,
  type LineChartProps as ChartProps,
} from '@sb/ui/line-chart';
import type { JSX } from 'react';
import { useLocale, useTranslations } from 'use-intl';

export type { ChartDay };

export function LineChart(
  props: Omit<ChartProps, 'headline' | 'isRtl' | 'labels'> &
    Required<Pick<ChartProps, 'previousDays'>>,
): JSX.Element {
  const t = useTranslations('admin.analytics.chart');
  return (
    <Chart
      {...props}
      isRtl={textDirection(useLocale()) === 'rtl'}
      labels={{
        asTable: t('asTable'),
        current: t('current'),
        day: t('day'),
        explore: t('explore', { title: props.title }),
        previous: t('previous'),
        value: (day, value) => t('value', { day, value }),
      }}
    />
  );
}
