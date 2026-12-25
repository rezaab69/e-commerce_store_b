// A store's customers for its staff and for themselves (CUS-001 to CUS-003, SFR-009). Every use
// case runs in the caller's open unit of work of the store. A change locks the customer, so that
// concurrent changes of one customer, and of the addresses, apply one after another.
import {
  type AppError,
  appError,
  err,
  invariant,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';
import { addressIssues, normalizeAddress } from '@sb/core/addresses';

import {
  ADDRESSES_MAX,
  answerConsent,
  becomesDefault,
  type ConsentSource,
  type CustomerState,
  defaultAfterRemoval,
  NEVER_ASKED,
  normalizeEmail,
  stateWhenDisabled,
} from '../domain/customer.ts';
import { happeningsOf } from '../domain/timeline.ts';
import type {
  AddressFields,
  AddressRecord,
  CustomerDependencies,
  CustomerListQuery,
  CustomerRecord,
  TimelineEntry,
  TimelinePosition,
} from './ports.ts';

const CUSTOMER_NOT_FOUND = notFoundError('Customer');
const ADDRESS_NOT_FOUND = notFoundError('Address');
const EMAIL_TAKEN = appError('conflict', 'This store already has a customer with this email.', {
  issues: [
    { path: 'email', code: 'taken', message: 'Another customer of this store has this email.' },
  ],
});

export interface CustomerView {
  readonly customer: CustomerRecord;
  readonly addresses: readonly AddressRecord[];
}

export interface CustomerInput {
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly phone: string;
  readonly note: string;
  readonly tags: readonly string[];
  readonly acceptsMarketing: boolean;
}

/** What staff may change; `disabled` stops or allows signing in. */
export type CustomerChanges = Partial<CustomerInput & { readonly disabled: boolean }>;

/** `conflict`: the customer changed since the version the caller read. */
export type CustomerUpdate =
  | { readonly kind: 'updated'; readonly view: CustomerView }
  | { readonly kind: 'conflict'; readonly current: CustomerView };

/** A new customer of the store, as nothing but an email is known. */
export function newCustomer(
  id: Uuid,
  email: string,
  state: CustomerState,
  now: Date,
): CustomerRecord {
  return {
    id,
    email: normalizeEmail(email),
    phone: '',
    firstName: '',
    lastName: '',
    locale: null,
    state,
    consent: NEVER_ASKED,
    tags: [],
    note: '',
    ordersCount: 0,
    totalSpentAmount: 0,
    lastOrderAt: null,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
}

export class CustomerUseCases {
  readonly #deps: CustomerDependencies;

  constructor(deps: CustomerDependencies) {
    this.#deps = deps;
  }

  /** `segmentId` narrows the list to a segment of the store. */
  async list({
    segmentId,
    ...query
  }: Omit<CustomerListQuery, 'segment'> & { readonly segmentId: Uuid | null }): Promise<
    Result<readonly CustomerRecord[], AppError>
  > {
    const segment = await segmentFilterOf(this.#deps, segmentId);
    return segment.ok
      ? ok(await this.#deps.customers().list({ ...query, segment: segment.value }))
      : segment;
  }

  /** The newest first; one more than a page tells whether there is a next one. */
  async timeline(
    id: Uuid,
    after: TimelinePosition | null,
    limit: number,
  ): Promise<Result<readonly TimelineEntry[], AppError>> {
    const customers = this.#deps.customers();
    if ((await customers.find(id, { lock: false })) === null) return err(CUSTOMER_NOT_FOUND);
    return ok(await customers.entries(id, after, limit));
  }

  /** A note of staff for each other; never changed or deleted. */
  async comment(
    id: Uuid,
    message: string,
    actor: TimelineEntry['actor'],
  ): Promise<Result<TimelineEntry, AppError>> {
    const customers = this.#deps.customers();
    if ((await customers.find(id, { lock: false })) === null) return err(CUSTOMER_NOT_FOUND);
    const entry: TimelineEntry = {
      id: this.#deps.ids.next(),
      type: 'comment',
      message,
      data: {},
      actor,
      createdAt: this.#deps.clock.now(),
    };
    await customers.insertEntry(id, entry, null);
    return ok(entry);
  }

  async #view(customer: CustomerRecord): Promise<CustomerView> {
    return { customer, addresses: await this.#deps.customers().addresses(customer.id) };
  }

  async get(id: Uuid): Promise<Result<CustomerView, AppError>> {
    const customer = await this.#deps.customers().find(id, { lock: false });
    return customer === null ? err(CUSTOMER_NOT_FOUND) : ok(await this.#view(customer));
  }

  async create(input: CustomerInput): Promise<Result<CustomerView, AppError>> {
    const now = this.#deps.clock.now();
    const { acceptsMarketing, email, ...details } = input;
    const customer: CustomerRecord = {
      ...newCustomer(this.#deps.ids.next(), email, 'guest', now),
      ...details,
      consent: answerConsent(NEVER_ASKED, acceptsMarketing, 'admin', now),
    };
    if (!(await this.#deps.customers().insert(customer))) return err(EMAIL_TAKEN);
    await this.#deps.events.record(
      'created',
      customer.id,
      'context',
      now,
      happeningsOf(null, customer),
    );
    return ok({ customer, addresses: [] });
  }

  /** By staff. A changed email or a disabled account signs the customer out everywhere. */
  async update(
    id: Uuid,
    expectedVersion: number,
    changes: CustomerChanges,
  ): Promise<Result<CustomerUpdate, AppError>> {
    const repository = this.#deps.customers();
    const current = await repository.find(id, { lock: true });
    if (current === null) return err(CUSTOMER_NOT_FOUND);
    if (current.version !== expectedVersion) {
      return ok({ kind: 'conflict', current: await this.#view(current) });
    }
    const { acceptsMarketing, email, disabled, ...details } = changes;
    const now = this.#deps.clock.now();
    const next = this.#changed(current, now, {
      ...details,
      ...(email === undefined ? {} : { email: normalizeEmail(email) }),
      ...(disabled === undefined ? {} : { state: stateWhenDisabled(current.state, disabled) }),
      ...consentOf(current, acceptsMarketing, 'admin', now),
    });
    if (!(await repository.update(next))) return err(EMAIL_TAKEN);
    if (next.email !== current.email || next.state === 'disabled') {
      await this.#deps.signIns().revokeSessionsOf(id, now);
    }
    await this.#deps.events.record('updated', id, 'context', now, happeningsOf(current, next));
    return ok({ kind: 'updated', view: await this.#view(next) });
  }

  /** By the customer, whose session the caller has checked. */
  async updateProfile(
    id: Uuid,
    changes: Partial<Pick<CustomerInput, 'firstName' | 'lastName' | 'phone' | 'acceptsMarketing'>>,
  ): Promise<Result<CustomerRecord, AppError>> {
    const repository = this.#deps.customers();
    const current = await repository.find(id, { lock: true });
    if (current === null) return err(CUSTOMER_NOT_FOUND);
    const { acceptsMarketing, ...details } = changes;
    const now = this.#deps.clock.now();
    const next = this.#changed(current, now, {
      ...details,
      ...consentOf(current, acceptsMarketing, 'account', now),
    });
    const written = await repository.update(next);
    invariant(written, 'A profile keeps its email, which cannot be taken');
    await this.#deps.events.record('updated', id, 'shopper', now, happeningsOf(current, next));
    return ok(next);
  }

  #changed(current: CustomerRecord, now: Date, changes: Partial<CustomerRecord>): CustomerRecord {
    return { ...current, ...changes, version: current.version + 1, updatedAt: now };
  }

  async addresses(customerId: Uuid): Promise<readonly AddressRecord[]> {
    return this.#deps.customers().addresses(customerId);
  }

  async addAddress(
    customerId: Uuid,
    fields: AddressFields,
    asDefault: boolean,
    by: 'context' | 'shopper',
  ): Promise<Result<AddressRecord, AppError>> {
    const found = await this.#withAddresses(customerId);
    if (!found.ok) return found;
    const { addresses } = found.value;
    if (addresses.length >= ADDRESSES_MAX) {
      return err(
        validationError([
          {
            path: '',
            code: 'too_many',
            message: `A customer keeps at most ${String(ADDRESSES_MAX)} addresses.`,
          },
        ]),
      );
    }
    const checked = checkedAddress(fields);
    if (!checked.ok) return checked;
    const now = this.#deps.clock.now();
    const isDefault = becomesDefault(addresses, asDefault);
    const address = {
      ...checked.value,
      id: this.#deps.ids.next(),
      isDefault: false,
      createdAt: now,
    };
    await this.#deps.customers().insertAddress(customerId, address);
    if (isDefault) await this.#deps.customers().setDefaultAddress(customerId, address.id, now);
    await this.#deps.events.record('updated', customerId, by, now);
    return ok({ ...address, isDefault });
  }

  async updateAddress(
    customerId: Uuid,
    addressId: Uuid,
    changes: Partial<AddressFields>,
    asDefault: boolean,
    by: 'context' | 'shopper',
  ): Promise<Result<AddressRecord, AppError>> {
    const found = await this.#withAddresses(customerId);
    if (!found.ok) return found;
    const address = found.value.addresses.find(({ id }) => id === addressId);
    if (address === undefined) return err(ADDRESS_NOT_FOUND);
    // An address kept from before a rule changed can still become the default as it is.
    const checked =
      Object.keys(changes).length === 0 ? ok(address) : checkedAddress({ ...address, ...changes });
    if (!checked.ok) return checked;
    const now = this.#deps.clock.now();
    const next = checked.value;
    await this.#deps.customers().updateAddress(addressId, next, now);
    if (asDefault) await this.#deps.customers().setDefaultAddress(customerId, addressId, now);
    await this.#deps.events.record('updated', customerId, by, now);
    return ok({ ...next, isDefault: address.isDefault || asDefault });
  }

  async deleteAddress(
    customerId: Uuid,
    addressId: Uuid,
    by: 'context' | 'shopper',
  ): Promise<Result<null, AppError>> {
    const found = await this.#withAddresses(customerId);
    if (!found.ok) return found;
    const { addresses } = found.value;
    if (!addresses.some(({ id }) => id === addressId)) return err(ADDRESS_NOT_FOUND);
    const now = this.#deps.clock.now();
    await this.#deps.customers().deleteAddress(addressId);
    const next = defaultAfterRemoval(addresses, addressId);
    if (next !== null) await this.#deps.customers().setDefaultAddress(customerId, next, now);
    await this.#deps.events.record('updated', customerId, by, now);
    return ok(null);
  }

  /** The customer, locked, with the addresses about to change. */
  async #withAddresses(customerId: Uuid): Promise<Result<CustomerView, AppError>> {
    const customer = await this.#deps.customers().find(customerId, { lock: true });
    return customer === null ? err(CUSTOMER_NOT_FOUND) : ok(await this.#view(customer));
  }
}

/** The conditions of a segment for a list or an export; `null` without one. */
export async function segmentFilterOf(
  deps: Pick<CustomerDependencies, 'clock' | 'segments'>,
  segmentId: Uuid | null,
): Promise<Result<CustomerListQuery['segment'], AppError>> {
  if (segmentId === null) return ok(null);
  const filter = await deps.segments().find(segmentId, { lock: false });
  return filter === null
    ? err(
        validationError([
          { path: 'segmentId', code: 'invalid', message: 'This is not a segment of the store.' },
        ]),
      )
    : ok({ filter, now: deps.clock.now() });
}

/** The address in its country's form, when it is complete there (CHK-003). */
export function checkedAddress<T extends AddressFields>(address: T): Result<T, AppError> {
  const normalized = normalizeAddress(address);
  const issues = addressIssues(normalized);
  return issues.length === 0 ? ok(normalized) : err(validationError(issues));
}

function consentOf(
  { consent }: CustomerRecord,
  accepted: boolean | undefined,
  source: ConsentSource,
  now: Date,
): Partial<CustomerRecord> {
  return accepted === undefined ? {} : { consent: answerConsent(consent, accepted, source, now) };
}
