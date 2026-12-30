// Organizations and stores in the Admin API (API design §10.2; TEN-001 to TEN-003, TEN-006,
// DOM-001). Every route needs the session cookie of the Auth API. A store or organization the
// caller cannot see answers 404, exactly like one that does not exist; a member of a store whose
// role lacks a route's permission gets 403 (API design §5).
import { z } from 'zod';

import { EmailAddress } from './auth.ts';
import { typeIdSchema } from './ids.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { listOf } from './list.ts';

const organizationTags = ['Organizations'];
const storeTags = ['Stores'];

/** How many development stores a partner may have open. */
export const DEVELOPMENT_STORES_MAX = 10;

export const OrganizationId = typeIdSchema('organization');

export const StoreId = typeIdSchema('store');

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

const CountryCode = z
  .string()
  .regex(/^[A-Z]{2}$/)
  .meta({ description: 'ISO 3166-1 alpha-2.', examples: ['DE'] });

export const ORGANIZATION_ROLES = ['owner', 'admin', 'member'] as const;

export const STORE_STATUSES = ['trial', 'active', 'past_due', 'suspended', 'closed'] as const;

export const Organization = z
  .object({
    id: OrganizationId,
    name: z.string(),
    billingEmail: z.string(),
    countryCode: z.string().nullable(),
    status: z.enum(['active', 'suspended', 'closed']),
    mfaRequired: z.boolean().meta({
      description: 'Whoever works in its stores has to sign in with a second factor.',
    }),
    role: z
      .enum(ORGANIZATION_ROLES)
      .meta({ description: 'The caller’s role in the organization.' }),
    createdAt: Timestamp,
  })
  .meta({ id: 'Organization' });

export const OrganizationList = listOf(Organization).meta({
  id: 'OrganizationList',
  description: 'The caller’s organizations, oldest first.',
});

export const UpdateOrganizationRequest = z
  .object({
    name: z.string().min(1).max(100).optional(),
    billingEmail: EmailAddress.optional(),
    countryCode: CountryCode.nullable().optional(),
    mfaRequired: z.boolean().optional(),
  })
  .meta({ id: 'UpdateOrganizationRequest', description: 'Omitted fields stay as they are.' });

export const StoreSuspendedBy = z.enum(['billing', 'platform']).nullable().meta({
  description:
    'Who stopped the store: `billing` lets it go when somebody pays, `platform` only by staff.',
});

export const StoreDeletesAt = Timestamp.nullable().meta({
  description: 'Of a closed store: until then it can be reopened, and then its data is deleted.',
});

export const Store = z
  .object({
    id: StoreId,
    organizationId: OrganizationId,
    handle: z.string(),
    name: z.string(),
    status: z.enum(STORE_STATUSES),
    countryCode: z.string(),
    currencyCode: z.string(),
    timezone: z.string(),
    defaultLocale: z.string(),
    primaryDomain: z.string().meta({
      description: 'The hostname the storefront is served at, at first `<handle>.<STORES_DOMAIN>`.',
    }),
    createdAt: Timestamp,
    launchedAt: Timestamp.nullable(),
    isDevelopment: z.boolean().meta({
      description:
        'A partner’s store to build and test in: free without an end, never launched, never with ' +
        'live payments.',
    }),
    suspendedBy: StoreSuspendedBy,
    deletesAt: StoreDeletesAt,
  })
  .meta({ id: 'Store' });

export const StoreList = listOf(Store).meta({
  id: 'StoreList',
  description: 'The stores the caller can open, oldest first.',
});

export const CreateStoreRequest = z
  .object({
    name: z.string().min(1).max(100),
    handle: z
      .string()
      .min(1)
      .max(63)
      .meta({
        description:
          '3 to 40 lowercase letters, digits and single hyphens, starting with a letter; unique ' +
          'and permanent. Issue codes: `too_small`, `too_big`, `invalid_format`, `reserved`; a ' +
          'taken handle answers 409.',
        examples: ['northwind-lamps'],
      }),
    countryCode: CountryCode,
    currencyCode: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .meta({ description: 'ISO 4217.', examples: ['EUR'] }),
    timezone: z
      .string()
      .min(1)
      .max(64)
      .meta({ description: 'IANA time zone.', examples: ['Europe/Berlin'] }),
    defaultLocale: z
      .string()
      .min(2)
      .max(35)
      .meta({ description: 'BCP 47 language of the storefront.', examples: ['de'] }),
    isDevelopment: z
      .boolean()
      .default(false)
      .meta({
        description:
          `A development store, for partners only: at most ${String(DEVELOPMENT_STORES_MAX)}, not ` +
          'counted against the plan’s stores.',
      }),
  })
  .meta({ id: 'CreateStoreRequest' });

