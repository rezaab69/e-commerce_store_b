import { ApiError } from '@sb/api-client';
import { CHECKOUT_FIELD_RULES, CheckoutSettings } from '@sb/contracts';
import {
  CheckboxField,
  Form,
  LoadingState,
  SaveBar,
  SelectField,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type JSX, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import {
  type Answer,
  checkoutSettingsQuery,
  discountsQuery,
  paymentMethodsQuery,
} from '../../../../../api.ts';
import { Section } from '../../../../../catalog/section.tsx';
import { UnsavedChanges } from '../../../../../components/unsaved-changes.tsx';
import { problemCodeOf, useDescribeError, useDescribeFailure } from '../../../../../errors.ts';
import { LoadFailed, SettingsHeader } from '../../../../../settings/settings-page.tsx';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** Settings → Checkout (CHK-011, P4.7.7). */
export const Route = createFileRoute('/_app/stores/$storeId/settings/checkout')({
  component: CheckoutPage,
});

type Settings = Answer<'getCheckoutSettings'>;
/** The recovery as the form holds it: a select has no numbers and no empty choice. */
type SettingsValues = Omit<Settings, 'version' | 'recovery'> & {
  readonly recovery: {
    readonly enabled: boolean;
    readonly afterHours: string;
    readonly discountCode: string;
  };
};

const CAPTURE_MODES = ['automatic', 'manual'] as const satisfies readonly Settings['captureMode'][];
const RECOVERY_HOURS = [1, 3, 6, 10, 24, 48, 72] as const;
/** No discount code: it has a character none can have. */
const NO_CODE = '(none)';
/** Codes offered to choose from, at most. */
const CODES_LISTED = 100;

const FORM_ID = 'checkout-settings';

const valuesOf = ({
  phone,
  company,
  orderNotes,
  marketingOptIn,
  termsRequired,
  captureMode,
  recovery,
}: Settings): SettingsValues => ({
  phone,
  company,
  orderNotes,
  marketingOptIn,
  termsRequired,
  captureMode,
  recovery: {
    enabled: recovery.enabled,
    afterHours: String(recovery.afterHours),
    discountCode: recovery.discountCode === '' ? NO_CODE : recovery.discountCode,
  },
});

const bodyOf = ({ recovery, ...values }: SettingsValues) => ({
  ...values,
  recovery: {
    enabled: recovery.enabled,
    afterHours: Number(recovery.afterHours),
    discountCode: recovery.discountCode === NO_CODE ? '' : recovery.discountCode,
  },
});

function CheckoutPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="settings:read">
      <CheckoutScreen />
    </RequirePermission>
  );
}

function CheckoutScreen(): JSX.Element {
  const t = useTranslations('admin.settings.checkout');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const settings = useQuery(checkoutSettingsQuery(api, store.id));
  const editable = can(store, 'settings:write');
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6">
      <SettingsHeader
        storeId={store.id}
        title={t('title')}
        description={editable ? t('description') : t('readOnly')}
      />
      {settings.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-32 w-full" />
        </LoadingState>
      ) : settings.isError ? (
        <LoadFailed
          title={t('loadFailed')}
          retryLabel={t('retry')}
          error={settings.error}
          retry={() => void settings.refetch()}
        />
      ) : (
        <SettingsForm settings={settings.data} editable={editable} />
      )}
    </div>
  );
}

