import { ANALYTICS_REPORTS } from '@sb/contracts';
import { PageHeader } from '@sb/ui';
import { createFileRoute, Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { ReportsNotIncluded } from '../../../../../../analytics/reports-not-included.tsx';
import { messageKeyOf } from '../../../../../../errors.ts';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../../route.tsx';

/** Every report there is (ANL-002, P6.4.4). */
export const Route = createFileRoute('/_app/stores/$storeId/analytics/reports/')({
  component: ReportsPage,
});

function ReportsPage(): JSX.Element {
  const t = useTranslations('admin.analytics.reports');
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="analytics:read">
      <div className="flex flex-col gap-4">
        <PageHeader title={t('title')} description={t('description')} />
        {store.entitlements['analytics.reports'] ? (
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {ANALYTICS_REPORTS.map((report) => (
              <li
                key={report}
                className="relative flex flex-col gap-1 rounded-lg border border-border bg-surface-raised shadow-sm p-4 hover:border-border-strong"
              >
                <Link
                  to="/stores/$storeId/analytics/reports/$report"
                  params={{ storeId: store.id, report }}
                  className="font-medium after:absolute after:inset-0 hover:underline"
                >
                  {t(`names.${messageKeyOf(report)}`)}
                </Link>
                <p className="text-sm text-fg-muted">{t(`descriptions.${messageKeyOf(report)}`)}</p>
              </li>
            ))}
          </ul>
        ) : (
          <ReportsNotIncluded store={store} />
        )}
      </div>
    </RequirePermission>
  );
}
