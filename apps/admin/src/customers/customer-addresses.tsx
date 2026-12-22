// A customer's addresses in the admin (CUS-001; P4.3.6): each is saved on its own, apart from the
// customer's form, as the API keeps them.
import { zodResolver } from '@hookform/resolvers/zod';
import { CUSTOMER_ADDRESSES_MAX } from '@sb/contracts';
import { countryOptions } from '@sb/i18n';
import {
  Badge,
  Banner,
  Button,
  CheckboxField,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Form,
  SelectField,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type JSX, useId, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';

import { type AdminApi, type Customer, customerQuery, type MeStore } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import {
  applyFieldIssues,
  problemCodeOf,
  useDescribeError,
  useDescribeFailure,
} from '../errors.ts';
import { useStoreDetails } from '../stores/use-store-formatters.ts';
import {
  ADDRESS_FIELDS,
  type AddressBody,
  type AddressInput,
  addressSchema,
  addressValues,
  type CustomerAddress,
  customerName,
} from './customer-form.ts';

interface AddressesProps {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly customer: Customer;
  readonly editable: boolean;
}

export function CustomerAddresses({ api, store, customer, editable }: AddressesProps): JSX.Element {
  const t = useTranslations('admin.customers.addresses');
  const locale = useLocale();
  const countries = useMemo(
    () => new Map(countryOptions(locale).map(({ value, label }) => [value, label])),
    [locale],
  );
  /** The address being edited, `new` for one being added. */
  const [editing, setEditing] = useState<CustomerAddress | 'new' | null>(null);
  const [deleting, setDeleting] = useState<CustomerAddress | null>(null);
  const full = customer.addresses.length >= CUSTOMER_ADDRESSES_MAX;
  return (
    <Section
      title={t('title')}
      actions={
        editable ? (
          <Button
            variant="secondary"
            disabled={full}
            onClick={() => {
              setEditing('new');
            }}
          >
            {t('add')}
          </Button>
        ) : null
      }
    >
      {full ? <p className="text-sm text-fg-muted">{t('full')}</p> : null}
      {customer.addresses.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('empty')}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {customer.addresses.map((address) => (
            <li
              key={address.id}
              className="flex flex-col items-start gap-2 rounded-md border border-border p-3 text-sm"
            >
              {address.isDefault ? <Badge>{t('default')}</Badge> : null}
              <address className="wrap-break-word whitespace-pre-line not-italic">
                {linesOf(address, countries).join('\n')}
              </address>
              {editable ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    aria-label={t('editNamed', { address: address.address1 })}
                    onClick={() => {
                      setEditing(address);
                    }}
                  >
                    {t('edit')}
                  </Button>
                  <Button
                    variant="secondary"
                    aria-label={t('deleteNamed', { address: address.address1 })}
                    onClick={() => {
                      setDeleting(address);
                    }}
                  >
                    {t('delete')}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {editing === null ? null : (
        <AddressDialog
          api={api}
          store={store}
          customer={customer}
          address={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      <DeleteAddress
        api={api}
        store={store}
        customer={customer}
        address={deleting}
        onClose={() => {
          setDeleting(null);
        }}
      />
    </Section>
  );
}

function linesOf(address: CustomerAddress, countries: ReadonlyMap<string, string>): string[] {
  return [
    `${address.firstName} ${address.lastName}`,
    address.company,
    address.address1,
    address.address2,
    [address.postalCode, address.city, address.regionCode].filter((part) => part !== '').join(' '),
    countries.get(address.countryCode) ?? address.countryCode,
    address.phone,
  ].filter((line) => line.trim() !== '');
}

/** Reads the customer again: another address may have become the default. */
function useAddressesChanged(api: AdminApi, storeId: string, customerId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: customerQuery(api, storeId, customerId).queryKey });
}

function AddressDialog({
  api,
  store,
  customer,
  address,
  onClose,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly customer: Customer;
  /** `null` for a new address. */
  readonly address: CustomerAddress | null;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.customers.addresses');
  const tDialog = useTranslations('ui.dialog');
  const locale = useLocale();
  const formId = useId();
  const toast = useToast();
  const describeError = useDescribeError('admin.customers.addresses.errors');
  const describeFailure = useDescribeFailure();
  const changed = useAddressesChanged(api, store.id, customer.id);
  const countries = useMemo(() => countryOptions(locale), [locale]);
  const storeCountry = useStoreDetails().data?.countryCode ?? '';
  const form = useForm<AddressInput, unknown, AddressBody>({
    resolver: zodResolver(addressSchema),
    defaultValues: addressValues(address, storeCountry),
  });
  const save = useMutation({
    mutationFn: ({ isDefault, ...fields }: AddressBody) => {
      const params = { storeId: store.id, customerId: customer.id };
      return address === null
        ? api.createCustomerAddress({ params, body: { ...fields, isDefault } })
        : api.updateCustomerAddress({
            params: { ...params, addressId: address.id },
            body: { ...fields, ...(isDefault ? { isDefault } : {}) },
          });
    },
    meta: { failures: 'local' },
    onSuccess: async () => {
      await changed();
      toast({ title: t('saved'), tone: 'success' });
      onClose();
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'validation_error') {
        const rest = applyFieldIssues(error, form.setError, ADDRESS_FIELDS);
        if (rest.length === 0) return;
      }
      form.setError('root', { message: describeFailure(error) });
    },
  });
  const rootError = form.formState.errors.root?.message;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{address === null ? t('addTitle') : t('editTitle')}</DialogTitle>
          <DialogDescription>
            {t('dialogDescription', { name: customerName(customer) })}
          </DialogDescription>
        </DialogHeader>
        {rootError === undefined ? null : <Banner tone="danger" title={rootError} />}
        <Form
          id={formId}
          form={form}
          describeError={describeError}
          onSubmit={(event) =>
            void form.handleSubmit((body) => {
              save.mutate(body);
            })(event)
          }
        >
          <fieldset disabled={save.isPending} className="contents">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField name="firstName" label={t('fields.firstName')} autoComplete="off" />
              <TextField name="lastName" label={t('fields.lastName')} autoComplete="off" />
            </div>
            <TextField name="company" label={t('fields.company')} autoComplete="off" />
            <TextField name="address1" label={t('fields.address1')} autoComplete="off" />
            <TextField name="address2" label={t('fields.address2')} autoComplete="off" />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField name="postalCode" label={t('fields.postalCode')} autoComplete="off" />
              <TextField name="city" label={t('fields.city')} autoComplete="off" />
              <TextField name="regionCode" label={t('fields.regionCode')} autoComplete="off" />
              <SelectField
                name="countryCode"
                label={t('fields.countryCode')}
                options={countries}
                placeholder={t('chooseCountry')}
              />
            </div>
            <TextField name="phone" type="tel" label={t('fields.phone')} autoComplete="off" />
            {address?.isDefault === true ? null : (
              <CheckboxField name="isDefault" label={t('fields.isDefault')} />
            )}
          </fieldset>
        </Form>
        <DialogFooter>
          <Button variant="secondary" disabled={save.isPending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={formId} disabled={save.isPending}>
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteAddress({
  api,
  store,
  customer,
  address,
  onClose,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly customer: Customer;
  readonly address: CustomerAddress | null;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.customers.addresses');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const changed = useAddressesChanged(api, store.id, customer.id);
  const remove = useMutation({
    mutationFn: (addressId: string) =>
      api.deleteCustomerAddress({
        params: { storeId: store.id, customerId: customer.id, addressId },
      }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await changed();
      toast({ title: t('deleted'), tone: 'success' });
      onClose();
    },
    onError: (error) => {
      toast({ title: t('deleteFailed'), description: describeFailure(error), tone: 'danger' });
      onClose();
    },
  });
  return (
    <ConfirmDialog
      open={address !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('deleteTitle')}
      description={t('deleteDescription', { address: address?.address1 ?? '' })}
      confirmLabel={t('deleteConfirm')}
      cancelLabel={t('cancel')}
      closeLabel={tDialog('close')}
      pending={remove.isPending}
      onConfirm={() => {
        if (address !== null) remove.mutate(address.id);
      }}
    />
  );
}
