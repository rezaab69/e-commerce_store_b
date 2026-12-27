// Customers (P4-WP3; API design §10.2 and §10.3; CUS-001 to CUS-003, IDN-013, SFR-009). In the Admin
// API staff list, create and edit a store's customers. In the Storefront API a shopper asks for a
// one-time code by email, exchanges it for a session of that one store, and reaches the account
// with the session's token in `X-Customer-Token`. The answer to a request for a code never tells
// whether the store knows the email. An address has the fields its country needs (CHK-003): which are
// required, the regions and the postal code are checked by the use cases with `@sb/core/addresses`,
// and refused with 422. Nothing here is cacheable.
import { z } from 'zod';

import { EmailAddress } from './auth.ts';
import { CUSTOMER_LISTED_STATES, CUSTOMER_TAG_MAX_LENGTH } from './customer-fields.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery, searchParam, sortParam } from './list.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { SegmentId } from './segments.ts';
import { StoreId } from './tenancy.ts';

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const CustomerId = typeIdSchema('customer');
export const CustomerAddressId = typeIdSchema('customerAddress');

export const CUSTOMER_NAME_MAX_LENGTH = 100;
export const CUSTOMER_PHONE_MAX_LENGTH = 30;
export const CUSTOMER_NOTE_MAX_LENGTH = 5_000;
export const CUSTOMER_TAGS_MAX = 50;
/** The most addresses one customer keeps. */
export const CUSTOMER_ADDRESSES_MAX = 20;
/** A session token: 32 random bytes in base64url. */
export const CUSTOMER_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export { CUSTOMER_LISTED_STATES, CUSTOMER_TAG_MAX_LENGTH } from './customer-fields.ts';

export const CUSTOMER_COMMENT_MAX_LENGTH = 5_000;

const name = z.string().trim().max(CUSTOMER_NAME_MAX_LENGTH);
export const CustomerPhone = z
  .string()
  .trim()
  .max(CUSTOMER_PHONE_MAX_LENGTH)
  .regex(/^(?:\+?[0-9 ().-]*[0-9])?$/, { error: 'Use digits, spaces and + ( ) . - only.' })
  .meta({ description: 'As the customer writes it; empty when not given.' });

const phone = CustomerPhone;

const addressFields = {
  firstName: name,
  lastName: name,
  company: z.string().trim().max(200),
  address1: z.string().trim().min(1).max(200),
  address2: z.string().trim().max(200),
  city: z.string().trim().max(100),
  regionCode: z
    .string()
    .trim()
    .max(100)
    .meta({
      description:
        'The state, province or region: the part after the country in its ISO 3166-2 code, such as ' +
        '`CA`. A name the platform knows is accepted and answered as its code. Empty where the ' +
        'country’s addresses name no region.',
    }),
  postalCode: z.string().trim().max(20),
  countryCode: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .meta({ description: 'ISO 3166-1 alpha-2.' }),
  phone,
};

export const CustomerAddress = z
  .object({ id: CustomerAddressId, ...addressFields, isDefault: z.boolean() })
  .meta({ id: 'CustomerAddress' });

export const CustomerAddressInput = z
  .object({
    ...addressFields,
    firstName: name.default(''),
    lastName: name.default(''),
    company: addressFields.company.default(''),
    address2: addressFields.address2.default(''),
    city: addressFields.city.default(''),
    regionCode: addressFields.regionCode.default(''),
    postalCode: addressFields.postalCode.default(''),
    phone: phone.default(''),
    isDefault: z.boolean().default(false).meta({
      description: 'A customer’s first address is the default whatever this says.',
    }),
  })
  .meta({ id: 'CustomerAddressInput' });

export const UpdateCustomerAddressBody = z
  .object({ ...addressFields, isDefault: z.literal(true) })
  .partial()
  .meta({
    id: 'UpdateCustomerAddressBody',
    description:
      'Omitted fields stay as they are. Another address becomes the default by naming it.',
  });