function SettingsForm({
  settings,
  editable,
}: {
  readonly settings: Settings;
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.settings.checkout');
  const store = useCurrentStore();
  const { api, queryClient } = Route.useRouteContext();
  const toast = useToast();
  const describeError = useDescribeError('admin.settings.checkout.errors');
  const describeFailure = useDescribeFailure();
  const rules = CHECKOUT_FIELD_RULES.map((rule) => ({ value: rule, label: t(`rules.${rule}`) }));
  const [version, setVersion] = useState(settings.version);
  const form = useForm<SettingsValues>({ defaultValues: valuesOf(settings) });
  const { isDirty } = form.formState;
  const save = useMutation({
    mutationFn: (values: SettingsValues) =>
      api.updateCheckoutSettings({
        params: { storeId: store.id },
        body: bodyOf(values),
        expectedVersion: version,
      }),
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      queryClient.setQueryData(checkoutSettingsQuery(api, store.id).queryKey, saved);
      setVersion(saved.version);
      form.reset(valuesOf(saved));
      toast({ title: t('saved'), tone: 'success' });
      // The store's groups of settings share one version.
      await queryClient.invalidateQueries({
        queryKey: ['stores', store.id, 'settings'],
        predicate: ({ queryKey }) => queryKey[3] !== 'checkout',
      });
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const current = CheckoutSettings.safeParse(error.current);
        // Every choice is on the screen: saving again, at the version there now, resolves it.
        if (current.success) setVersion(current.data.version);
        toast({ title: t('conflictTitle'), description: t('conflictDescription') });
        return;
      }
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <>
      <UnsavedChanges when={isDirty && !save.isPending} />
      <Form
        id={FORM_ID}
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit((body) => {
            save.mutate(body);
          })(event)
        }
      >
        <fieldset disabled={!editable || save.isPending} className="contents">
          <Section title={t('customerInformation')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField name="phone" label={t('fields.phone')} options={rules} />
              <SelectField name="company" label={t('fields.company')} options={rules} />
            </div>
            <CheckboxField
              name="orderNotes"
              label={t('fields.orderNotes')}
              description={t('orderNotesHelp')}
            />
          </Section>
          <Section title={t('consent')}>
            <CheckboxField
              name="marketingOptIn"
              label={t('fields.marketingOptIn')}
              description={t('marketingOptInHelp')}
            />
            <CheckboxField
              name="termsRequired"
              label={t('fields.termsRequired')}
              description={t('termsRequiredHelp')}
            />
          </Section>
          <CaptureSection />
          <RecoverySection settings={settings} />
        </fieldset>
      </Form>
      {editable ? (
        <SaveBar
          visible={isDirty}
          message={t('unsaved')}
          discardLabel={t('discard')}
          saveLabel={t('save')}
          onDiscard={() => {
            form.reset();
          }}
          form={FORM_ID}
          saving={save.isPending}
        />
      ) : null}
    </>
  );
}

/** When the money of a payment is taken (PAY-009); of use only where a payment can be held. */
function CaptureSection(): JSX.Element {
  const t = useTranslations('admin.settings.checkout');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const methods = useQuery(paymentMethodsQuery(api, store.id));
  const holding = (methods.data ?? []).filter(
    ({ canHoldPayments, enabled }) => canHoldPayments && enabled,
  );
  return (
    <Section title={t('capture')}>
      <SelectField
        name="captureMode"
        label={t('fields.captureMode')}
        description={
          methods.data === undefined
            ? t('captureHelp')
            : holding.length === 0
              ? t('captureNobody')
              : t('captureFor', {
                  methods: holding.map(({ displayName }) => displayName).join(', '),
                })
        }
        options={CAPTURE_MODES.map((mode) => ({ value: mode, label: t(`captureModes.${mode}`) }))}
      />
    </Section>
  );
}

/** Whether and when shoppers who left are reminded, and with which discount (CHK-010). */
function RecoverySection({ settings }: { readonly settings: Settings }): JSX.Element {
  const t = useTranslations('admin.settings.checkout');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const discounts = useQuery({
    ...discountsQuery(api, store.id, { limit: CODES_LISTED, state: 'active', automatic: 'false' }),
    enabled: can(store, 'discounts:read'),
  });
  const { afterHours, discountCode } = settings.recovery;
  // What was chosen stays a choice, even a code that has ended since.
  const hours = [...new Set([...RECOVERY_HOURS, afterHours])].sort((a, b) => a - b);
  const codes = new Set([
    ...(discountCode === '' ? [] : [discountCode]),
    ...(discounts.data?.data ?? []).map(({ code }) => code),
  ]);
  return (
    <Section title={t('recovery')}>
      <CheckboxField
        name="recovery.enabled"
        label={t('fields.recoveryEnabled')}
        description={t(
          store.entitlements['checkout.abandoned_recovery']
            ? 'recoveryEnabledHelp'
            : 'recoveryNotInPlan',
        )}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          name="recovery.afterHours"
          label={t('fields.recoveryAfterHours')}
          description={t('recoveryAfterHoursHelp')}
          options={hours.map((count) => ({
            value: String(count),
            label: t('recoveryHours', { hours: count }),
          }))}
        />
        <SelectField
          name="recovery.discountCode"
          label={t('fields.recoveryDiscountCode')}
          description={t('recoveryDiscountCodeHelp')}
          options={[
            { value: NO_CODE, label: t('recoveryNoCode') },
            ...[...codes].map((code) => ({ value: code, label: code })),
          ]}
        />
      </div>
    </Section>
  );
}
