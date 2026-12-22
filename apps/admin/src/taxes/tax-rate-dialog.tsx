import { ApiError } from '@sb/api-client';
import { regionOptions } from '@sb/core/addresses';
import { countryOptions } from '@sb/i18n';
import { Form, SelectField, TextField, useToast } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { type JSX, useId, useMemo } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';

import type { AdminApi } from '../api.ts';
import { useDescribeError, useDescribeFailure } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import {
  type TaxRate,
  taxFieldOf,
  taxRateBody,
  type TaxRateValues,
  taxRateValues,
  WHOLE_COUNTRY,
} from './tax-rate-form.ts';

/** Adds a tax rate, or edits `rate`. */
export function TaxRateDialog({
  api,
  storeId,
  rate,
  storeCountry,
  onSaved,
  onClose,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  /** `null` for a new rate. */
  readonly rate: TaxRate | null;
  /** Where a new rate starts. */
  readonly storeCountry: string;
  readonly onSaved: () => Promise<unknown>;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.taxes.rate');
  const tTaxes = useTranslations('admin.settings.taxes');
  const locale = useLocale();
  const formId = useId();
  const toast = useToast();
  const describeError = useDescribeError('admin.settings.taxes.rate.errors');
  const describeFailure = useDescribeFailure();
  const countries = useMemo(() => countryOptions(locale), [locale]);
  const form = useForm<TaxRateValues>({
    defaultValues: taxRateValues(rate, storeCountry, locale),
  });
  const countryCode = useWatch({ control: form.control, name: 'countryCode' });
  const regions = regionOptions(countryCode, locale);
  const save = useMutation({
    mutationFn: (body: Parameters<AdminApi['createTaxRate']>[0]['body']) =>
      rate === null
        ? api.createTaxRate({ params: { storeId }, body })
        : api.updateTaxRate({ params: { storeId, taxRateId: rate.id }, body }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await onSaved();
      toast({ title: t('saved'), tone: 'success' });
      onClose();
    },
    onError: (error) => {
      const issues = error instanceof ApiError ? (error.problem?.errors ?? []) : [];
      for (const { path, code } of issues) form.setError(taxFieldOf(path), { type: code });
      if (issues.length === 0) form.setError('root', { message: describeFailure(error) });
    },
  });
  const submit = form.handleSubmit((values) => {
    const request = taxRateBody(values, locale);
    if (request.ok) {
      save.mutate(request.body);
      return;
    }
    request.issues.forEach(({ path, code }, index) => {
      form.setError(path, { type: code }, { shouldFocus: index === 0 });
    });
  });
  return (
    <FormDialog
      title={rate === null ? t('addTitle') : t('editTitle')}
      description={t('description')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={save.isPending}
      saveLabel={t('save')}
      cancelLabel={tTaxes('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) => void submit(event)}
      >
        <fieldset disabled={save.isPending} className="contents">
          <SelectField
            name="countryCode"
            label={t('fields.countryCode')}
            options={countries}
            placeholder={t('chooseCountry')}
          />
          {regions.length === 0 ? null : (
            <SelectField
              key={countryCode}
              name="regionCode"
              label={t('fields.regionCode')}
              options={[{ value: WHOLE_COUNTRY, label: tTaxes('wholeCountry') }, ...regions]}
            />
          )}
          <TextField name="name" label={t('fields.name')} description={t('nameHelp')} />
          <TextField name="percent" inputMode="decimal" label={t('fields.percent')} />
        </fieldset>
      </Form>
    </FormDialog>
  );
}
