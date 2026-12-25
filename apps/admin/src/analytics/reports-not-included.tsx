import { EmptyState } from '@sb/ui';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

/** Said where the reports would be when the plan has none (UX §5 "Plan limits"). */
export function ReportsNotIncluded(): JSX.Element {
  const t = useTranslations('admin.analytics.reports.notIncluded');
  return <EmptyState title={t('title')} description={t('description')} />;
}