export const MarketingConsent = z
  .object({
    accepted: z.boolean(),
    changedAt: Timestamp.nullable().meta({ description: '`null` when never asked.' }),
    source: z
      .enum(['checkout', 'account', 'newsletter', 'admin', 'import', 'email_link', 'complaint'])
      .nullable()
      .meta({
        description:
          '`email_link`: with the link at the end of a marketing email. `complaint`: they called an ' +
          'email of the store spam.',
      }),
  })
  .meta({ id: 'MarketingConsent', description: 'Consent to marketing emails (CUS-003).' });

const customerFields = {
  id: CustomerId,
  email: EmailAddress,
  firstName: name,
  lastName: name,
  phone,
  state: z.enum(CUSTOMER_LISTED_STATES).meta({
    description:
      '`guest` until the first sign-in, then `registered`. A `disabled` customer cannot sign in.',
  }),
  marketing: MarketingConsent,
  tags: z.array(z.string()),
  ordersCount: z.int().nonnegative(),
  totalSpent: z.object({ amount: z.int().nonnegative(), currency: z.string() }),
  lastOrderAt: Timestamp.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  version: z.int().positive(),
};

export const CustomerSummary = z.object(customerFields).meta({ id: 'CustomerSummary' });

export const Customer = z
  .object({
    ...customerFields,
    note: z.string().meta({ description: 'The merchant’s; never shown to the customer.' }),
    addresses: z.array(CustomerAddress).meta({ description: 'The default first.' }),
  })
  .meta({ id: 'Customer' });

const tags = z
  .array(z.string().trim().min(1).max(CUSTOMER_TAG_MAX_LENGTH))
  .max(CUSTOMER_TAGS_MAX)
  .refine((list) => new Set(list.map((tag) => tag.toLowerCase())).size === list.length, {
    error: 'Each tag may appear once.',
  });

const editable = {
  email: EmailAddress,
  firstName: name,
  lastName: name,
  phone,
  note: z.string().max(CUSTOMER_NOTE_MAX_LENGTH),
  tags,
  acceptsMarketing: z.boolean().meta({
    description: 'Recorded with the time and the source `admin` when it changes.',
  }),
};

const adminTags = ['Customers'];
const storeParams = z.object({ storeId: StoreId });
const customerParams = z.object({ storeId: StoreId, customerId: CustomerId });
const CUSTOMERS_PATH = '/admin/v1/stores/{storeId}/customers';
const CUSTOMER_PATH = `${CUSTOMERS_PATH}/{customerId}`;
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const listCustomers = defineRoute({
  operationId: 'listCustomers',
  surface: 'admin',
  method: 'GET',
  path: CUSTOMERS_PATH,
  summary: 'List customers',
  tags: adminTags,
  permission: 'customers:read',
  params: storeParams,
  query: z.object({
    ...pageQuery,
    sort: sortParam(['createdAt', 'updatedAt'], '-createdAt'),
    q: searchParam.meta({
      description: 'Part of the name, email or phone; a phone however its digits are spaced.',
    }),
    state: z.enum(CUSTOMER_LISTED_STATES).optional(),
    marketing: z.enum(['subscribed', 'not_subscribed']).optional().meta({
      description: '`subscribed`: those who agreed to marketing emails (MKT-003).',
    }),
    tag: z.string().trim().min(1).max(CUSTOMER_TAG_MAX_LENGTH).optional(),
    segmentId: SegmentId.optional().meta({
      description: 'Only the customers of the segment; 422 for one the store does not have.',
    }),
  }),
  responses: { 200: listOf(CustomerSummary), ...refusals, 422: Problem },
});

