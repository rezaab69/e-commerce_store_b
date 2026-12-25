import { omit } from '@sb/core';
import { countryOptions } from '@sb/i18n';
import { Form, SelectField, TextField } from '@sb/ui';
import { type JSX, useId, useMemo } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';

import { AddressFields } from '../../customers/address-fields.tsx';
import {
  type AddressBody,
  type AddressInput,
  addressResolver,
  addressValues,
} from '../../customers/customer-form.ts';
import { useDescribeError } from '../../errors.ts';
import { FormDialog } from '../../settings/settings-page.tsx';
import type { DraftAddress } from './draft-form.ts';

/** The address a draft order goes to; it is saved with the draft. */
export function DraftAddressDialog({
  address,
  storeCountry,
  onDone,
  onClose,
}: {
  readonly address: DraftAddress | null;
  readonly storeCountry: string;
  readonly onDone: (address: DraftAddress) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.customers.addresses');
  const tDraft = useTranslations('admin.draftOrders.editor');
  const locale = useLocale();
  const formId = useId();
  const describeError = useDescribeError('admin.customers.addresses.errors');
  const countries = useMemo(() => countryOptions(locale), [locale]);
  const form = useForm<AddressInput, unknown, AddressBody>({
    resolver: addressResolver,
    defaultValues: { ...addressValues(null, storeCountry), ...address },
  });
  const countryCode = useWatch({ control: form.control, name: 'countryCode' });
  return (
    <FormDialog
      title={tDraft('addressTitle')}
      description={tDraft('addressDescription')}
      error={undefined}
      formId={formId}
      saving={false}
      saveLabel={tDraft('useAddress')}
      cancelLabel={t('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) => {
          // The dialog is inside the page's own form as React sees it.
          event.stopPropagation();
          void form.handleSubmit((address) => {
            onDone(omit(address, ['isDefault', 'phone']));
          })(event);
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="firstName" label={t('fields.firstName')} autoComplete="off" />
          <TextField name="lastName" label={t('fields.lastName')} autoComplete="off" />
        </div>
        <TextField name="company" label={t('fields.company')} autoComplete="off" />
        <SelectField
          name="countryCode"
          label={t('fields.countryCode')}
          options={countries}
          placeholder={t('chooseCountry')}
        />
        <AddressFields countryCode={countryCode} />
      </Form>
    </FormDialog>
  );
}
