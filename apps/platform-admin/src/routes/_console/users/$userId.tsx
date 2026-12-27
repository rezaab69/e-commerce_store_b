import { ConsoleReason, resetUserMfa } from '@sb/contracts';
import { PageHeader } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { ActionDialog } from '../../../components/action-dialog.tsx';
import { Facts, Moment, Panel, State, YesNo } from '../../../components/facts.tsx';
import { Rows } from '../../../components/rows.tsx';
import { LINK } from '../../../components/store-rows.tsx';
import { useMayCall } from '../../../session.ts';

export const Route = createFileRoute('/_console/users/$userId')({ component: UserPage });

function UserPage(): JSX.Element {
  const t = useTranslations('user');
  const { api } = Route.useRouteContext();
  const { userId } = Route.useParams();
  const mayCall = useMayCall();
  const { data: user } = useSuspenseQuery({
    queryKey: ['user', userId],
    queryFn: () => api.getConsoleUser({ params: { userId } }),
  });
  return (
    <>
      <PageHeader
        title={user.email}
        actions={
          user.hasMfa && user.platformRole === null && mayCall(resetUserMfa) ? (
            <ActionDialog
              label={t('resetMfa')}
              title={t('resetMfaTitle', { email: user.email })}
              description={t('resetMfaHelp')}
              tone="danger"
              schema={z.object({ reason: ConsoleReason })}
              defaults={{ reason: '' }}
              reasoned
              run={(body) => api.resetUserMfa({ params: { userId }, body })}
            />
          ) : null
        }
      />
      <Panel title={t('about')}>
        <Facts
          facts={[
            [t('name'), user.name],
            [t('status'), <State key="status" value={user.status} />],
            [t('verified'), <YesNo key="verified" value={user.emailVerified} />],
            [t('mfa'), <YesNo key="mfa" value={user.hasMfa} />],
            [t('sessions'), user.sessions],
            [t('platformRole'), user.platformRole],
            [t('created'), <Moment key="created" at={user.createdAt} />],
            [t('lastSignIn'), <Moment key="last" at={user.lastSignInAt} />],
          ]}
        />
      </Panel>
      <Panel title={t('organizations')}>
        <Rows
          caption={t('organizations')}
          empty={t('noOrganizations')}
          rows={user.organizations}
          rowKey={({ id }) => id}
          columns={[
            {
              name: t('name'),
              cell: ({ id, name }) => (
                <Link to="/organizations/$orgId" params={{ orgId: id }} className={LINK}>
                  {name}
                </Link>
              ),
            },
            { name: t('role'), cell: ({ role }) => role },
          ]}
        />
      </Panel>
      <Panel title={t('stores')}>
        <Rows
          caption={t('stores')}
          empty={t('noStores')}
          rows={user.stores}
          rowKey={({ id }) => id}
          columns={[
            {
              name: t('name'),
              cell: ({ id, name }) => (
                <Link to="/stores/$storeId" params={{ storeId: id }} className={LINK}>
                  {name}
                </Link>
              ),
            },
            { name: t('role'), cell: ({ role }) => role },
          ]}
        />
      </Panel>
    </>
  );
}
