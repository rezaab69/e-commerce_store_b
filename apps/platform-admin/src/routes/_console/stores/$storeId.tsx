import {
  closeConsoleStore,
  ConsoleReason,
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  extendTrial,
  fileAbuseReport,
  reinstateConsoleStore,
  setEntitlementOverride,
  startImpersonation,
  SUPPORT_ACCESS_MAX_MINUTES,
  suspendConsoleStore,
} from '@sb/contracts';
import { parseDateTimeInput } from '@sb/i18n';
import { CheckboxField, PageHeader, SelectField, TextField } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import type { Answer } from '../../../api.ts';
import { ActionDialog } from '../../../components/action-dialog.tsx';
import { Facts, formatters, Moment, Panel, State } from '../../../components/facts.tsx';
import { FileReport } from '../../../components/file-report.tsx';
import { Rows } from '../../../components/rows.tsx';
import { LINK } from '../../../components/store-rows.tsx';
import { amountText } from '../../../money.ts';
import { overrideText, overrideValueOf } from '../../../override-value.ts';
import { useMayCall, useSession } from '../../../session.ts';

type Store = Answer<'getConsoleStore'>;

export const Route = createFileRoute('/_console/stores/$storeId')({ component: StorePage });

const Reasoned = z.object({ reason: ConsoleReason });
const NO_REASON = { reason: '' };

function StorePage(): JSX.Element {
  const t = useTranslations('store');
  const { api } = Route.useRouteContext();
  const { storeId } = Route.useParams();
  const { data: store } = useSuspenseQuery({
    queryKey: ['store', storeId],
    queryFn: () => api.getConsoleStore({ params: { storeId } }),
  });
  return (
    <>
      <PageHeader title={store.name} actions={<StoreActions store={store} />} />
      <Panel title={t('about')}>
        <Facts
          facts={[
            [t('status'), <State key="status" value={store.status} />],
            [t('since'), <Moment key="since" at={store.statusChangedAt} />],
            [t('suspendedBy'), store.suspendedBy],
            [t('handle'), store.handle],
            [
              t('organization'),
              <Link
                key="organization"
                to="/organizations/$orgId"
                params={{ orgId: store.organizationId }}
                className={LINK}
              >
                {store.organizationName}
              </Link>,
            ],
            [t('owner'), store.ownerEmail],
            [t('country'), store.countryCode],
            [t('currency'), store.currencyCode],
            [t('language'), store.defaultLocale],
            [t('timezone'), store.timezone],
            [t('created'), <Moment key="created" at={store.createdAt} />],
            [t('launched'), <Moment key="launched" at={store.launchedAt} />],
            [t('deletes'), <Moment key="deletes" at={store.deletesAt} />],
          ]}
        />
      </Panel>
      <PlanPanel store={store} />
      <EntitlementsPanel store={store} />
      <Panel title={t('domains')}>
        <Rows
          caption={t('domains')}
          empty={t('noDomains')}
          rows={store.domains}
          rowKey={({ hostname }) => hostname}
          columns={[
            {
              name: t('hostname'),
              cell: ({ hostname, isPrimary }) =>
                isPrimary ? t('primary', { hostname }) : hostname,
            },
            { name: t('kind'), cell: ({ kind }) => kind },
            { name: t('verification'), cell: ({ verification }) => <State value={verification} /> },
            { name: t('certificate'), cell: ({ certificate }) => <State value={certificate} /> },
          ]}
        />
      </Panel>
      <Panel title={t('staff')}>
        <Rows
          caption={t('staff')}
          empty={t('noStaff')}
          rows={store.staff}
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
            { name: t('role'), cell: ({ role }) => role },
          ]}
        />
      </Panel>
    </>
  );
}

/** Where shoppers find it, for a report; the staff member puts the page in. */
function urlOf({ domains }: Store): string {
  const domain = domains.find(({ isPrimary }) => isPrimary);
  return domain === undefined ? '' : `https://${domain.hostname}/`;
}