export const createCustomer = defineRoute({
  operationId: 'createCustomer',
  surface: 'admin',
  method: 'POST',
  path: CUSTOMERS_PATH,
  summary: 'Create a customer',
  description: 'A guest until the first sign-in. 409 when the store has a customer of this email.',
  tags: adminTags,
  permission: 'customers:write',
  audit: 'customer.created',
  params: storeParams,
  body: z
    .object({
      ...editable,
      firstName: name.default(''),
      lastName: name.default(''),
      phone: phone.default(''),
      note: editable.note.default(''),
      tags: tags.default([]),
      acceptsMarketing: editable.acceptsMarketing.default(false),
    })
    .meta({ id: 'CreateCustomerBody' }),
  responses: { 201: Customer, ...refusals, 409: Problem, 422: Problem },
});

export const getCustomer = defineRoute({
  operationId: 'getCustomer',
  surface: 'admin',
  method: 'GET',
  path: CUSTOMER_PATH,
  summary: 'Get a customer',
  tags: adminTags,
  permission: 'customers:read',
  versioned: true,
  params: customerParams,
  responses: { 200: Customer, ...refusals },
});

export const updateCustomer = defineRoute({
  operationId: 'updateCustomer',
  surface: 'admin',
  method: 'PATCH',
  path: CUSTOMER_PATH,
  summary: 'Change a customer',
  description:
    'Omitted fields stay as they are. A changed email or `disabled: true` signs the customer out ' +
    'everywhere.',
  tags: adminTags,
  permission: 'customers:write',
  audit: 'customer.updated',
  versioned: true,
  params: customerParams,
  body: z
    .object({ ...editable, disabled: z.boolean() })
    .partial()
    .meta({ id: 'UpdateCustomerBody' }),
  responses: {
    200: Customer,
    ...refusals,
    409: Problem,
    412: versionConflictOf(Customer),
    422: Problem,
  },
});

const addressParams = z.object({
  storeId: StoreId,
  customerId: CustomerId,
  addressId: CustomerAddressId,
});

export const createCustomerAddress = defineRoute({
  operationId: 'createCustomerAddress',
  surface: 'admin',
  method: 'POST',
  path: `${CUSTOMER_PATH}/addresses`,
  summary: 'Add an address to a customer',
  tags: adminTags,
  permission: 'customers:write',
  audit: 'customer.address_added',
  params: customerParams,
  body: CustomerAddressInput,
  responses: { 201: CustomerAddress, ...refusals, 422: Problem },
});

export const updateCustomerAddress = defineRoute({
  operationId: 'updateCustomerAddress',
  surface: 'admin',
  method: 'PATCH',
  path: `${CUSTOMER_PATH}/addresses/{addressId}`,
  summary: 'Change a customer’s address',
  tags: adminTags,
  permission: 'customers:write',
  audit: 'customer.address_updated',
  params: addressParams,
  body: UpdateCustomerAddressBody,
  responses: { 200: CustomerAddress, ...refusals, 422: Problem },
});

export const deleteCustomerAddress = defineRoute({
  operationId: 'deleteCustomerAddress',
  surface: 'admin',
  method: 'DELETE',
  path: `${CUSTOMER_PATH}/addresses/{addressId}`,
  summary: 'Delete a customer’s address',
  description: 'The oldest address left becomes the default when the default goes.',
  tags: adminTags,
  permission: 'customers:write',
  audit: 'customer.address_deleted',
  params: addressParams,
  responses: { 204: null, ...refusals },
});

export const CUSTOMER_EVENT_TYPES = [
  'created',
  'registered',
  'subscribed',
  'unsubscribed',
  'account_disabled',
  'account_enabled',
  'order_placed',
  'order_cancelled',
  'order_refunded',
  'comment',
] as const;

export const CustomerEvent = z
  .object({
    id: typeIdSchema('customerEvent'),
    type: z.enum(CUSTOMER_EVENT_TYPES),
    message: z.string().nullable().meta({ description: 'In a staff member’s own words.' }),
    data: z.object({
      source: MarketingConsent.shape.source.unwrap().optional().meta({
        description: 'Where the customer agreed or withdrew.',
      }),
      orderId: typeIdSchema('order').optional(),
      orderName: z.string().optional(),
    }),
    actor: z.object({
      type: z.enum(['user', 'staff', 'app', 'shopper', 'system']),
      name: z.string().nullable().meta({ description: 'Of a member of staff; else `null`.' }),
    }),
    createdAt: Timestamp,
  })
  .meta({ id: 'CustomerEvent', description: 'An entry of a customer’s timeline (CUS-004).' });

