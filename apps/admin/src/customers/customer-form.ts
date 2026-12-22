// The values of the customer form and of an address's, and what the API is sent for them (CUS-001).
// Both check themselves with the API's own contracts.
import { createCustomer, CustomerAddressInput } from '@sb/contracts';
import type { z } from 'zod';

import type { Customer } from '../api.ts';
import { splitValues } from '../catalog/product-form.ts';

type CustomerBody = z.output<typeof createCustomer.body>;

/** The form's fields: tags are typed as words between commas. */
export interface CustomerValues {
  readonly firstName: string;
  readonly lastName: string;
  readonly email: string;
  readonly phone: string;
  readonly note: string;
  readonly tags: string;
  readonly acceptsMarketing: boolean;
}

const CUSTOMER_FIELDS = [
  'firstName',
  'lastName',
  'email',
  'phone',
  'note',
  'tags',
  'acceptsMarketing',
] as const satisfies readonly (keyof CustomerValues)[];

export function customerValues(customer: Customer | null): CustomerValues {
  return {
    firstName: customer?.firstName ?? '',
    lastName: customer?.lastName ?? '',
    email: customer?.email ?? '',
    phone: customer?.phone ?? '',
    note: customer?.note ?? '',
    tags: customer?.tags.join(', ') ?? '',
    acceptsMarketing: customer?.marketing.accepted ?? false,
  };
}

/** The request of the form; the contract's issues otherwise, on the form's fields. */
export function customerBody(values: CustomerValues):
  | { readonly ok: true; readonly body: CustomerBody }
  | {
      readonly ok: false;
      readonly issues: readonly { readonly path: keyof CustomerValues; readonly code: string }[];
    } {
  const parsed = createCustomer.body.safeParse({ ...values, tags: splitValues(values.tags) });
  if (parsed.success) return { ok: true, body: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.flatMap(({ path, code }) => {
      const field = customerFieldOf(String(path[0]));
      return field === null ? [] : [{ path: field, code }];
    }),
  };
}

/** The form's field that holds what the API calls `path`, such as `tags[2]`. */
export function customerFieldOf(path: string): keyof CustomerValues | null {
  return CUSTOMER_FIELDS.find((field) => path === field || path.startsWith(`${field}[`)) ?? null;
}

export const addressSchema = CustomerAddressInput;
export type AddressInput = z.input<typeof addressSchema>;
export type AddressBody = z.output<typeof addressSchema>;
export type CustomerAddress = Customer['addresses'][number];

export const ADDRESS_FIELDS = [
  'firstName',
  'lastName',
  'company',
  'address1',
  'address2',
  'city',
  'regionCode',
  'postalCode',
  'countryCode',
  'phone',
] as const satisfies readonly (keyof AddressInput)[];

export function addressValues(address: CustomerAddress | null, countryCode: string): AddressInput {
  const text = Object.fromEntries(
    ADDRESS_FIELDS.map((field) => [field, address?.[field] ?? '']),
  ) as Record<(typeof ADDRESS_FIELDS)[number], string>;
  return {
    ...text,
    countryCode: address?.countryCode ?? countryCode,
    isDefault: address?.isDefault ?? false,
  };
}

/** The customer's name, or the email for one who never gave a name. */
export function customerName({
  firstName,
  lastName,
  email,
}: Pick<Customer, 'firstName' | 'lastName' | 'email'>): string {
  const name = `${firstName} ${lastName}`.trim();
  return name === '' ? email : name;
}