/** What the status and the role allow (PLT-003). */
function StoreActions({ store }: { readonly store: Store }): JSX.Element {
  const t = useTranslations('store');
  const { api } = Route.useRouteContext();
  const mayCall = useMayCall();
  const params = { storeId: store.id };
  const isClosed = store.status === 'closed';
  const isDown = store.suspendedBy === 'platform';
  return (
    <>
      {!isClosed && mayCall(startImpersonation) ? <Visit store={store} /> : null}
      {mayCall(fileAbuseReport) ? <FileReport url={urlOf(store)} /> : null}
      {!isClosed && !isDown && mayCall(suspendConsoleStore) ? (
        <ActionDialog
          label={t('suspend')}
          title={t('suspendTitle', { store: store.name })}
          description={t('suspendHelp')}
          tone="danger"
          schema={Reasoned}
          defaults={NO_REASON}
          reasoned
          run={(body) => api.suspendConsoleStore({ params, body })}
        />
      ) : null}
      {isDown && mayCall(reinstateConsoleStore) ? (
        <ActionDialog
          label={t('reinstate')}
          title={t('reinstateTitle', { store: store.name })}
          description={t('reinstateHelp')}
          schema={Reasoned}
          defaults={NO_REASON}
          reasoned
          run={(body) => api.reinstateConsoleStore({ params, body })}
        />
      ) : null}
      {!isClosed && mayCall(closeConsoleStore) ? (
        <ActionDialog
          label={t('close')}
          title={t('closeTitle', { store: store.name })}
          description={t('closeHelp')}
          tone="danger"
          schema={Reasoned}
          defaults={NO_REASON}
          reasoned
          run={(body) => api.closeConsoleStore({ params, body })}
        />
      ) : null}
    </>
  );
}

/** Opens the store in the merchants' admin, in a tab of its own (PLT-002). */
function Visit({ store }: { readonly store: Store }): JSX.Element {
  const t = useTranslations('store');
  const { api } = Route.useRouteContext();
  const { role } = useSession();
  return (
    <ActionDialog
      label={t('visit')}
      title={t('visitTitle', { store: store.name })}
      description={t('visitHelp')}
      variant="primary"
      schema={z.object({
        reason: ConsoleReason,
        minutes: z.coerce.number().int().min(5).max(SUPPORT_ACCESS_MAX_MINUTES),
        elevated: z.boolean(),
      })}
      defaults={{ reason: '', minutes: 30, elevated: false }}
      reasoned
      run={async (body) => {
        const { url } = await api.startImpersonation({ body: { ...body, storeId: store.id } });
        window.open(url, '_blank', 'noopener,noreferrer');
      }}
    >
      <TextField name="minutes" type="number" label={t('minutes')} required />
      {role === 'admin' ? (
        <CheckboxField name="elevated" label={t('elevated')} description={t('elevatedHelp')} />
      ) : null}
    </ActionDialog>
  );
}

function PlanPanel({ store }: { readonly store: Store }): JSX.Element {
  const t = useTranslations('store');
  const { api } = Route.useRouteContext();
  const mayCall = useMayCall();
  const { subscription } = store;
  return (
    <Panel
      title={t('plan')}
      actions={
        subscription !== null && store.status !== 'closed' && mayCall(extendTrial) ? (
          <ActionDialog
            label={t('extendTrial')}
            title={t('extendTrial')}
            description={t('extendTrialHelp')}
            schema={z.object({
              reason: ConsoleReason,
              days: z.coerce.number().int().min(1).max(90),
            })}
            defaults={{ reason: '', days: 14 }}
            reasoned
            run={(body) => api.extendTrial({ params: { storeId: store.id }, body })}
          >
            <TextField name="days" type="number" label={t('days')} required />
          </ActionDialog>
        ) : null
      }
    >
      {subscription === null ? (
        <p className="text-fg-muted">{t('noSubscription')}</p>
      ) : (
        <Facts
          facts={[
            [
              t('plan'),
              t('planVersion', { plan: subscription.planCode, version: subscription.planVersion }),
            ],
            [t('status'), <State key="status" value={subscription.status} />],
            [t('interval'), subscription.interval],
            [t('trialEnds'), <Moment key="trial" at={subscription.trialEndsAt} />],
            [t('periodEnds'), <Moment key="period" at={subscription.currentPeriodEnd} />],
          ]}
        />
      )}
      <Rows
        caption={t('invoices')}
        empty={t('noInvoices')}
        rows={store.invoices}
        rowKey={({ number }) => String(number)}
        columns={[
          { name: t('invoice'), cell: ({ number }) => number },
          { name: t('status'), cell: ({ status }) => <State value={status} /> },
          { name: t('total'), cell: ({ currency, total }) => amountText(total, currency) },
          { name: t('issued'), cell: ({ issuedAt }) => <Moment at={issuedAt} /> },
          { name: t('paid'), cell: ({ paidAt }) => <Moment at={paidAt} /> },
        ]}
      />
    </Panel>
  );
}

