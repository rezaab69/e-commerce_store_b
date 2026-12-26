import { ConsoleReason, grantCredit } from '@sb/contracts';
import { createUuidV7Generator } from '@sb/core';
import { PageHeader, TextField } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { type JSX, useRef } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { ActionDialog } from '../../../components/action-dialog.tsx';
import { Facts, Moment, Panel, State, YesNo } from '../../../components/facts.tsx';
import { Rows } from '../../../components/rows.tsx';
import { LINK, StoreRows } from '../../../components/store-rows.tsx';
import { amountText, typedAmount } from '../../../money.ts';
import { useMayCall } from '../../../session.ts';

export const Route = createFileRoute('/_console/organizations/$orgId')({
  component: OrganizationPage,
});

const ids = createUuidV7Generator();

function OrganizationPage(): JSX.Element {
  const t = useTranslations('organization');
  const { api } = Route.useRouteContext();
  const { orgId } = Route.useParams();
  const mayCall = useMayCall();
  const { data: organization } = useSuspenseQuery({
    queryKey: ['organization', orgId],
    queryFn: () => api.getConsoleOrganization({ params: { orgId } }),
  });
  return (
    <>
      <PageHeader title={organization.name} />
      <Panel title={t('about')}>
        <Facts
          facts={[
            [t('status'), <State key="status" value={organization.status} />],
            [t('owner'), organization.ownerEmail],
            [t('billingEmail'), organization.billingEmail],
            [t('country'), organization.countryCode],
            [t('mfaRequired'), <YesNo key="mfa" value={organization.mfaRequired} />],
            [t('created'), <Moment key="created" at={organization.createdAt} />],
          ]}
        />
      </Panel>
      <Panel title={t('stores')}>
        <StoreRows stores={organization.stores} />
      </Panel>
      <Panel
        title={t('credit')}
        actions={mayCall(grantCredit) ? <GrantCredit orgId={orgId} /> : null}
      >
        {organization.credits.length === 0 ? (
          <p className="text-fg-muted">{t('noCredit')}</p>
        ) : (
          <ul>
            {organization.credits.map(({ balance, currency }) => (
              <li key={currency}>{amountText(balance, currency)}</li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title={t('members')}>
        <Rows
          caption={t('members')}
          empty={t('noMembers')}
          rows={organization.members}
          rowKey={({ userId }) => userId}
          columns={[
            {
              name: t('email'),
              cell: ({ email, userId }) => (
                <Link to="/users/$userId" params={{ userId }} className={LINK}>
                  {email}
                </Link>
              ),
            },
            { name: t('name'), cell: ({ name }) => name },
            { name: t('role'), cell: ({ role }) => role },
          ]}
        />
      </Panel>
    </>
  );
}

function GrantCredit({ orgId }: { readonly orgId: string }): JSX.Element {
  const t = useTranslations('organization');
  const { api } = Route.useRouteContext();
  // The same until it worked, so that trying again grants nothing twice.
  const requestIdRef = useRef(ids.next());
  return (
    <ActionDialog
      label={t('grantCredit')}
      title={t('grantCredit')}
      description={t('grantCreditHelp')}
      schema={typedAmount.and(z.object({ reason: ConsoleReason }))}
      defaults={{ amount: '', currency: 'IRR', reason: '' }}
      reasoned
      run={async (body) => {
        await api.grantCredit({
          params: { orgId },
          body: { ...body, requestId: requestIdRef.current },
        });
        requestIdRef.current = ids.next();
      }}
    >
      <TextField name="amount" label={t('amount')} inputMode="decimal" required />
      <TextField name="currency" label={t('currency')} maxLength={3} required />
    </ActionDialog>
  );
}
