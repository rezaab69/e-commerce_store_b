import { EmptyState } from '@sb/ui';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import type { MeStore } from '../api.ts';
import { PlanLink } from '../plan/usage.tsx';

/** Said where the reports would be when the plan has none (UX §5 "Plan limits"). */
export function ReportsNotIncluded({ store }: { readonly store: MeStore }): JSX.Element {
  const t = useTranslations('admin.analytics.reports.notIncluded');
  return (
    <EmptyState
      title={t('title')}
      description={t('description')}
      action={<PlanLink store={store} />}
    />
  );
}
