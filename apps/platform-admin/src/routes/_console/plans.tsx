import { publishConsolePlan, setPlanVisibility } from '@sb/contracts';
import { isCurrencyCode } from '@sb/core';
import { amountInputOf } from '@sb/i18n';
import { PageHeader, SelectField, TextareaField, TextField } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import type { Answer } from '../../api.ts';
import { ActionDialog } from '../../components/action-dialog.tsx';
import { Moment, State } from '../../components/facts.tsx';
import { Rows } from '../../components/rows.tsx';
import { amountText, minorUnits } from '../../money.ts';
import { useMayCall } from '../../session.ts';

type Plan = Answer<'listConsolePlans'>['data'][number];

export const Route = createFileRoute('/_console/plans')({ component: PlansPage });

const Visibility = setPlanVisibility.body.shape.visibility;

/** Prices as people write them, and what the plan allows as it is stored. */
const PlanForm = z
  .object({
    code: z.string().trim(),
    name: z.string().trim().min(1),
    currency: z.string().trim().toUpperCase(),
    priceMonthly: z.string(),
    priceAnnual: z.string(),
    visibility: Visibility,
    entitlements: z.string(),
  })
  .transform((values, context) => {
    let entitlements: unknown;
    try {
      entitlements = JSON.parse(values.entitlements);
    } catch {
      entitlements = undefined;
    }
    const plan = publishConsolePlan.body.safeParse({
      ...values,
      priceMonthly: minorUnits(values.priceMonthly, values.currency),
      priceAnnual: minorUnits(values.priceAnnual, values.currency),
      entitlements,
    });
    if (plan.success) return plan.data;
    for (const { path } of plan.error.issues) {
      context.addIssue({ code: 'custom', path: path.slice(0, 1) });
    }
    return z.NEVER;
  });

function PlansPage(): JSX.Element {
  const t = useTranslations('plans');
  const { api } = Route.useRouteContext();
  const mayCall = useMayCall();
  const { data } = useSuspenseQuery({
    queryKey: ['plans'],
    queryFn: () => api.listConsolePlans(),
  });
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <Rows
        caption={t('title')}
        empty={t('none')}
        rows={data.data}
        rowKey={({ id }) => id}
        columns={[
          { name: t('name'), cell: ({ name }) => name },
          { name: t('code'), cell: ({ code }) => <code>{code}</code> },
          { name: t('version'), cell: ({ version }) => version },
          {
            name: t('monthly'),
            cell: ({ currency, priceMonthly }) => amountText(priceMonthly, currency),
          },
          {
            name: t('annual'),
            cell: ({ currency, priceAnnual }) => amountText(priceAnnual, currency),
          },
          { name: t('visibility'), cell: ({ visibility }) => <State value={visibility} /> },
          { name: t('published'), cell: ({ createdAt }) => <Moment at={createdAt} /> },
          ...(mayCall(publishConsolePlan)
            ? [
                {
                  name: t('change'),
                  cell: (plan: Plan) => (
                    <span className="flex gap-2">
                      <ActionDialog
                        label={t('setVisibility')}
                        title={t('visibilityTitle', { name: plan.name, version: plan.version })}
                        description={t('visibilityHelp')}
                        schema={setPlanVisibility.body}
                        defaults={{ visibility: plan.visibility }}
                        run={(body) => api.setPlanVisibility({ params: { planId: plan.id }, body })}
                      >
                        <VisibilityField />
                      </ActionDialog>
                      <PublishPlan from={plan} />
                    </span>
                  ),
                },
              ]
            : []),
        ]}
      />
    </>
  );
}

function VisibilityField(): JSX.Element {
  const t = useTranslations('plans');
  return (
    <SelectField
      name="visibility"
      label={t('visibility')}
      options={Visibility.options.map((value) => ({ value, label: t(`visibilities.${value}`) }))}
    />
  );
}

function PublishPlan({ from }: { readonly from: Plan }): JSX.Element {
  const t = useTranslations('plans');
  const { api } = Route.useRouteContext();
  const { currency } = from;
  const typed = (amount: number) =>
    isCurrencyCode(currency) ? amountInputOf(amount, currency, 'en') : '';
  return (
    <ActionDialog
      label={t('publish')}
      title={t('publishTitle', { name: from.name })}
      description={t('publishHelp')}
      schema={PlanForm}
      defaults={{
        code: from.code,
        name: from.name,
        currency,
        priceMonthly: typed(from.priceMonthly),
        priceAnnual: typed(from.priceAnnual),
        visibility: from.visibility,
        entitlements: JSON.stringify(from.entitlements, null, 2),
      }}
      run={(body) => api.publishConsolePlan({ body })}
    >
      <TextField name="code" label={t('code')} description={t('codeHelp')} required />
      <TextField name="name" label={t('name')} required />
      <TextField name="currency" label={t('currency')} maxLength={3} required />
      <TextField name="priceMonthly" label={t('monthly')} inputMode="decimal" required />
      <TextField name="priceAnnual" label={t('annual')} inputMode="decimal" required />
      <VisibilityField />
      <TextareaField
        name="entitlements"
        label={t('entitlements')}
        rows={10}
        className="font-mono text-sm"
        spellCheck={false}
        required
      />
    </ActionDialog>
  );
}
