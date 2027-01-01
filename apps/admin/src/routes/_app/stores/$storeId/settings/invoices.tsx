import { INVOICE_PREFIX_MAX_LENGTH, INVOICE_TEXT_MAX_LENGTH } from '@sb/contracts';
import { LoadingState, SelectField, Skeleton, TextareaField, TextField } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { type Answer, invoiceSettingsQuery } from '../../../../../api.ts';
import { Section } from '../../../../../catalog/section.tsx';
import { useDescribeError } from '../../../../../errors.ts';
import { SettingsForm } from '../../../../../settings/settings-form.tsx';
import { LoadFailed, SettingsHeader } from '../../../../../settings/settings-page.tsx';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** Settings → Invoices (ORD-006; P6.7.1). */
export const Route = createFileRoute('/_app/stores/$storeId/settings/invoices')({
  component: InvoicesPage,
});

type Settings = Answer<'getInvoiceSettings'>;

const NUMBERINGS = ['order', 'own'] as const satisfies readonly Settings['numbering'][];
const FIELDS = ['prefix', 'taxId', 'footer'] as const;

const valuesOf = ({ numbering, prefix, taxId, footer }: Settings) => ({
  numbering,
  prefix,
  taxId,
  footer,
});

function InvoicesPage(): JSX.Element {
  const t = useTranslations('admin.settings.invoices');
  const tForm = useTranslations('admin.settings.form');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const query = invoiceSettingsQuery(api, store.id);
  const settings = useQuery(query);
  const describeError = useDescribeError('admin.settings.invoices.errors');
  return (
    <RequirePermission store={store} permission="settings:read">
      <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6">
        <SettingsHeader storeId={store.id} title={t('title')} description={t('description')} />
        {settings.isPending ? (
          <LoadingState label={tForm('loading')}>
            <Skeleton className="h-64 w-full" />
          </LoadingState>
        ) : settings.isError ? (
          <LoadFailed
            title={tForm('loadFailed')}
            retryLabel={tForm('retry')}
            error={settings.error}
            retry={() => void settings.refetch()}
          />
        ) : (
          <SettingsForm
            id="invoice-settings"
            store={store}
            settings={settings.data}
            queryKey={query.queryKey}
            valuesOf={valuesOf}
            save={(body, expectedVersion) =>
              api.updateInvoiceSettings({ params: { storeId: store.id }, body, expectedVersion })
            }
            fields={FIELDS}
            describeError={describeError}
          >
            <Section title={t('numbers')}>
              <SelectField
                name="numbering"
                label={t('fields.numbering')}
                description={t('numberingHelp')}
                options={NUMBERINGS.map((value) => ({ value, label: t(`numberings.${value}`) }))}
              />
              <TextField
                name="prefix"
                label={t('fields.prefix')}
                description={t('prefixHelp')}
                maxLength={INVOICE_PREFIX_MAX_LENGTH}
              />
            </Section>
            <Section title={t('contents')}>
              <TextField name="taxId" label={t('fields.taxId')} description={t('taxIdHelp')} />
              <TextareaField
                name="footer"
                label={t('fields.footer')}
                description={t('footerHelp')}
                rows={3}
                maxLength={INVOICE_TEXT_MAX_LENGTH}
              />
            </Section>
          </SettingsForm>
        )}
      </div>
    </RequirePermission>
  );
}
