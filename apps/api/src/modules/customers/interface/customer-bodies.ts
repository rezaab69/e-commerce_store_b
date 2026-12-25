// The bodies of customers in both APIs (API design §10.2, §10.3): identifiers as TypeIDs, money in
// the store's currency. The shopper's profile holds neither the merchant's note nor the tags.
import type {
  createCustomerAddress,
  createCustomerComment,
  getCustomer,
  getCustomerProfile,
  listCustomers,
  RouteReplyBody,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';

import type { CustomerView } from '../application/customers.ts';
import type { AddressRecord, CustomerRecord, TimelineEntry } from '../application/ports.ts';

type SummaryBody = RouteReplyBody<typeof listCustomers, 200>['data'][number];
export type CustomerBody = RouteReplyBody<typeof getCustomer, 200>;
export type AddressBody = RouteReplyBody<typeof createCustomerAddress, 201>;
export type CustomerEventBody = RouteReplyBody<typeof createCustomerComment, 201>;
export type ProfileBody = RouteReplyBody<typeof getCustomerProfile, 200>;

export function addressBody(address: AddressRecord): AddressBody {
  return {
    id: encodeTypeId(ID_PREFIXES.customerAddress, address.id),
    firstName: address.firstName,
    lastName: address.lastName,
    company: address.company,
    address1: address.address1,
    address2: address.address2,
    city: address.city,
    regionCode: address.regionCode,
    postalCode: address.postalCode,
    countryCode: address.countryCode,
    phone: address.phone,
    isDefault: address.isDefault,
  };
}

export function profileBody(customer: CustomerRecord): ProfileBody {
  invariant(customer.email !== null, 'An erased customer is never answered');
  return {
    id: encodeTypeId(ID_PREFIXES.customer, customer.id),
    email: customer.email,
    firstName: customer.firstName,
    lastName: customer.lastName,
    phone: customer.phone,
    marketing: {
      accepted: customer.consent.accepted,
      changedAt: customer.consent.changedAt?.toISOString() ?? null,
      source: customer.consent.source,
    },
  };
}

export function summaryBody(customer: CustomerRecord, currency: string): SummaryBody {
  invariant(customer.state !== 'erased', 'An erased customer is never answered');
  return {
    ...profileBody(customer),
    state: customer.state,
    tags: [...customer.tags],
    ordersCount: customer.ordersCount,
    totalSpent: { amount: customer.totalSpentAmount, currency },
    lastOrderAt: customer.lastOrderAt?.toISOString() ?? null,
    createdAt: customer.createdAt.toISOString(),
    updatedAt: customer.updatedAt.toISOString(),
    version: customer.version,
  };
}

export function customerBody(
  { customer, addresses }: CustomerView,
  currency: string,
): CustomerBody {
  return {
    ...summaryBody(customer, currency),
    note: customer.note,
    addresses: addresses.map(addressBody),
  };
}

export function customerEventBody(
  { id, type, message, data, actor, createdAt }: TimelineEntry,
  names: ReadonlyMap<Uuid, { readonly name: string }>,
): CustomerEventBody {
  const { source, orderId, orderName } = data;
  return {
    id: encodeTypeId(ID_PREFIXES.customerEvent, id),
    type,
    message,
    data: {
      ...(source === undefined || source === null ? {} : { source }),
      ...(orderId === undefined ? {} : { orderId: encodeTypeId(ID_PREFIXES.order, orderId) }),
      ...(orderName === undefined ? {} : { orderName }),
    },
    actor: {
      type: actor.type,
      name: actor.type === 'user' && actor.id !== null ? (names.get(actor.id)?.name ?? null) : null,
    },
    createdAt: createdAt.toISOString(),
  };
}
