import { SHIPPING_RATE_KINDS } from '@sb/contracts';
import { CheckboxField, Form, SelectField, TextField, useToast } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { type JSX, useId } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi } from '../api.ts';
import type { Units } from '../catalog/product-form.ts';
import { applyFieldIssues, messageKeyOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import {
  RATE_FIELDS,
  rateBody,
  type RateValues,
  rateValues,
  type ShippingRate,
  type ShippingZone,
} from './rate-form.ts';
import { AmountField, DecimalField } from '../components/amount-field.tsx';
import { useCurrencyUnit } from '../stores/use-store-formatters.ts';

/** Adds a rate to the zone, or edits `rate`. */
export function RateDialog({
  api,
  storeId,
  zone,
  rate,
  conventions,
  onSaved,
  onClose,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly zone: ShippingZone;
  /** `null` for a new rate. */
  readonly rate: ShippingRate | null;
  readonly conventions: Units;
  readonly onSaved: () => Promise<unknown>;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.shipping.rate');
  const tShipping = useTranslations('admin.settings.shipping');
  const formId = useId();
  const toast = useToast();
  const describeError = useDescribeError('admin.settings.shipping.rate.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<RateValues>({ defaultValues: rateValues(rate, conventions) });
  const kind = useWatch({ control: form.control, name: 'kind' });
  const ValueField = kind === 'price_based' ? AmountField : DecimalField;
  const save = useMutation({
    mutationFn: (body: Parameters<AdminApi['createShippingRate']>[0]['body']) =>
      rate === null
        ? api.createShippingRate({ params: { storeId, shippingZoneId: zone.id }, body })
        : api.updateShippingRate({ params: { storeId, shippingRateId: rate.id }, body }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await onSaved();
      toast({ title: t('saved'), tone: 'success' });
      onClose();
    },
    onError: (error) => {
      const before = applyFieldIssues(error, form.setError, RATE_FIELDS);
      if (before.length === 0 && Object.keys(form.formState.errors).length > 0) return;
      form.setError('root', { message: describeFailure(error) });
    },
  });
  const submit = form.handleSubmit((values) => {
    const request = rateBody(values, conventions);
    if (request.ok) {
      save.mutate(request.body);
      return;
    }
    request.issues.forEach(({ path, code }, index) => {
      form.setError(path, { type: code }, { shouldFocus: index === 0 });
    });
  });
  const currency = { currency: useCurrencyUnit(conventions.currency) };
  const unit = { unit: conventions.weightUnit };
  return (
    <FormDialog
      title={rate === null ? t('addTitle') : t('editTitle')}
      description={t('description', { zone: zone.name })}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={save.isPending}
      saveLabel={t('save')}
      cancelLabel={tShipping('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) => void submit(event)}
      >
        <fieldset disabled={save.isPending} className="contents">
          <TextField name="name" label={t('fields.name')} description={t('nameHelp')} />
          <AmountField
            name="price"
            label={t('fields.price', currency)}
            description={t('priceHelp')}
          />
          <SelectField
            name="kind"
            label={t('fields.kind')}
            options={SHIPPING_RATE_KINDS.map((value) => ({
              value,
              label: t(`kinds.${messageKeyOf(value)}`),
            }))}
          />
          {kind === 'flat' ? null : (
            <div className="grid gap-4 sm:grid-cols-2">
              <ValueField
                name="minValue"
                label={
                  kind === 'price_based'
                    ? t('fields.minAmount', currency)
                    : t('fields.minWeight', unit)
                }
              />
              <ValueField
                name="maxValue"
                label={
                  kind === 'price_based'
                    ? t('fields.maxAmount', currency)
                    : t('fields.maxWeight', unit)
                }
                description={t('maxHelp')}
              />
            </div>
          )}
          <TextField
            name="deliveryEstimate"
            label={t('fields.deliveryEstimate')}
            description={t('estimateHelp')}
          />
          <CheckboxField name="isActive" label={t('fields.isActive')} />
        </fieldset>
      </Form>
    </FormDialog>
  );
}