export const listCustomerEvents = defineRoute({
  operationId: 'listCustomerEvents',
  surface: 'admin',
  method: 'GET',
  path: `${CUSTOMER_PATH}/events`,
  summary: 'List a customer’s timeline',
  description: 'The newest first. It begins in Phase 6: what was before is not in it.',
  tags: adminTags,
  permission: 'customers:read',
  params: customerParams,
  query: z.object({ ...pageQuery }),
  responses: { 200: listOf(CustomerEvent), ...refusals, 422: Problem },
});

export const createCustomerComment = defineRoute({
  operationId: 'createCustomerComment',
  surface: 'admin',
  method: 'POST',
  path: `${CUSTOMER_PATH}/events`,
  summary: 'Add a note to a customer’s timeline',
  description: 'For staff only; the customer never sees it. A note is never changed or deleted.',
  tags: adminTags,
  permission: 'customers:write',
  audit: 'customer.commented',
  params: customerParams,
  body: z
    .object({ message: z.string().trim().min(1).max(CUSTOMER_COMMENT_MAX_LENGTH) })
    .meta({ id: 'CreateCustomerCommentBody' }),
  responses: { 201: CustomerEvent, ...refusals, 422: Problem },
});

export const PERSONAL_DATA_SECTION_VALUES = [
  'customer',
  'orders',
  'carts',
  'drafts',
  'discounts',
  'messages',
  'reviews',
  'fields',
  'emails',
  'visits',
] as const;

export const CustomerDataCopy = z
  .object({
    email: EmailAddress,
    exportedAt: Timestamp,
    sections: z.array(
      z.object({
        section: z.enum(PERSONAL_DATA_SECTION_VALUES),
        records: z.array(z.record(z.string(), z.unknown())),
      }),
    ),
  })
  .meta({
    id: 'CustomerDataCopy',
    description:
      'Everything the store holds about one person (CUS-006), to give to them. What a record has ' +
      'depends on its section and may grow: it is written for a reader, not for a program.',
  });

export const exportCustomerData = defineRoute({
  operationId: 'exportCustomerData',
  surface: 'admin',
  method: 'POST',
  path: `${CUSTOMER_PATH}/actions/export-data`,
  summary: 'Export everything a store holds about a customer',
  description:
    'For a customer who asks for a copy of their data. Also covers orders placed with their email before they had an account.',
  tags: adminTags,
  permission: 'customers:export',
  audit: 'customer.data_exported',
  params: customerParams,
  responses: { 200: CustomerDataCopy, ...refusals },
});

export const eraseCustomer = defineRoute({
  operationId: 'eraseCustomer',
  surface: 'admin',
  method: 'POST',
  path: `${CUSTOMER_PATH}/actions/erase`,
  summary: 'Erase a customer’s personal data',
  description:
    'For a customer who asks to be forgotten; it cannot be undone. Their orders stay for the ' +
    'store’s accounts, without name, contact or address but the country and region of the tax. 409 ' +
    'with the reason `open_orders` while an order is not finished, or `payment_in_progress`.',
  tags: adminTags,
  permission: 'customers:erase',
  stepUp: true,
  audit: 'customer.erased',
  params: customerParams,
  responses: { 204: null, ...refusals, 409: Problem },
});

export const CUSTOMER_ROUTES = Object.freeze([
  listCustomers,
  createCustomer,
  getCustomer,
  updateCustomer,
  createCustomerAddress,
  updateCustomerAddress,
  deleteCustomerAddress,
  listCustomerEvents,
  createCustomerComment,
  exportCustomerData,
  eraseCustomer,
] as const);

