import { ApiError } from '@sb/api-client';
import {
  Banner,
  CheckboxField,
  type DescribeError,
  Form,
  SelectField,
  TextareaField,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { type JSX, useId } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi } from '../api.ts';
import { useDescribeError, useDescribeFailure } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import {
  createBody,
  hasSharedAccount,
  isGateway,
  paymentFieldOf,
  type PaymentMethod,
  paymentMethodIssues,
  type PaymentMethodValues,
  paymentMethodValues,
  type PaymentMode,
  PROVIDER_KEY,
  type ProviderName,
  updateBody,
} from './payment-method-form.ts';

/** Adds a payment method of `provider`, or edits `method`. */
export function PaymentMethodDialog({
  api,
  storeId,
  provider,
  method,
  freeModes,
  onSaved,
  onClose,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly provider: ProviderName;
  /** `null` for a new method. */
  readonly method: PaymentMethod | null;
  /** The modes a new account can have: those the store has no account in. */
  readonly freeModes: readonly PaymentMode[];
  readonly onSaved: () => Promise<unknown>;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.payments.method');
  const tPayments = useTranslations('admin.settings.payments');
  const formId = useId();
  const toast = useToast();
  const describeOther = useDescribeError('admin.settings.payments.method.errors');
  const describeFailure = useDescribeFailure();
  const gateway = isGateway(provider);
  /** What an ID looks like is the provider's. */
  const describeError: DescribeError = (field, error) =>
    field === 'merchantId' && isGateway(provider)
      ? t(`merchantIdErrors.${provider}`)
      : describeOther(field, error);
  const form = useForm<PaymentMethodValues>({
    defaultValues: paymentMethodValues(method, {
      displayName: t(`suggested.${PROVIDER_KEY[provider]}`),
      mode: freeModes[0] ?? 'test',
    }),
  });
  const mode = useWatch({ control: form.control, name: 'mode' });
  const save = useMutation({
    mutationFn: (values: PaymentMethodValues) =>
      method === null
        ? api.createPaymentProvider({ params: { storeId }, body: createBody(provider, values) })
        : api.updatePaymentProvider({
            params: { storeId, paymentProviderId: method.id },
            body: updateBody(provider, values),
          }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await onSaved();
      toast({ title: t('saved'), tone: 'success' });
      onClose();
    },
    onError: (error) => {
      const issues = error instanceof ApiError ? (error.problem?.errors ?? []) : [];
      let shown = false;
      for (const { path, code } of issues) {
        const field = paymentFieldOf(path);
        if (field === null) continue;
        form.setError(field, { type: code });
        shown = true;
      }
      if (!shown) form.setError('root', { message: describeFailure(error) });
    },
  });
  const submit = form.handleSubmit((values) => {
    const issues = paymentMethodIssues(provider, values, method === null);
    issues.forEach(({ path, code }, index) => {
      form.setError(path, { type: code }, { shouldFocus: index === 0 });
    });
    if (issues.length === 0) save.mutate(values);
  });
  const name = tPayments(`providers.${PROVIDER_KEY[provider]}`);
  const hint = method?.credentialsHint ?? null;
  return (
    <FormDialog
      title={method === null ? t('addTitle', { name }) : t('editTitle', { name })}
      description={t(`descriptions.${PROVIDER_KEY[provider]}`)}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={save.isPending}
      saveLabel={t('save')}
      cancelLabel={tPayments('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) => void submit(event)}
      >
        <fieldset disabled={save.isPending} className="contents">
          {gateway && method === null ? (
            <SelectField
              name="mode"
              label={t('fields.mode')}
              options={freeModes.map((value) => ({ value, label: tPayments(`modes.${value}`) }))}
            />
          ) : null}
          {gateway && mode === 'test' ? (
            <Banner
              tone="info"
              title={t('testTitle')}
              description={t(`testDescriptions.${provider}`)}
            />
          ) : null}
          <TextField
            name="displayName"
            label={t('fields.displayName')}
            description={t('displayNameHelp')}
          />
          {gateway && hasSharedAccount(provider, mode) ? null : gateway ? (
            <TextField
              name="merchantId"
              label={t('fields.merchantId')}
              description={
                hint === null ? t(`merchantIdHelps.${provider}`) : t('merchantIdKeep', { hint })
              }
              autoComplete="off"
              spellCheck={false}
              dir="ltr"
            />
          ) : (
            <TextareaField
              name="instructions"
              label={t('fields.instructions')}
              description={t('instructionsHelp')}
              rows={5}
            />
          )}
          <CheckboxField
            name="enabled"
            label={t('fields.enabled')}
            {...(gateway ? { description: t('enabledHelp') } : {})}
          />
        </fieldset>
      </Form>
    </FormDialog>
  );
}
