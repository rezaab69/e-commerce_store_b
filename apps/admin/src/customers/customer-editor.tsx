// A customer's page (CUS-001, CUS-003; P4.3.6): contact details, the merchant's note and tags,
// consent to marketing with its time and source, addresses, and turning the account off. A new
// customer has the same form; addresses follow once the customer exists.
import { ApiError } from '@sb/api-client';
import { Customer as CustomerSchema } from '@sb/contracts';
import { isCurrencyCode, money } from '@sb/core';
import {
  Badge,
  Banner,
  Button,
  CheckboxField,
  ConfirmDialog,
  Form,
  PageHeader,
  SaveBar,
  TextareaField,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ChevronLeftIcon } from 'lucide-react';
import { type JSX, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import { type AdminApi, type Customer, customerQuery, type MeStore } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import { messageKeyOf, problemCodeOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { MetafieldsSection } from '../metafields/metafields-section.tsx';
import { can } from '../shell/navigation.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';
import { CustomerAddresses } from './customer-addresses.tsx';
import { CustomerTimeline } from './customer-timeline.tsx';
import { PersonalDataSection } from './personal-data.tsx';
import {
  customerBody,
  customerFieldOf,
  customerName,
  type CustomerValues,
  customerValues,
} from './customer-form.ts';

const FORM_ID = 'customer-editor';

/** The queries that show customers: their lists, and the one that was saved. */
function useCustomerSaved(api: AdminApi, storeId: string): (saved: Customer) => Promise<void> {
  const queryClient = useQueryClient();
  return async (saved) => {
    queryClient.setQueryData(customerQuery(api, storeId, saved.id).queryKey, saved);
    await queryClient.invalidateQueries({ queryKey: ['stores', storeId, 'customers', 'list'] });
  };
}

export function CustomerEditor({
  api,
  store,
  customer,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  /** `null` for a new customer. */
  readonly customer: Customer | null;
}): JSX.Element {
  const t = useTranslations('admin.customers.editor');
  const toast = useToast();
  const navigate = useNavigate();
  const describeError = useDescribeError('admin.customers.editor.errors');
  const describeFailure = useDescribeFailure();
  const customerSaved = useCustomerSaved(api, store.id);
  const editable = can(store, 'customers:write');
  // The version the form's values were read at; a conflict moves it to the current one.
  const [version, setVersion] = useState(customer?.version ?? 0);
  const [conflict, setConflict] = useState<Customer | null>(null);
  const form = useForm<CustomerValues>({ defaultValues: customerValues(customer) });
  const { isDirty } = form.formState;

  const save = useMutation({
    mutationFn: ({
      values,
      expectedVersion,
    }: {
      values: CustomerValues;
      expectedVersion: number;
    }) => {
      const request = customerBody(values);
      if (!request.ok) throw new Error('The form was checked before saving');
      const params = { storeId: store.id };
      return customer === null
        ? api.createCustomer({ params, body: request.body })
        : api.updateCustomer({
            params: { ...params, customerId: customer.id },
            body: request.body,
            expectedVersion,
          });
    },
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      setConflict(null);
      setVersion(saved.version);
      await customerSaved(saved);
      toast({ title: customer === null ? t('created') : t('saved'), tone: 'success' });
      form.reset(customerValues(saved));
      if (customer === null) {
        void navigate({
          // Leaving is what was asked for: the customer was saved.
          ignoreBlocker: true,
          to: '/stores/$storeId/customers/$customerId',
          params: { storeId: store.id, customerId: saved.id },
          replace: true,
        });
      }
    },
    onError: (error) => {
      const code = problemCodeOf(error);
      if (code === 'version_conflict' && error instanceof ApiError) {
        const current = CustomerSchema.safeParse(error.current);
        if (current.success) {
          setConflict(current.data);
          return;
        }
      }
      if (code === 'conflict') {
        form.setError('email', { type: 'taken' }, { shouldFocus: true });
        return;
      }
      if (error instanceof ApiError && error.problem !== null && error.problem.errors.length > 0) {
        const placed = error.problem.errors.flatMap((issue) => {
          const field = customerFieldOf(issue.path);
          return field === null ? [] : [{ field, issue }];
        });
        placed.forEach(({ field, issue }, index) => {
          form.setError(
            field,
            { type: issue.code, message: issue.message, types: { server: true } },
            { shouldFocus: index === 0 },
          );
        });
        if (placed.length === error.problem.errors.length) return;
      }
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  const submit = (expectedVersion: number) =>
    form.handleSubmit((values) => {
      const request = customerBody(values);
      if (!request.ok) {
        request.issues.forEach(({ path, code }, index) => {
          form.setError(path, { type: code }, { shouldFocus: index === 0 });
        });
        return;
      }
      save.mutate({ values, expectedVersion });
    });

  return (
    <div className="flex flex-col gap-6 pb-24">
      <UnsavedChanges when={isDirty && !save.isPending && !save.isSuccess} />
      <PageHeader
        title={customer === null ? t('newTitle') : customerName(customer)}
        back={
          <Link
            to="/stores/$storeId/customers"
            params={{ storeId: store.id }}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {t('back')}
          </Link>
        }
      />
      {conflict === null ? null : (
        <Banner
          tone="warning"
          title={t('conflictTitle')}
          description={t('conflictDescription')}
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setVersion(conflict.version);
                  form.reset(customerValues(conflict));
                  setConflict(null);
                  void customerSaved(conflict);
                }}
              >
                {t('conflictReload')}
              </Button>
              <Button
                onClick={() => {
                  setVersion(conflict.version);
                  setConflict(null);
                  void submit(conflict.version)();
                }}
              >
                {t('conflictOverwrite')}
              </Button>
            </div>
          }
        />
      )}
      {editable ? null : <Banner title={t('readOnly')} />}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Form
            id={FORM_ID}
            form={form}
            describeError={describeError}
            className="gap-6"
            onSubmit={(event) => void submit(version)(event)}
          >
            <fieldset disabled={!editable || save.isPending} className="contents">
              <Section title={t('contact')}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField name="firstName" label={t('fields.firstName')} autoComplete="off" />
                  <TextField name="lastName" label={t('fields.lastName')} autoComplete="off" />
                </div>
                <TextField
                  name="email"
                  type="email"
                  label={t('fields.email')}
                  autoComplete="off"
                  {...(customer?.state === 'registered' ? { description: t('emailHelp') } : {})}
                />
                <TextField name="phone" type="tel" label={t('fields.phone')} autoComplete="off" />
                <CheckboxField
                  name="acceptsMarketing"
                  label={t('fields.acceptsMarketing')}
                  description={
                    customer === null ? t('marketingHelp') : <ConsentRecord customer={customer} />
                  }
                />
              </Section>
              <Section title={t('internal')} description={t('internalDescription')}>
                <TextareaField name="note" label={t('fields.note')} rows={3} />
                <TextField
                  name="tags"
                  label={t('fields.tags')}
                  description={t('tagsHelp')}
                  autoComplete="off"
                />
              </Section>
            </fieldset>
          </Form>
          {customer === null ? (
            <p className="text-sm text-fg-muted">{t('addressesAfterCreate')}</p>
          ) : (
            <>
              <CustomerAddresses api={api} store={store} customer={customer} editable={editable} />
              <MetafieldsSection
                api={api}
                store={store}
                ownerType="customer"
                ownerId={customer.id}
              />
              <CustomerTimeline
                api={api}
                store={store}
                customerId={customer.id}
                version={version}
              />
            </>
          )}
        </div>
        {customer === null ? null : (
          <div className="flex flex-col gap-6">
            <AccountSection
              api={api}
              store={store}
              customer={customer}
              // Turning an account off saves the customer: not over a form somebody is filling in.
              editable={editable && !isDirty}
              onSaved={async (saved) => {
                setVersion(saved.version);
                await customerSaved(saved);
              }}
            />
            <PersonalDataSection api={api} store={store} customer={customer} />
          </div>
        )}
      </div>
      {editable ? (
        <SaveBar
          visible={isDirty || customer === null}
          message={customer === null ? t('unsavedNew') : t('unsaved')}
          discardLabel={t('discard')}
          saveLabel={customer === null ? t('create') : t('save')}
          onDiscard={() => {
            form.reset();
            if (customer === null) {
              void navigate({
                to: '/stores/$storeId/customers',
                params: { storeId: store.id },
                ignoreBlocker: true,
              });
            }
          }}
          form={FORM_ID}
          saving={save.isPending}
        />
      ) : null}
    </div>
  );
}

/** When the customer agreed or withdrew, and where (CUS-003). */
function ConsentRecord({ customer }: { readonly customer: Customer }): JSX.Element {
  const t = useTranslations('admin.customers.editor');
  const formatters = useStoreFormatters();
  const { accepted, changedAt, source } = customer.marketing;
  if (changedAt === null || source === null) return <>{t('consentNever')}</>;
  const values = {
    date: formatters.date(new Date(changedAt)),
    source: t(`sources.${messageKeyOf(source)}`),
  };
  return <>{accepted ? t('consentGiven', values) : t('consentWithdrawn', values)}</>;
}

/** The customer's account and orders so far, and turning the account off and on. */
function AccountSection({
  api,
  store,
  customer,
  editable,
  onSaved,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly customer: Customer;
  readonly editable: boolean;
  readonly onSaved: (saved: Customer) => Promise<void>;
}): JSX.Element {
  const t = useTranslations('admin.customers.editor');
  const tCustomers = useTranslations('admin.customers');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const formatters = useStoreFormatters();
  const describeFailure = useDescribeFailure();
  const [asking, setAsking] = useState(false);
  const disabled = customer.state === 'disabled';
  const change = useMutation({
    mutationFn: () =>
      api.updateCustomer({
        params: { storeId: store.id, customerId: customer.id },
        body: { disabled: !disabled },
        expectedVersion: customer.version,
      }),
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      setAsking(false);
      await onSaved(saved);
      toast({ title: disabled ? t('accountEnabled') : t('accountDisabled'), tone: 'success' });
    },
    onError: (error) => {
      setAsking(false);
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const { amount, currency } = customer.totalSpent;
  return (
    <Section title={t('account')}>
      <div>
        <Badge tone={disabled ? 'danger' : customer.state === 'registered' ? 'success' : 'neutral'}>
          {tCustomers(`states.${customer.state}`)}
        </Badge>
      </div>
      <p className="text-sm text-fg-muted">{t(`stateHelp.${customer.state}`)}</p>
      <dl className="grid gap-3 text-sm">
        <Fact label={t('customerSince')} value={formatters.date(new Date(customer.createdAt))} />
        <Fact label={t('orders')} value={formatters.number(customer.ordersCount)} />
        {isCurrencyCode(currency) ? (
          <Fact label={t('totalSpent')} value={formatters.money(money(amount, currency))} />
        ) : null}
      </dl>
      {customer.ordersCount > 0 && can(store, 'orders:read') ? (
        <Link
          to="/stores/$storeId/orders"
          params={{ storeId: store.id }}
          search={{ customer: customer.id, status: 'all' }}
          className="text-sm underline"
        >
          {t('viewOrders')}
        </Link>
      ) : null}
      {can(store, 'customers:write') ? (
        <Button
          variant="secondary"
          disabled={!editable || change.isPending}
          onClick={() => {
            if (disabled) change.mutate();
            else setAsking(true);
          }}
        >
          {disabled ? t('enable') : t('disable')}
        </Button>
      ) : null}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('disableTitle', { name: customerName(customer) })}
        description={t('disableDescription')}
        confirmLabel={t('disableConfirm')}
        cancelLabel={t('cancel')}
        closeLabel={tDialog('close')}
        pending={change.isPending}
        onConfirm={() => {
          change.mutate();
        }}
      />
    </Section>
  );
}

function Fact({ label, value }: { readonly label: string; readonly value: string }): JSX.Element {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}
