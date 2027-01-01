import { DELIVERY_INSTRUCTIONS_MAX_LENGTH, SHIPPING_NAME_MAX_LENGTH } from '@sb/contracts';
import { regionOptions } from '@sb/core/addresses';
import { countryOptions } from '@sb/i18n';
import { CheckboxField, Form, SelectField, TextareaField, TextField, useToast } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { type JSX, useId, useMemo } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi } from '../api.ts';
import { applyFieldIssues, messageKeyOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import {
  ANY_REGION,
  type DeliveryKind,
  type DeliveryOption,
  type MoneyConventions,
  OPTION_FIELDS,
  optionBody,
  type OptionValues,
  optionValues,
} from './delivery-option-form.ts';
import { AmountField } from '../components/amount-field.tsx';
import { useCurrencyUnit } from '../stores/use-store-formatters.ts';

/** Adds a place of pickup or an area of local delivery, or edits `option`. */
export function DeliveryOptionDialog({
  api,
  storeId,
  kind,
  option,
  storeCountry,
  conventions,
  onSaved,
  onClose,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly kind: DeliveryKind;
  /** `null` for a new one. */
  readonly option: DeliveryOption | null;
  readonly storeCountry: string;
  readonly conventions: MoneyConventions;
  readonly onSaved: () => Promise<unknown>;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.shipping.option');
  const tShipping = useTranslations('admin.settings.shipping');
  const formId = useId();
  const toast = useToast();
  const describeError = useDescribeError('admin.settings.shipping.option.errors');
  const describeFailure = useDescribeFailure();
  const { currency, locale } = conventions;
  const unit = useCurrencyUnit(currency);
  const form = useForm<OptionValues>({
    defaultValues: optionValues(option, storeCountry, conventions),
  });
  const countryCode = useWatch({ control: form.control, name: 'countryCode' });
  const countries = useMemo(() => countryOptions(locale), [locale]);
  const regions = regionOptions(countryCode, locale);
  const save = useMutation({
    mutationFn: ({
      kind: ofKind,
      ...body
    }: Parameters<AdminApi['createDeliveryOption']>[0]['body']) =>
      option === null
        ? api.createDeliveryOption({ params: { storeId }, body: { kind: ofKind, ...body } })
        : api.updateDeliveryOption({
            params: { storeId, deliveryOptionId: option.id },
            body,
          }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await onSaved();
      toast({ title: t('saved'), tone: 'success' });
      onClose();
    },
    onError: (error) => {
      const before = applyFieldIssues(error, form.setError, OPTION_FIELDS);
      if (before.length === 0 && Object.keys(form.formState.errors).length > 0) return;
      form.setError('root', { message: describeFailure(error) });
    },
  });
  const submit = form.handleSubmit((values) => {
    const request = optionBody(kind, values, conventions);
    if (request.ok) {
      save.mutate(request.body);
      return;
    }
    request.issues.forEach(({ path, code }, index) => {
      form.setError(path, { type: code }, { shouldFocus: index === 0 });
    });
  });
  const word = messageKeyOf(kind);
  return (
    <FormDialog
      title={t(`${option === null ? 'add' : 'edit'}.${word}`)}
      description={t(`description.${word}`)}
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
          <TextField
            name="name"
            label={t('fields.name')}
            description={t(`nameHelp.${word}`)}
            maxLength={SHIPPING_NAME_MAX_LENGTH}
          />
          <AmountField
            name="price"
            label={t('fields.price', { currency: unit })}
            description={t('priceHelp')}
          />
          <TextareaField
            name="instructions"
            rows={3}
            label={t('fields.instructions')}
            description={t(`instructionsHelp.${word}`)}
            maxLength={DELIVERY_INSTRUCTIONS_MAX_LENGTH}
          />
          {kind === 'pickup' ? null : (
            <>
              <SelectField name="countryCode" label={t('fields.countryCode')} options={countries} />
              {regions.length === 0 ? null : (
                <SelectField
                  // Another country's list starts without a choice.
                  key={countryCode}
                  name="regionCode"
                  label={t('fields.regionCode')}
                  options={[{ value: ANY_REGION, label: t('anyRegion') }, ...regions]}
                />
              )}
              <TextareaField
                name="cities"
                rows={3}
                label={t('fields.cities')}
                description={t('citiesHelp')}
              />
              <TextareaField
                name="postalPrefixes"
                rows={3}
                label={t('fields.postalPrefixes')}
                description={t('postalPrefixesHelp')}
              />
            </>
          )}
          <AmountField
            name="minOrderAmount"
            label={t('fields.minOrderAmount', { currency: unit })}
            description={t('minOrderHelp')}
          />
          <CheckboxField name="isActive" label={t('fields.isActive')} />
        </fieldset>
      </Form>
    </FormDialog>
  );
}
