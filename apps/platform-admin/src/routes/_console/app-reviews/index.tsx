import { CURSOR_MAX_LENGTH, APP_SUBMISSION_STATUSES } from '@sb/contracts';
import { Button, PageHeader } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { Moment } from '../../../components/facts.tsx';
import { Pager } from '../../../components/pager.tsx';
import { Rows } from '../../../components/rows.tsx';
import { LINK } from '../../../components/store-rows.tsx';

/** One that was replaced before its review needs nobody. */
const STATUSES = z.enum(APP_SUBMISSION_STATUSES).exclude(['replaced']);

export const Route = createFileRoute('/_console/app-reviews/')({
  validateSearch: z.object({
    status: STATUSES.optional().catch(undefined),
    cursor: z.string().max(CURSOR_MAX_LENGTH).optional().catch(undefined),
  }),
  component: AppReviewsPage,
});

function AppReviewsPage(): JSX.Element {
  const t = useTranslations('appReviews');
  const { api } = Route.useRouteContext();
  const { cursor, status = 'waiting' } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data } = useSuspenseQuery({
    queryKey: ['app-reviews', status, cursor],
    queryFn: () =>
      api.listAppReviews({ query: { status, ...(cursor === undefined ? {} : { cursor }) } }),
  });
  return (
    <>
      <PageHeader title={t('title')} />
      <nav aria-label={t('status')} className="flex gap-2">
        {STATUSES.options.map((each) => (
          <Button key={each} asChild size="sm" variant={each === status ? 'primary' : 'secondary'}>
            <Link
              to="/app-reviews"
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
            name: t('app'),
            cell: ({ id, name }) => (
              <Link to="/app-reviews/$submissionId" params={{ submissionId: id }} className={LINK}>
                {name}
              </Link>
            ),
          },
          { name: t('partner'), cell: ({ partner }) => partner.name },
          { name: t('assignedTo'), cell: ({ assignedTo }) => assignedTo ?? '' },
          { name: t('submitted'), cell: ({ submittedAt }) => <Moment at={submittedAt} /> },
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