export const UpdateStoreRequest = z
  .object({
    name: CreateStoreRequest.shape.name.optional(),
    timezone: CreateStoreRequest.shape.timezone.optional(),
    defaultLocale: CreateStoreRequest.shape.defaultLocale.optional(),
  })
  .meta({
    id: 'UpdateStoreRequest',
    description: 'Omitted fields stay as they are. The handle, country and currency are fixed.',
  });

const organizationParams = z.object({ orgId: OrganizationId });
const storeParams = z.object({ storeId: StoreId });

export const listOrganizations = defineRoute({
  operationId: 'listOrganizations',
  surface: 'admin',
  permission: 'account',
  method: 'GET',
  path: '/admin/v1/organizations',
  summary: 'List my organizations',
  tags: organizationTags,
  responses: { 200: OrganizationList, 401: Problem },
});

export const getOrganization = defineRoute({
  operationId: 'getOrganization',
  surface: 'admin',
  permission: 'account',
  method: 'GET',
  path: '/admin/v1/organizations/{orgId}',
  summary: 'Get an organization',
  tags: organizationTags,
  params: organizationParams,
  responses: { 200: Organization, 401: Problem, 404: Problem },
});

export const updateOrganization = defineRoute({
  operationId: 'updateOrganization',
  surface: 'admin',
  permission: 'account',
  audit: 'organization.updated',
  method: 'PATCH',
  path: '/admin/v1/organizations/{orgId}',
  summary: 'Update an organization',
  description:
    'Owners and admins of the organization only. Changing `mfaRequired` needs a recent sign-in ' +
    '(`403 reauthentication_required`), and turning it on a second factor of one’s own.',
  tags: organizationTags,
  params: organizationParams,
  body: UpdateOrganizationRequest,
  responses: { 200: Organization, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const listStores = defineRoute({
  operationId: 'listStores',
  surface: 'admin',
  permission: 'account',
  method: 'GET',
  path: '/admin/v1/stores',
  summary: 'List my stores',
  description: 'Every store of the caller’s organizations, for the store switcher (TEN-003).',
  tags: storeTags,
  responses: { 200: StoreList, 401: Problem },
});

export const createStore = defineRoute({
  operationId: 'createStore',
  surface: 'admin',
  permission: 'account',
  audit: 'store.created',
  method: 'POST',
  path: '/admin/v1/organizations/{orgId}/stores',
  summary: 'Create a store',
  description:
    'Owners and admins of the organization only. The store starts in `trial`, provisioned with ' +
    'working defaults and its free address `<handle>.<STORES_DOMAIN>`.',
  tags: storeTags,
  params: organizationParams,
  body: CreateStoreRequest,
  responses: {
    201: Store,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const getStore = defineRoute({
  operationId: 'getStore',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}',
  summary: 'Get a store',
  tags: storeTags,
  permission: 'store:read',
  params: storeParams,
  responses: { 200: Store, 401: Problem, 403: Problem, 404: Problem },
});

export const updateStore = defineRoute({
  operationId: 'updateStore',
  surface: 'admin',
  method: 'PATCH',
  path: '/admin/v1/stores/{storeId}',
  summary: 'Update a store',
  tags: storeTags,
  permission: 'store:manage',
  audit: 'store.updated',
  params: storeParams,
  body: UpdateStoreRequest,
  responses: { 200: Store, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const TENANCY_ROUTES = Object.freeze([
  listOrganizations,
  getOrganization,
  updateOrganization,
  listStores,
  createStore,
  getStore,
  updateStore,
] as const);