// The shopper's side.

const shopperTags = ['Customer account'];
const SHOPPER_PATH = '/storefront/v1/customers';

/** What a shopper sees of the own account: neither the merchant’s note nor the tags. */
export const CustomerProfile = z
  .object({
    id: CustomerId,
    email: EmailAddress,
    firstName: name,
    lastName: name,
    phone,
    marketing: MarketingConsent,
  })
  .meta({ id: 'CustomerProfile' });

export const CustomerSession = z
  .object({
    token: z.string().regex(CUSTOMER_TOKEN_PATTERN).meta({
      description: 'Proves the session in `X-Customer-Token`, on this store only. Answered once.',
    }),
    expiresAt: Timestamp,
    customer: CustomerProfile,
  })
  .meta({ id: 'CustomerSession' });

export const requestCustomerCode = defineRoute({
  operationId: 'requestCustomerCode',
  surface: 'storefront',
  method: 'POST',
  path: `${SHOPPER_PATH}/auth/code`,
  summary: 'Ask for a sign-in code',
  description:
    'Emails a six-digit code, valid for ten minutes and five attempts; a new one replaces the ' +
    'last. Always 202, whether or not the store knows the email. 403 while the store offers no ' +
    'accounts; 429 after too many requests for one email or from one address.',
  tags: shopperTags,
  body: z.object({ email: EmailAddress }).meta({ id: 'RequestCustomerCodeBody' }),
  responses: { 202: null, ...refusals, 422: Problem, 429: Problem },
});

export const verifyCustomerCode = defineRoute({
  operationId: 'verifyCustomerCode',
  surface: 'storefront',
  method: 'POST',
  path: `${SHOPPER_PATH}/auth/verify`,
  summary: 'Sign in with a code',
  description:
    'Answers a session of this store. The first sign-in registers the customer. A wrong, used or ' +
    'expired code, and a disabled account, all answer the same 422 (`invalid_code`).',
  tags: shopperTags,
  idempotency: 'never',
  body: z
    .object({ email: EmailAddress, code: z.string().regex(/^[0-9]{6}$/) })
    .meta({ id: 'VerifyCustomerCodeBody' }),
  responses: { 200: CustomerSession, ...refusals, 422: Problem, 429: Problem },
});

export const signOutCustomer = defineRoute({
  operationId: 'signOutCustomer',
  surface: 'storefront',
  method: 'POST',
  path: `${SHOPPER_PATH}/auth/logout`,
  summary: 'Sign out',
  description: 'Ends the session; a session that has ended already answers the same.',
  tags: shopperTags,
  customerToken: true,
  responses: { 204: null, ...refusals },
});

export const getCustomerProfile = defineRoute({
  operationId: 'getCustomerProfile',
  surface: 'storefront',
  method: 'GET',
  path: `${SHOPPER_PATH}/me`,
  summary: 'Get the signed-in customer',
  tags: shopperTags,
  customerToken: true,
  responses: { 200: CustomerProfile, ...refusals },
});

export const updateCustomerProfile = defineRoute({
  operationId: 'updateCustomerProfile',
  surface: 'storefront',
  method: 'PATCH',
  path: `${SHOPPER_PATH}/me`,
  summary: 'Change the signed-in customer',
  description: 'The email is what signs in, and does not change here.',
  tags: shopperTags,
  customerToken: true,
  body: z
    .object({ firstName: name, lastName: name, phone, acceptsMarketing: z.boolean() })
    .partial()
    .meta({ id: 'UpdateCustomerProfileBody' }),
  responses: { 200: CustomerProfile, ...refusals, 422: Problem },
});

const ownAddress = z.object({ addressId: CustomerAddressId });
const OWN_ADDRESSES = `${SHOPPER_PATH}/me/addresses` as const;

