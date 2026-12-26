// Customers in and out of files, for the bulk module (P6.1.3; CUS-005), in its open units of work. A
// row is a customer, known by email: what the file leaves out stays as it is. Consent keeps its
// time and source, and a file never undoes a later withdrawal (`importedConsent`). The file's
// address becomes the default one.
import { type AppError, err, ok, type Result, type Uuid, validationError } from '@sb/core';

import {
  ADDRESSES_MAX,
  type GivenConsent,
  importedConsent,
  normalizeEmail,
} from '../domain/customer.ts';
import { happeningsOf } from '../domain/timeline.ts';
import { checkedAddress, newCustomer, segmentFilterOf } from './customers.ts';
import type {
  AddressFields,
  AddressRecord,
  CustomerDependencies,
  CustomerFilter,
  CustomerRecord,
} from './ports.ts';

export interface CustomerImport {
  readonly email: string;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly phone?: string;
  readonly locale?: string;
  readonly consent?: GivenConsent;
  readonly tags?: readonly string[];
  readonly note?: string;
  readonly address?: AddressFields;
}

export interface ExportedCustomer {
  readonly customer: CustomerRecord;
  readonly address: AddressRecord | null;
}

export type CustomerExportFilter = Omit<CustomerFilter, 'segment'> & {
  readonly segmentId: Uuid | null;
};

const ADDRESS_FIELDS = [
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
] as const satisfies readonly (keyof AddressFields)[];

const isSameAddress = (one: AddressFields, other: AddressFields): boolean =>
  ADDRESS_FIELDS.every((field) => one[field] === other[field]);

const isSameList = (one: readonly string[], other: readonly string[]): boolean =>
  one.length === other.length && one.every((item, index) => item === other[index]);

function isSameCustomer(one: CustomerRecord, other: CustomerRecord): boolean {
  return (
    one.firstName === other.firstName &&
    one.lastName === other.lastName &&
    one.phone === other.phone &&
    one.locale === other.locale &&
    one.note === other.note &&
    one.consent === other.consent &&
    isSameList(one.tags, other.tags)
  );
}

export class CustomerTransfer {
  readonly #deps: CustomerDependencies;

  constructor(deps: CustomerDependencies) {
    this.#deps = deps;
  }

  async importCustomer(
    row: CustomerImport,
  ): Promise<Result<'created' | 'updated' | 'unchanged', AppError>> {
    const { email, consent, address, ...details } = row;
    const checked = address === undefined ? ok(null) : checkedAddress(address);
    if (!checked.ok) return checked;
    const now = this.#deps.clock.now();
    const customers = this.#deps.customers();
    const known = await customers.findByEmail(normalizeEmail(email));
    const before = known ?? newCustomer(this.#deps.ids.next(), email, 'guest', now);
    const next: CustomerRecord = {
      ...before,
      ...details,
      consent:
        consent === undefined ? before.consent : importedConsent(before.consent, consent, now),
    };
    // Before anything is written: a row is taken whole or not at all.
    const place = checked.value === null ? ok(null) : await this.#placeOf(known, checked.value);
    if (!place.ok) return place;
    const isChanged = known === null || !isSameCustomer(before, next);
    if (known === null) {
      if (!(await customers.insert(next))) return this.importCustomer(row);
    } else if (isChanged) {
      await customers.update({ ...next, version: known.version + 1, updatedAt: now });
    }
    const isMoved = place.value !== null && place.value !== 'default';
    if (isMoved && checked.value !== null) {
      await this.#setAddress(next.id, checked.value, place.value);
    }
    if (!isChanged && !isMoved) return ok('unchanged');
    await this.#deps.events.record(
      known === null ? 'created' : 'updated',
      next.id,
      'context',
      now,
      happeningsOf(known, next),
    );
    return ok(known === null ? 'created' : 'updated');
  }

  /** Where the address is: the default already, another one's identifier, or not there yet. */
  async #placeOf(
    known: CustomerRecord | null,
    address: AddressFields,
  ): Promise<Result<'default' | 'new' | { readonly id: Uuid }, AppError>> {
    if (known === null) return ok('new');
    const addresses = await this.#deps.customers().addresses(known.id);
    const same = addresses.find((candidate) => isSameAddress(candidate, address));
    if (same !== undefined) return ok(same.isDefault ? 'default' : { id: same.id });
    return addresses.length < ADDRESSES_MAX
      ? ok('new')
      : err(
          validationError([
            {
              path: 'address1',
              code: 'too_many',
              message: `A customer keeps at most ${String(ADDRESSES_MAX)} addresses.`,
            },
          ]),
        );
  }

  async #setAddress(
    customerId: Uuid,
    address: AddressFields,
    place: 'new' | { readonly id: Uuid },
  ): Promise<void> {
    const customers = this.#deps.customers();
    const now = this.#deps.clock.now();
    const id = place === 'new' ? this.#deps.ids.next() : place.id;
    if (place === 'new') {
      await customers.insertAddress(customerId, {
        ...address,
        id,
        isDefault: false,
        createdAt: now,
      });
    }
    await customers.setDefaultAddress(customerId, id, now);
  }

  /** The oldest first, so that a customer who comes meanwhile is at the end. */
  async exportPage(
    { segmentId, ...filter }: CustomerExportFilter,
    after: { readonly value: Date; readonly id: Uuid } | null,
    limit: number,
  ): Promise<readonly ExportedCustomer[]> {
    const segment = await segmentFilterOf(this.#deps, segmentId);
    // The segment was deleted since the export was asked for: nobody is in it.
    if (!segment.ok) return [];
    const customers = this.#deps.customers();
    const page = await customers.list({
      ...filter,
      segment: segment.value,
      limit,
      after,
      sort: { field: 'createdAt', direction: 'asc' },
    });
    const addresses = await customers.defaultAddresses(page.map(({ id }) => id));
    return page.map((customer) => ({ customer, address: addresses.get(customer.id) ?? null }));
  }
}
