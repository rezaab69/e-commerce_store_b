import { FeatureFlagKey, setConsoleFlag } from '@sb/contracts';
import { Badge, CheckboxField, PageHeader, TextareaField, TextField } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import type { Answer } from '../../api.ts';
import { ActionDialog } from '../../components/action-dialog.tsx';
import { Moment } from '../../components/facts.tsx';
import { Rows } from '../../components/rows.tsx';

type Flag = Answer<'listConsoleFlags'>['data'][number];

export const Route = createFileRoute('/_console/flags')({ component: FlagsPage });

/** Who a flag is on for, as the form has it. */
const FlagForm = z
  .object({
    key: FeatureFlagKey,
    description: setConsoleFlag.body.shape.description,
    enabled: z.boolean(),
    everybody: z.boolean(),
    staff: z.boolean(),
    percentage: z
      .string()
      .trim()
      .regex(/^(?:|\d{1,2}|100)$/),
    stores: z.string().transform((text) => text.split(/[\s,]+/).filter((id) => id !== '')),
  })
  .transform(({ description, enabled, everybody, key, percentage, staff, stores }) => ({
    key,
    body: {
      description,
      enabled,
      rules: everybody
        ? null
        : {
            staff,
            ...(stores.length === 0 ? {} : { stores }),
            ...(percentage === '' ? {} : { percentage: Number(percentage) }),
          },
    },
  }));

function FlagsPage(): JSX.Element {
  const t = useTranslations('flags');
  const { api } = Route.useRouteContext();
  const { data } = useSuspenseQuery({
    queryKey: ['flags'],
    queryFn: () => api.listConsoleFlags(),
  });
  const audience = ({ enabled, isBroken, rules }: Flag): string => {
    if (isBroken) return t('broken');
    if (!enabled) return t('nobody');
    if (rules === null) return t('everybody');
    return [
      ...(rules.staff === true ? [t('staff')] : []),
      ...(rules.stores === undefined ? [] : [t('storeCount', { count: rules.stores.length })]),
      ...(rules.percentage === undefined ? [] : [t('share', { percent: rules.percentage })]),
    ].join(', ');
  };
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} actions={<EditFlag />} />
      <Rows
        caption={t('title')}
        empty={t('none')}
        rows={data.data}
        rowKey={({ key }) => key}
        columns={[
          { name: t('key'), cell: ({ key }) => <code>{key}</code> },
          { name: t('what'), cell: ({ description }) => description },
          {
            name: t('state'),
            cell: ({ enabled }) => (
              <Badge tone={enabled ? 'success' : 'neutral'}>{t(enabled ? 'on' : 'off')}</Badge>
            ),
          },
          { name: t('audience'), cell: audience },
          { name: t('changed'), cell: ({ updatedAt }) => <Moment at={updatedAt} /> },
          {
            name: t('change'),
            cell: (flag) => (
              <span className="flex gap-2">
                <EditFlag flag={flag} />
                <ActionDialog
                  label={t('remove')}
                  title={t('removeTitle', { key: flag.key })}
                  description={t('removeHelp')}
                  tone="danger"
                  schema={z.object({})}
                  defaults={{}}
                  run={() => api.removeConsoleFlag({ params: { key: flag.key } })}
                />
              </span>
            ),
          },
        ]}
      />
    </>
  );
}

function EditFlag({ flag }: { readonly flag?: Flag }): JSX.Element {
  const t = useTranslations('flags');
  const { api } = Route.useRouteContext();
  const rules = flag?.rules ?? null;
  return (
    <ActionDialog
      label={t(flag === undefined ? 'create' : 'edit')}
      title={flag === undefined ? t('create') : t('editTitle', { key: flag.key })}
      description={t('editHelp')}
      schema={FlagForm}
      defaults={{
        key: flag?.key ?? '',
        description: flag?.description ?? '',
        enabled: flag?.enabled ?? false,
        everybody: flag !== undefined && rules === null,
        staff: rules?.staff ?? flag === undefined,
        percentage: rules?.percentage === undefined ? '' : String(rules.percentage),
        stores: (rules?.stores ?? []).join('\n'),
      }}
      run={({ body, key }) => api.setConsoleFlag({ params: { key }, body })}
    >
      {flag === undefined ? (
        <TextField name="key" label={t('key')} description={t('keyHelp')} required />
      ) : null}
      <TextField name="description" label={t('what')} required />
      <CheckboxField name="enabled" label={t('enabled')} />
      <CheckboxField name="everybody" label={t('forEverybody')} description={t('rulesHelp')} />
      <CheckboxField name="staff" label={t('forStaff')} />
      <TextField name="percentage" inputMode="numeric" label={t('forShare')} />
      <TextareaField name="stores" rows={3} label={t('forStores')} />
    </ActionDialog>
  );
}