/** What the store may do, how much of it it uses, and the exceptions to its plan (PLT-004). */
function EntitlementsPanel({ store }: { readonly store: Store }): JSX.Element {
  const t = useTranslations('store');
  const { api } = Route.useRouteContext();
  const mayChange = useMayCall()(setEntitlementOverride);
  return (
    <Panel title={t('entitlements')} actions={mayChange ? <Override storeId={store.id} /> : null}>
      <Rows
        caption={t('entitlements')}
        empty={t('noEntitlements')}
        rows={ENTITLEMENT_KEYS}
        rowKey={(key) => key}
        columns={[
          { name: t('entitlement'), cell: (key) => <code>{key}</code> },
          { name: t('allowed'), cell: (key) => overrideText(store.entitlements[key]) },
          {
            name: t('used'),
            cell: (key) => {
              const used = store.meters.find(({ entitlement }) => entitlement === key)?.used;
              return used === undefined ? '' : formatters.number(used);
            },
          },
          {
            name: t('exception'),
            cell: (key) => {
              const override = store.overrides.find((each) => each.key === key);
              if (override === undefined) return '';
              return (
                <span className="flex flex-wrap items-center gap-2">
                  {override.reason}
                  {override.expiresAt === null ? null : (
                    <span className="text-fg-muted">
                      {t('expires', {
                        at: formatters.dateTime(new Date(override.expiresAt)),
                      })}
                    </span>
                  )}
                  {mayChange ? (
                    <ActionDialog
                      label={t('removeOverride')}
                      title={t('removeOverrideTitle', { key })}
                      description={t('removeOverrideHelp')}
                      schema={Reasoned}
                      defaults={NO_REASON}
                      reasoned
                      run={(body) =>
                        api.removeEntitlementOverride({ params: { storeId: store.id, key }, body })
                      }
                    />
                  ) : null}
                </span>
              );
            },
          },
        ]}
      />
    </Panel>
  );
}

const OverrideForm = z
  .object({
    // Verified boundary: the keys of a record that has at least one.
    key: z.enum(ENTITLEMENT_KEYS as readonly [EntitlementKey, ...EntitlementKey[]]),
    value: z.string(),
    expiresAt: z.string(),
    reason: ConsoleReason,
  })
  .transform(({ expiresAt, key, reason, value: text }, context) => {
    const value = overrideValueOf(key, text);
    const end = expiresAt === '' ? null : parseDateTimeInput(expiresAt, formatters.timeZone);
    if (value === undefined) context.addIssue({ code: 'custom', path: ['value'] });
    if (expiresAt !== '' && end === null) context.addIssue({ code: 'custom', path: ['expiresAt'] });
    return value === undefined
      ? z.NEVER
      : { key, body: { reason, value, expiresAt: end?.toISOString() ?? null } };
  });

function Override({ storeId }: { readonly storeId: string }): JSX.Element {
  const t = useTranslations('store');
  const { api } = Route.useRouteContext();
  return (
    <ActionDialog
      label={t('override')}
      title={t('override')}
      description={t('overrideHelp')}
      schema={OverrideForm}
      defaults={{ key: 'products.max', value: '', expiresAt: '', reason: '' }}
      reasoned
      run={({ body, key }) => api.setEntitlementOverride({ params: { storeId, key }, body })}
    >
      <SelectField
        name="key"
        label={t('entitlement')}
        options={ENTITLEMENT_KEYS.map((key) => ({ value: key, label: key }))}
      />
      <TextField name="value" label={t('value')} description={t('valueHelp')} required />
      <TextField name="expiresAt" type="datetime-local" label={t('expiresAt')} />
    </ActionDialog>
  );
}