export const listOwnAddresses = defineRoute({
  operationId: 'listOwnAddresses',
  surface: 'storefront',
  method: 'GET',
  path: OWN_ADDRESSES,
  summary: 'List the signed-in customer’s addresses',
  tags: shopperTags,
  customerToken: true,
  responses: {
    200: z.object({ data: z.array(CustomerAddress) }).meta({ id: 'OwnAddresses' }),
    ...refusals,
  },
});

export const createOwnAddress = defineRoute({
  operationId: 'createOwnAddress',
  surface: 'storefront',
  method: 'POST',
  path: OWN_ADDRESSES,
  summary: 'Add an address',
  tags: shopperTags,
  customerToken: true,
  body: CustomerAddressInput,
  responses: { 201: CustomerAddress, ...refusals, 422: Problem },
});

export const updateOwnAddress = defineRoute({
  operationId: 'updateOwnAddress',
  surface: 'storefront',
  method: 'PATCH',
  path: `${OWN_ADDRESSES}/{addressId}`,
  summary: 'Change an address',
  tags: shopperTags,
  customerToken: true,
  params: ownAddress,
  body: UpdateCustomerAddressBody,
  responses: { 200: CustomerAddress, ...refusals, 422: Problem },
});

export const deleteOwnAddress = defineRoute({
  operationId: 'deleteOwnAddress',
  surface: 'storefront',
  method: 'DELETE',
  path: `${OWN_ADDRESSES}/{addressId}`,
  summary: 'Delete an address',
  tags: shopperTags,
  customerToken: true,
  params: ownAddress,
  responses: { 204: null, ...refusals },
});

/** Not part of `STOREFRONT_ROUTES`: an answer about one shopper is never kept by a shared cache. */
export const SHOPPER_ACCOUNT_ROUTES = Object.freeze([
  requestCustomerCode,
  verifyCustomerCode,
  signOutCustomer,
  getCustomerProfile,
  updateCustomerProfile,
  listOwnAddresses,
  createOwnAddress,
  updateOwnAddress,
  deleteOwnAddress,
] as const);

// The preference page behind the link at the end of every marketing email (MKT-003). The link is
// the proof: it names one customer of the store, works without signing in, and never ends, since
// an email may be read years later.

/** The customer's identifier and a signature, both in base64url. */
export const MARKETING_TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/;

const MarketingToken = z.string().regex(MARKETING_TOKEN_PATTERN);

export const EmailPreferences = z
  .object({
    email: z.string().meta({ description: 'Shortened, such as `a…@example.com`.' }),
    marketing: z.boolean(),
  })
  .meta({ id: 'EmailPreferences', description: 'What a customer agreed to be sent.' });

const preferenceTags = ['Email preferences'];
const PREFERENCES_PATH = '/storefront/v1/email-preferences/{token}';

export const getEmailPreferences = defineRoute({
  operationId: 'getEmailPreferences',
  surface: 'storefront',
  method: 'GET',
  path: PREFERENCES_PATH,
  summary: 'Get what a customer is sent',
  description: 'With the token of a marketing email. 404 for a token of another store, or none.',
  tags: preferenceTags,
  params: z.object({ token: MarketingToken }),
  responses: { 200: EmailPreferences, ...refusals },
});

export const updateEmailPreferences = defineRoute({
  operationId: 'updateEmailPreferences',
  surface: 'storefront',
  method: 'PUT',
  path: PREFERENCES_PATH,
  summary: 'Unsubscribe, or subscribe again',
  description: 'Recorded with the time and the source `email_link` when it changes.',
  tags: preferenceTags,
  params: z.object({ token: MarketingToken }),
  body: z.strictObject({ marketing: z.boolean() }).meta({ id: 'UpdateEmailPreferencesBody' }),
  responses: { 200: EmailPreferences, ...refusals, 422: Problem },
});

/** Apart from `STOREFRONT_ROUTES` for the same reason. */
export const EMAIL_PREFERENCE_ROUTES = Object.freeze([
  getEmailPreferences,
  updateEmailPreferences,
] as const);
