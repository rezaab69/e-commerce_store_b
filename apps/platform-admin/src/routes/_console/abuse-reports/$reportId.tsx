import { ABUSE_REPORT_OUTCOMES, closeConsoleStore, resolveAbuseReport } from '@sb/contracts';
import { Button, PageHeader, SelectField } from '@sb/ui';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { ActionDialog } from '../../../components/action-dialog.tsx';
import { Facts, Moment, Panel, State } from '../../../components/facts.tsx';
import { LINK } from '../../../components/store-rows.tsx';
import { useMayCall } from '../../../session.ts';

export const Route = createFileRoute('/_console/abuse-reports/$reportId')({
  component: AbuseReportPage,
});

function AbuseReportPage(): JSX.Element {
  const t = useTranslations('abuse');
  const { api } = Route.useRouteContext();
  const { reportId } = Route.useParams();
  const mayCall = useMayCall();
  const queryClient = useQueryClient();
  const { data: report } = useSuspenseQuery({
    queryKey: ['abuse-report', reportId],
    queryFn: () => api.getAbuseReport({ params: { reportId } }),
  });
  const take = useMutation({
    mutationFn: () => api.takeAbuseReport({ params: { reportId } }),
    onSuccess: () => queryClient.invalidateQueries(),
  });
  const { store } = report;
  // Closing a store, and what happens to one that is nobody's, follow the API's rules.
  const outcomes = ABUSE_REPORT_OUTCOMES.filter(
    (outcome) =>
      outcome === 'dismissed' ||
      (store !== null && (outcome !== 'closed' || mayCall(closeConsoleStore))),
  );
  return (
    <>
      <PageHeader
        title={t('reportTitle', { category: report.category.replaceAll('_', ' ') })}
        actions={
          <>
            <Button
              size="sm"
              variant="secondary"
              disabled={take.isPending}
              onClick={() => {
                take.mutate();
              }}
            >
              {t(report.status === 'resolved' ? 'reopen' : 'take')}
            </Button>
            {report.status === 'resolved' ? null : (
              <ActionDialog
                label={t('resolve')}
                title={t('resolve')}
                description={t('resolveHelp')}
                variant="primary"
                schema={resolveAbuseReport.body}
                defaults={{ outcome: 'dismissed', reason: '' }}
                reasoned
                run={(body) => api.resolveAbuseReport({ params: { reportId }, body })}
              >
                <SelectField
                  name="outcome"
                  label={t('outcome')}
                  options={outcomes.map((value) => ({ value, label: t(`outcomes.${value}`) }))}
                />
              </ActionDialog>
            )}
          </>
        }
      />
      <Panel title={t('details')}>
        <p className="whitespace-pre-wrap wrap-anywhere">{report.details}</p>
        <Facts
          facts={[
            // Text, not a link: the page is what somebody warns of.
            [t('url'), report.url],
            [t('status'), <State key="status" value={report.status} />],
            [
              t('store'),
              store === null ? (
                t('noStore')
              ) : (
                <span key="store" className="flex flex-wrap items-center gap-2">
                  <Link to="/stores/$storeId" params={{ storeId: store.id }} className={LINK}>
                    {store.name}
                  </Link>
                  <State value={store.status} />
                </span>
              ),
            ],
            [t('otherReports'), report.otherReports],
            [t('reporterEmail'), report.reporterEmail],
            [t('source'), t(`sources.${report.source}`)],
            [t('filedBy'), report.filedBy],
            [t('assignedTo'), report.assignedTo],
            [t('reported'), <Moment key="reported" at={report.createdAt} />],
          ]}
        />
      </Panel>
      {report.outcome === null ? null : (
        <Panel title={t('decision')}>
          <Facts
            facts={[
              [t('outcome'), t(`outcomes.${report.outcome}`)],
              [t('why'), report.resolution],
              [t('decided'), <Moment key="decided" at={report.resolvedAt} />],
            ]}
          />
        </Panel>
      )}
    </>
  );
}
