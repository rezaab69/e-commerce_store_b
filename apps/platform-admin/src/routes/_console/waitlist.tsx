import { inviteFromWaitlist } from '@sb/contracts';
import { Banner, PageHeader, SelectField, TextField } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { ActionDialog } from '../../components/action-dialog.tsx';
import { Moment } from '../../components/facts.tsx';
import { Rows } from '../../components/rows.tsx';
import { mayCall, useSession } from '../../session.ts';

export const Route = createFileRoute('/_console/waitlist')({ component: WaitlistPage });

const NextForm = z.object({ next: z.coerce.number().int().min(1).max(500) });
const AddressForm = z.object({ email: z.email().max(254), locale: z.enum(['en', 'fa']) });

/** Who waits to be let in while the platform opens by steps (P7.10.2). */
function WaitlistPage(): JSX.Element {
  const t = useTranslations('waitlist');
  const { api } = Route.useRouteContext();
  const session = useSession();
  const { data } = useSuspenseQuery({
    queryKey: ['waitlist'],
    queryFn: () => api.listWaitlist(),
  });
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('counts', { waiting: data.waiting, invited: data.invited })}
        actions={
          mayCall(session.role, inviteFromWaitlist) ? (
            <>
              <ActionDialog
                label={t('inviteOne')}
                title={t('inviteOne')}
                description={t('inviteOneHelp')}
                schema={AddressForm}
                defaults={{ email: '', locale: 'en' }}
                run={(body) => api.inviteFromWaitlist({ body })}
              >
                <TextField name="email" label={t('email')} type="email" required />
                <SelectField
                  name="locale"
                  label={t('language')}
                  options={[
                    { value: 'en', label: t('languages.en') },
                    { value: 'fa', label: t('languages.fa') },
                  ]}
                />
              </ActionDialog>
              <ActionDialog
                label={t('inviteNext')}
                title={t('inviteNext')}
                description={t('inviteNextHelp')}
                variant="primary"
                schema={NextForm}
                defaults={{ next: '10' }}
                run={(body) => api.inviteFromWaitlist({ body })}
              >
                <TextField name="next" label={t('howMany')} inputMode="numeric" required />
              </ActionDialog>
            </>
          ) : null
        }
      />
      <Banner
        tone={data.byInvitation ? 'info' : 'warning'}
        title={t(data.byInvitation ? 'closed' : 'open')}
        description={t(data.byInvitation ? 'closedHelp' : 'openHelp')}
      />
      <Rows
        caption={t('title')}
        empty={t('none')}
        rows={data.data}
        rowKey={({ email }) => email}
        columns={[
          { name: t('email'), cell: ({ email }) => <bdi>{email}</bdi> },
          {
            name: t('language'),
            cell: ({ locale }) => t(`languages.${locale === 'fa' ? 'fa' : 'en'}`),
          },
          { name: t('asked'), cell: ({ askedAt }) => <Moment at={askedAt} /> },
        ]}
      />
    </>
  );
}
