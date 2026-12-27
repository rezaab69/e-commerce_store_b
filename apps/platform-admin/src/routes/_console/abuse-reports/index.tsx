import { ABUSE_REPORT_STATUSES, CURSOR_MAX_LENGTH } from '@sb/contracts';
import { Button, PageHeader } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { Moment } from '../../../components/facts.tsx';
import { FileReport } from '../../../components/file-report.tsx';
import { Pager } from '../../../components/pager.tsx';
import { Rows } from '../../../components/rows.tsx';
import { LINK } from '../../../components/store-rows.tsx';

export const Route = createFileRoute('/_console/abuse-reports/')({
  validateSearch: z.object({
    status: z.enum(ABUSE_REPORT_STATUSES).optional().catch(undefined),
    cursor: z.string().max(CURSOR_MAX_LENGTH).optional().catch(undefined),
  }),
  component: AbuseReportsPage,
});

function AbuseReportsPage(): JSX.Element {
  const t = useTranslations('abuse');
  const { api } = Route.useRouteContext();
  const { cursor, status = 'open' } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data } = useSuspenseQuery({
    queryKey: ['abuse-reports', status, cursor],
    queryFn: () =>
      api.listAbuseReports({
        query: { status, ...(cursor === undefined ? {} : { cursor }) },
      }),
  });
  return (
    <>
      <PageHeader title={t('title')} actions={<FileReport />} />
      <nav aria-label={t('status')} className="flex gap-2">
        {ABUSE_REPORT_STATUSES.map((each) => (
          <Button key={each} asChild size="sm" variant={each === status ? 'primary' : 'secondary'}>
            <Link
              to="/abuse-reports"
              search={{ status: each }}
              aria-current={each === status ? 'page' : undefined}
            >
              {t(`statuses.${each}`)}
            </Link>
          </Button>
        ))}
      </nav>
      <Rows
        caption={t('title')}
        empty={t('none')}
        rows={data.data}
        rowKey={({ id }) => id}
        columns={[
          {
            name: t('category'),
            cell: ({ category, id }) => (
              <Link to="/abuse-reports/$reportId" params={{ reportId: id }} className={LINK}>
                {category.replaceAll('_', ' ')}
              </Link>
            ),
          },
          { name: t('store'), cell: ({ store }) => store?.name ?? t('noStore') },
          { name: t('url'), cell: ({ url }) => <span className="wrap-anywhere">{url}</span> },
          { name: t('otherReports'), cell: ({ otherReports }) => otherReports },
          { name: t('assignedTo'), cell: ({ assignedTo }) => assignedTo ?? '' },
          { name: t('reported'), cell: ({ createdAt }) => <Moment at={createdAt} /> },
        ]}
      />
      <Pager
        cursor={cursor}
        next={data.page.nextCursor}
        onCursor={(next) => {
          void navigate({ search: { status, cursor: next } });
        }}
      />
    </>
  );
}
