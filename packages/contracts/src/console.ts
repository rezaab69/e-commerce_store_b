// What platform staff see and do in the console (P7-WP4; PLT-001 to PLT-007; security §13 and §14).
// Every route names the roles that may call it and the action the platform's audit log records, for
// reads as well. Whatever changes something of a customer takes a reason, which the log keeps.
import { z } from 'zod';

import { EmailAddress, UserId } from './auth.ts';
import { SUBSCRIPTION_STATUSES } from './billing.ts';
import {
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  Entitlements,
  FeatureFlagKey,
} from './entitlements.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery } from './list.ts';
import { PLATFORM_ROLES } from './platform-roles.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { SUPPORT_ACCESS_MAX_MINUTES } from './support-access.ts';
import { OrganizationId, STORE_STATUSES, StoreId } from './tenancy.ts';

const EVERYBODY = ['support', 'finance', 'trust_safety', 'admin'] as const;

const Moment = z.iso.datetime();
const amount = z.int().meta({ description: 'In minor units of the currency.' });
const currency = z.string().regex(/^[A-Z]{3}$/);

export const ConsoleReason = z
  .string()
  .trim()
  .min(3)
  .max(500)
  .meta({ description: 'Why, in the staff member’s words; kept in the audit log.' });

const Reasoned = z.object({ reason: ConsoleReason }).meta({ id: 'ConsoleReasonRequest' });

const Search = z.string().trim().max(200).default('').meta({ description: 'Empty: the newest.' });

const refusals = { 401: Problem, 403: Problem } as const;
const readRefusals = { ...refusals, 404: Problem } as const;
const changeRefusals = { ...readRefusals, 409: Problem, 422: Problem } as const;

// --- Organizations, stores and users (PLT-001) ---

const StoreRow = z
  .object({
    id: StoreId,
    handle: z.string(),
    name: z.string(),
    status: z.enum(STORE_STATUSES),
    organizationName: z.string(),
    planCode: z.string().nullable(),
    createdAt: Moment,
  })
  .meta({ id: 'ConsoleStoreRow' });

const OrganizationRow = z
  .object({
    id: OrganizationId,
    name: z.string(),
    status: z.string(),
    ownerEmail: z.string(),
    storeCount: z.int(),
    createdAt: Moment,
  })
  .meta({ id: 'ConsoleOrganizationRow' });

const UserRow = z
  .object({
    id: UserId,
    email: z.string(),
    name: z.string(),
    status: z.string(),
    createdAt: Moment,
    lastSignInAt: Moment.nullable(),
  })
  .meta({ id: 'ConsoleUserRow' });

export const ConsoleOrganization = OrganizationRow.extend({
  billingEmail: z.string(),
  countryCode: z.string().nullable(),
  mfaRequired: z.boolean(),
  members: z.array(
    z.object({ userId: UserId, email: z.string(), name: z.string(), role: z.string() }),
  ),
  stores: z.array(StoreRow),
  credits: z
    .array(z.object({ currency, balance: amount }))
    .meta({ description: 'What the platform owes it, by currency.' }),
}).meta({ id: 'ConsoleOrganization' });

const EntitlementOverride = z
  .object({
    key: z.enum(ENTITLEMENT_KEYS as readonly [EntitlementKey, ...EntitlementKey[]]),
    value: z.union([z.boolean(), z.int(), z.string(), z.null()]),
    reason: z.string(),
    expiresAt: Moment.nullable(),
  })
  .meta({ id: 'ConsoleEntitlementOverride' });

export const ConsoleStore = StoreRow.extend({
  organizationId: OrganizationId,
  organizationStatus: z.string(),
  ownerEmail: z.string(),
  statusChangedAt: Moment,
  suspendedBy: z.enum(['billing', 'platform']).nullable(),
  countryCode: z.string(),
  currencyCode: z.string(),
  timezone: z.string(),
  defaultLocale: z.string(),
  launchedAt: Moment.nullable(),
  closedAt: Moment.nullable(),
  deletesAt: Moment.nullable(),
  subscription: z
    .object({
      status: z.enum(SUBSCRIPTION_STATUSES),
      planCode: z.string(),
      planVersion: z.int(),
      interval: z.string().nullable(),
      trialEndsAt: Moment.nullable(),
      currentPeriodEnd: Moment.nullable(),
    })
    .nullable(),
  invoices: z.array(
    z.object({
      number: z.int(),
      status: z.string(),
      total: amount,
      currency,
      issuedAt: Moment,
      paidAt: Moment.nullable(),
    }),
  ),
  domains: z.array(
    z.object({
      hostname: z.string(),
      kind: z.string(),
      isPrimary: z.boolean(),
      verification: z.string(),
      certificate: z.string(),
    }),
  ),
  meters: z.array(z.object({ entitlement: z.string(), used: z.int(), limit: z.int().nullable() })),
  entitlements: Entitlements,
  overrides: z.array(EntitlementOverride),
  staff: z.array(
    z.object({ userId: UserId, email: z.string(), name: z.string(), role: z.string() }),
  ),
}).meta({ id: 'ConsoleStore' });

export const ConsoleUser = UserRow.extend({
  emailVerified: z.boolean(),
  hasMfa: z.boolean(),
  platformRole: z.enum(PLATFORM_ROLES).nullable(),
  sessions: z.int().meta({ description: 'How many are open now.' }),
  organizations: z.array(z.object({ id: OrganizationId, name: z.string(), role: z.string() })),
  stores: z
    .array(z.object({ id: StoreId, name: z.string(), role: z.string() }))
    .meta({ description: 'Those they are staff of, besides their organizations’.' }),
}).meta({ id: 'ConsoleUser' });

export const listConsoleOrganizations = defineRoute({
  operationId: 'listConsoleOrganizations',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/organizations',
  summary: 'Search organizations',
  description: 'By identifier, name, or the exact address of a member; at most 50.',
  tags: ['Organizations'],
  staff: EVERYBODY,
  audit: 'organization.searched',
  query: z.object({ q: Search }),
  responses: {
    200: z.object({ data: z.array(OrganizationRow) }).meta({ id: 'ConsoleOrganizationList' }),
    ...refusals,
    422: Problem,
  },
});

export const getConsoleOrganization = defineRoute({
  operationId: 'getConsoleOrganization',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/organizations/{orgId}',
  summary: 'Get an organization',
  tags: ['Organizations'],
  staff: EVERYBODY,
  audit: 'organization.viewed',
  params: z.object({ orgId: OrganizationId }),
  responses: { 200: ConsoleOrganization, ...readRefusals },
});

export const grantCredit = defineRoute({
  operationId: 'grantCredit',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/organizations/{orgId}/credits',
  summary: 'Grant an organization credit',
  description:
    'Its next invoices take it off. `requestId`, made by the client, makes a repeated request ' +
    'grant nothing more.',
  tags: ['Organizations'],
  staff: ['finance', 'admin'],
  audit: 'credit.granted',
  params: z.object({ orgId: OrganizationId }),
  body: z
    .object({
      requestId: z.uuid(),
      amount: z.int().positive().max(1_000_000_000_000),
      currency,
      reason: ConsoleReason,
    })
    .meta({ id: 'GrantCreditRequest' }),
  responses: { 204: null, ...changeRefusals },
});

export const listConsoleStores = defineRoute({
  operationId: 'listConsoleStores',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/stores',
  summary: 'Search stores',
  description: 'By identifier, handle, name or hostname, or their organization’s; at most 50.',
  tags: ['Stores'],
  staff: EVERYBODY,
  audit: 'store.searched',
  query: z.object({ q: Search, status: z.enum(STORE_STATUSES).optional() }),
  responses: {
    200: z.object({ data: z.array(StoreRow) }).meta({ id: 'ConsoleStoreList' }),
    ...refusals,
    422: Problem,
  },
});

const storeParams = z.object({ storeId: StoreId });

export const getConsoleStore = defineRoute({
  operationId: 'getConsoleStore',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/stores/{storeId}',
  summary: 'Get a store with its plan, domains and usage',
  tags: ['Stores'],
  staff: EVERYBODY,
  audit: 'store.viewed',
  params: storeParams,
  responses: { 200: ConsoleStore, ...readRefusals },
});

export const listConsoleUsers = defineRoute({
  operationId: 'listConsoleUsers',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/users',
  summary: 'Search users',
  description: 'By identifier, name or address; at most 50. Merchants and staff, never shoppers.',
  tags: ['Users'],
  staff: EVERYBODY,
  audit: 'user.searched',
  query: z.object({ q: Search }),
  responses: {
    200: z.object({ data: z.array(UserRow) }).meta({ id: 'ConsoleUserList' }),
    ...refusals,
    422: Problem,
  },
});

export const getConsoleUser = defineRoute({
  operationId: 'getConsoleUser',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/users/{userId}',
  summary: 'Get a user',
  tags: ['Users'],
  staff: EVERYBODY,
  audit: 'user.viewed',
  params: z.object({ userId: UserId }),
  responses: { 200: ConsoleUser, ...readRefusals },
});

export const resetUserMfa = defineRoute({
  operationId: 'resetUserMfa',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/users/{userId}/actions/reset-mfa',
  summary: 'Take the second factor off an account',
  description:
    'For somebody who lost their app and their recovery codes, once it is certain who they are. ' +
    'Ends their sessions and tells them by email. Not for the account of platform staff.',
  tags: ['Users'],
  staff: ['support', 'admin'],
  audit: 'user.mfa_reset',
  params: z.object({ userId: UserId }),
  body: Reasoned,
  responses: { 204: null, ...changeRefusals },
});

// --- Actions on a store (PLT-003, PLT-004) ---

export const suspendConsoleStore = defineRoute({
  operationId: 'suspendConsoleStore',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/stores/{storeId}/actions/suspend',
  summary: 'Suspend a store',
  description: 'Its storefront goes offline, and only staff can bring it back.',
  tags: ['Stores'],
  staff: ['trust_safety', 'admin'],
  audit: 'store.suspended',
  params: storeParams,
  body: Reasoned,
  responses: { 204: null, ...changeRefusals },
});

export const reinstateConsoleStore = defineRoute({
  operationId: 'reinstateConsoleStore',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/stores/{storeId}/actions/reinstate',
  summary: 'Reinstate a suspended store',
  tags: ['Stores'],
  staff: ['trust_safety', 'admin'],
  audit: 'store.reinstated',
  params: storeParams,
  body: Reasoned,
  responses: { 204: null, ...changeRefusals },
});

export const closeConsoleStore = defineRoute({
  operationId: 'closeConsoleStore',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/stores/{storeId}/actions/close',
  summary: 'Close a store',
  description: 'Its data is deleted once the time to reopen it is over.',
  tags: ['Stores'],
  staff: ['admin'],
  audit: 'store.closed',
  params: storeParams,
  body: Reasoned,
  responses: { 204: null, ...changeRefusals },
});

export const extendTrial = defineRoute({
  operationId: 'extendTrial',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/stores/{storeId}/actions/extend-trial',
  summary: 'Extend a store’s trial',
  description: 'From now when the trial is over already. A store suspended for it works again.',
  tags: ['Stores'],
  staff: ['finance', 'admin'],
  audit: 'subscription.trial_extended',
  params: storeParams,
  body: z
    .object({ days: z.int().min(1).max(90), reason: ConsoleReason })
    .meta({ id: 'ExtendTrialRequest' }),
  responses: {
    200: z.object({ trialEndsAt: Moment }).meta({ id: 'TrialExtended' }),
    ...changeRefusals,
  },
});

const overrideParams = storeParams.extend({ key: EntitlementOverride.shape.key });

export const setEntitlementOverride = defineRoute({
  operationId: 'setEntitlementOverride',
  surface: 'platform',
  method: 'PUT',
  path: '/platform/v1/stores/{storeId}/overrides/{key}',
  summary: 'Override what a store’s plan allows',
  description: 'In place of an earlier override of the same key; at once, in every process.',
  tags: ['Stores'],
  staff: ['finance', 'admin'],
  audit: 'entitlement_override.set',
  params: overrideParams,
  body: z
    .object({
      value: EntitlementOverride.shape.value,
      expiresAt: Moment.nullable().default(null),
      reason: ConsoleReason,
    })
    .meta({ id: 'SetEntitlementOverrideRequest' }),
  responses: { 204: null, ...changeRefusals },
});

export const removeEntitlementOverride = defineRoute({
  operationId: 'removeEntitlementOverride',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/stores/{storeId}/overrides/{key}/remove',
  summary: 'Go back to what the plan allows',
  tags: ['Stores'],
  staff: ['finance', 'admin'],
  audit: 'entitlement_override.removed',
  params: overrideParams,
  body: Reasoned,
  responses: { 204: null, ...changeRefusals },
});

// --- Visits to a store's admin (PLT-002) ---

export const ImpersonationId = typeIdSchema('impersonation');

const Impersonation = z
  .object({
    id: ImpersonationId,
    storeId: StoreId,
    storeName: z.string(),
    staffEmail: z.string(),
    reason: z.string(),
    elevated: z.boolean(),
    createdAt: Moment,
    expiresAt: Moment,
    endedAt: Moment.nullable(),
  })
  .meta({ id: 'Impersonation' });

export const listImpersonations = defineRoute({
  operationId: 'listImpersonations',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/impersonations',
  summary: 'List visits to stores',
  description: 'The latest 50. Support sees its own; admins see everybody’s.',
  tags: ['Impersonation'],
  staff: ['support', 'admin'],
  audit: 'impersonation.listed',
  query: z.object({ storeId: StoreId.optional() }),
  responses: {
    200: z.object({ data: z.array(Impersonation) }).meta({ id: 'ImpersonationList' }),
    ...refusals,
    422: Problem,
  },
});

export const startImpersonation = defineRoute({
  operationId: 'startImpersonation',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/impersonations',
  summary: 'Visit a store’s admin',
  description:
    'Answers an address of the admin that opens the store once, within a minute. The visit only ' +
    'looks unless `elevated`, which is for admins; it never reaches the plan, payment ' +
    'credentials, staff or exports. The merchant reads of it, with the reason, in the audit log.',
  tags: ['Impersonation'],
  staff: ['support', 'admin'],
  audit: 'impersonation.started',
  body: z
    .object({
      storeId: StoreId,
      reason: ConsoleReason,
      minutes: z.int().min(5).max(SUPPORT_ACCESS_MAX_MINUTES).default(30),
      elevated: z.boolean().default(false),
    })
    .meta({ id: 'StartImpersonationRequest' }),
  responses: {
    201: z
      .object({ id: ImpersonationId, url: z.string(), expiresAt: Moment })
      .meta({ id: 'ImpersonationStarted' }),
    ...changeRefusals,
  },
});

export const endImpersonation = defineRoute({
  operationId: 'endImpersonation',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/impersonations/{impersonationId}/end',
  summary: 'End a visit',
  tags: ['Impersonation'],
  staff: ['support', 'admin'],
  audit: 'impersonation.ended',
  params: z.object({ impersonationId: ImpersonationId }),
  responses: { 204: null, ...readRefusals },
});

// --- Abuse reports (PLT-003; security §14) ---

export const AbuseReportId = typeIdSchema('abuseReport');

export const ABUSE_REPORT_CATEGORIES = [
  'fraud',
  'counterfeit',
  'intellectual_property',
  'prohibited_goods',
  'illegal_content',
  'phishing',
  'spam',
  'other',
] as const;

const ABUSE_REPORT_SOURCES = ['staff', 'public', 'signal'] as const;

export const ABUSE_REPORT_STATUSES = ['open', 'reviewing', 'resolved'] as const;

export const ABUSE_REPORT_OUTCOMES = ['dismissed', 'warned', 'suspended', 'closed'] as const;

/** What somebody says about a store, whoever writes it down. */
export const AbuseReportRequest = z.object({
  category: z.enum(ABUSE_REPORT_CATEGORIES),
  url: z.url({ protocol: /^https?$/ }).max(2000),
  details: z.string().trim().min(1).max(5000),
  reporterEmail: EmailAddress.nullable().default(null),
});

export const AbuseReport = z
  .object({
    id: AbuseReportId,
    store: z
      .object({ id: StoreId, name: z.string(), handle: z.string(), status: z.string() })
      .nullable(),
    category: z.enum(ABUSE_REPORT_CATEGORIES),
    url: z.string(),
    details: z.string(),
    reporterEmail: z.string().nullable(),
    source: z.enum(ABUSE_REPORT_SOURCES).meta({
      description:
        '`public`: from the form for everybody. `signal`: found by the platform, and no proof.',
    }),
    filedBy: z.string().nullable().meta({ description: 'The staff member who entered it.' }),
    status: z.enum(ABUSE_REPORT_STATUSES),
    assignedTo: z.string().nullable(),
    outcome: z.enum(ABUSE_REPORT_OUTCOMES).nullable(),
    resolution: z.string().nullable(),
    resolvedAt: Moment.nullable(),
    createdAt: Moment,
    otherReports: z.int().meta({ description: 'Of the same store.' }),
  })
  .meta({ id: 'AbuseReport' });

const abuseTags = ['Abuse reports'];
const abuseStaff = ['trust_safety', 'admin'] as const;
const reportParams = z.object({ reportId: AbuseReportId });

export const listAbuseReports = defineRoute({
  operationId: 'listAbuseReports',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/abuse-reports',
  summary: 'List abuse reports',
  description: 'What waits, oldest first; what is resolved, newest first.',
  tags: abuseTags,
  staff: abuseStaff,
  audit: 'abuse_report.listed',
  query: z.object({ ...pageQuery, status: z.enum(ABUSE_REPORT_STATUSES).default('open') }),
  responses: {
    200: listOf(AbuseReport).meta({ id: 'AbuseReportList' }),
    ...refusals,
    422: Problem,
  },
});

export const getAbuseReport = defineRoute({
  operationId: 'getAbuseReport',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/abuse-reports/{reportId}',
  summary: 'Get an abuse report',
  tags: abuseTags,
  staff: abuseStaff,
  audit: 'abuse_report.viewed',
  params: reportParams,
  responses: { 200: AbuseReport, ...readRefusals },
});

export const fileAbuseReport = defineRoute({
  operationId: 'fileAbuseReport',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/abuse-reports',
  summary: 'Enter a report that came another way',
  description: 'Such as by email or telephone. The store is found by the address’s hostname.',
  tags: abuseTags,
  staff: ['support', 'trust_safety', 'admin'],
  audit: 'abuse_report.filed',
  body: AbuseReportRequest.meta({ id: 'FileAbuseReportRequest' }),
  responses: { 201: AbuseReport, ...refusals, 422: Problem },
});

export const takeAbuseReport = defineRoute({
  operationId: 'takeAbuseReport',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/abuse-reports/{reportId}/actions/take',
  summary: 'Take a report to review it',
  description: 'Also from somebody else who has it, and to reopen one after an appeal.',
  tags: abuseTags,
  staff: abuseStaff,
  audit: 'abuse_report.taken',
  params: reportParams,
  responses: { 200: AbuseReport, ...readRefusals },
});

export const resolveAbuseReport = defineRoute({
  operationId: 'resolveAbuseReport',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/abuse-reports/{reportId}/actions/resolve',
  summary: 'Decide a report',
  description:
    '`suspended` and `closed` do that to the store in the same step; closing is for admins. ' +
    '`warned` records that the merchant was written to.',
  tags: abuseTags,
  staff: abuseStaff,
  audit: 'abuse_report.resolved',
  params: reportParams,
  body: z
    .object({ outcome: z.enum(ABUSE_REPORT_OUTCOMES), reason: ConsoleReason })
    .meta({ id: 'ResolveAbuseReportRequest' }),
  responses: { 200: AbuseReport, ...changeRefusals },
});

// --- Themes, flags and plans (PLT-005, PLT-006, BIL-001) ---

const ThemeCatalogEntry = z
  .object({
    id: typeIdSchema('theme'),
    slug: z.string(),
    name: z.string(),
    author: z.string(),
    status: z.enum(['available', 'retired']),
    versions: z.array(
      z.object({
        version: z.string(),
        status: z.enum(['released', 'withdrawn']),
        releasedAt: Moment,
      }),
    ),
  })
  .meta({ id: 'ConsoleTheme' });

const adminOnly = ['admin'] as const;

export const listConsoleThemes = defineRoute({
  operationId: 'listConsoleThemes',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/themes',
  summary: 'List the theme catalog',
  tags: ['Themes'],
  staff: adminOnly,
  audit: 'theme.listed',
  responses: {
    200: z.object({ data: z.array(ThemeCatalogEntry) }).meta({ id: 'ConsoleThemeList' }),
    ...refusals,
  },
});

export const setThemeStatus = defineRoute({
  operationId: 'setThemeStatus',
  surface: 'platform',
  method: 'PATCH',
  path: '/platform/v1/themes/{themeId}',
  summary: 'Offer or retire a theme',
  description: 'Stores that have a retired theme keep it; nobody can add it.',
  tags: ['Themes'],
  staff: adminOnly,
  audit: 'theme.status_changed',
  params: z.object({ themeId: ThemeCatalogEntry.shape.id }),
  body: z
    .object({ status: ThemeCatalogEntry.shape.status, reason: ConsoleReason })
    .meta({ id: 'SetThemeStatusRequest' }),
  responses: { 204: null, ...changeRefusals },
});

export const setThemeVersionStatus = defineRoute({
  operationId: 'setThemeVersionStatus',
  surface: 'platform',
  method: 'PATCH',
  path: '/platform/v1/themes/{themeId}/versions/{version}',
  summary: 'Release or withdraw a version of a theme',
  description:
    'Versions arrive with a release of the platform. A withdrawn one is not given to stores any ' +
    'more; those that have it keep it.',
  tags: ['Themes'],
  staff: adminOnly,
  audit: 'theme_version.status_changed',
  params: z.object({
    themeId: ThemeCatalogEntry.shape.id,
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
  }),
  body: z
    .object({ status: z.enum(['released', 'withdrawn']), reason: ConsoleReason })
    .meta({ id: 'SetThemeVersionStatusRequest' }),
  responses: { 204: null, ...changeRefusals },
});

const FlagRules = z
  .object({
    stores: z.array(StoreId).max(200).optional(),
    percentage: z.int().min(0).max(100).optional(),
    staff: z.boolean().optional(),
  })
  .meta({ id: 'ConsoleFlagRules' });

const Flag = z
  .object({
    key: FeatureFlagKey,
    description: z.string(),
    enabled: z.boolean(),
    rules: FlagRules.nullable().meta({ description: '`null`: everybody, while it is on.' }),
    isBroken: z
      .boolean()
      .meta({ description: 'Its stored rules cannot be read, so it is off for everybody.' }),
    updatedAt: Moment,
  })
  .meta({ id: 'ConsoleFlag' });

const flagParams = z.object({ key: FeatureFlagKey });

export const listConsoleFlags = defineRoute({
  operationId: 'listConsoleFlags',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/flags',
  summary: 'List feature flags',
  tags: ['Flags'],
  staff: adminOnly,
  audit: 'feature_flag.listed',
  responses: {
    200: z.object({ data: z.array(Flag) }).meta({ id: 'ConsoleFlagList' }),
    ...refusals,
  },
});

export const setConsoleFlag = defineRoute({
  operationId: 'setConsoleFlag',
  surface: 'platform',
  method: 'PUT',
  path: '/platform/v1/flags/{key}',
  summary: 'Create or change a feature flag',
  description: 'Every process follows at once.',
  tags: ['Flags'],
  staff: adminOnly,
  audit: 'feature_flag.changed',
  params: flagParams,
  body: z
    .object({
      description: z.string().trim().min(1).max(500),
      enabled: z.boolean(),
      rules: FlagRules.nullable(),
    })
    .meta({ id: 'SetConsoleFlagRequest' }),
  responses: { 200: Flag, ...refusals, 422: Problem },
});

export const removeConsoleFlag = defineRoute({
  operationId: 'removeConsoleFlag',
  surface: 'platform',
  method: 'DELETE',
  path: '/platform/v1/flags/{key}',
  summary: 'Remove a feature flag',
  tags: ['Flags'],
  staff: adminOnly,
  audit: 'feature_flag.removed',
  params: flagParams,
  responses: { 204: null, ...readRefusals },
});

const PLAN_VISIBILITY = ['public', 'hidden', 'legacy'] as const;

const ConsolePlan = z
  .object({
    id: typeIdSchema('plan'),
    code: z.string(),
    name: z.string(),
    version: z.int(),
    currency,
    priceMonthly: amount,
    priceAnnual: amount,
    entitlements: Entitlements,
    visibility: z.enum(PLAN_VISIBILITY),
    createdAt: Moment,
  })
  .meta({ id: 'ConsolePlan' });

export const listConsolePlans = defineRoute({
  operationId: 'listConsolePlans',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/plans',
  summary: 'List every version of every plan',
  tags: ['Plans'],
  staff: ['finance', 'admin'],
  audit: 'plan.listed',
  responses: {
    200: z.object({ data: z.array(ConsolePlan) }).meta({ id: 'ConsolePlanList' }),
    ...refusals,
  },
});

export const publishConsolePlan = defineRoute({
  operationId: 'publishConsolePlan',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/plans',
  summary: 'Publish a version of a plan',
  description:
    'Stores keep the version they have; the versions before it are not offered any more.',
  tags: ['Plans'],
  staff: adminOnly,
  audit: 'plan.published',
  body: ConsolePlan.omit({ id: true, version: true, createdAt: true }).meta({
    id: 'PublishPlanRequest',
  }),
  responses: { 201: ConsolePlan, ...refusals, 422: Problem },
});

export const setPlanVisibility = defineRoute({
  operationId: 'setPlanVisibility',
  surface: 'platform',
  method: 'PATCH',
  path: '/platform/v1/plans/{planId}',
  summary: 'Offer, hide or retire a version of a plan',
  tags: ['Plans'],
  staff: adminOnly,
  audit: 'plan.visibility_changed',
  params: z.object({ planId: ConsolePlan.shape.id }),
  body: z
    .object({ visibility: ConsolePlan.shape.visibility })
    .meta({ id: 'SetPlanVisibilityRequest' }),
  responses: { 200: ConsolePlan, ...changeRefusals },
});

// --- Staff, the audit log and the figures (PLT-007) ---

export const listPlatformStaff = defineRoute({
  operationId: 'listPlatformStaff',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/staff',
  summary: 'List platform staff',
  description:
    'Roles are granted and revoked with `pnpm platform staff`, under the access of the database: ' +
    'the API itself has no right to, so nobody becomes staff through it.',
  tags: ['Staff'],
  staff: adminOnly,
  audit: 'platform_staff.listed',
  responses: {
    200: z
      .object({
        data: z.array(
          z.object({
            userId: UserId,
            email: z.string(),
            name: z.string(),
            role: z.enum(PLATFORM_ROLES),
            isActive: z.boolean(),
            hasMfa: z.boolean(),
            updatedAt: Moment,
          }),
        ),
      })
      .meta({ id: 'PlatformStaffList' }),
    ...refusals,
  },
});

export const listPlatformAuditLog = defineRoute({
  operationId: 'listPlatformAuditLog',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/audit-log',
  summary: 'List the platform’s audit log',
  description: 'What staff, organizations and accounts did, newest first.',
  tags: ['Audit log'],
  staff: adminOnly,
  audit: 'audit_log.viewed',
  query: z.object({
    ...pageQuery,
    storeId: StoreId.optional(),
    actorId: UserId.optional(),
    staffOnly: z.stringbool().default(true),
  }),
  responses: {
    200: listOf(
      z
        .object({
          id: typeIdSchema('auditEntry'),
          occurredAt: Moment,
          actorType: z.string(),
          actorEmail: z.string().nullable(),
          action: z.string(),
          resourceId: z.string().nullable(),
          storeId: StoreId.nullable(),
          summary: z.record(z.string(), z.unknown()),
          ip: z.string().nullable(),
        })
        .meta({ id: 'PlatformAuditEntry' }),
    ).meta({ id: 'PlatformAuditEntryList' }),
    ...refusals,
    422: Problem,
  },
});

/** The figures the worker keeps for every day (`platform.daily_metrics`). */
export const PLATFORM_METRICS = [
  'accounts.created',
  'stores.created',
  'stores.activated',
  'stores.active',
  'stores.churned',
  'orders.placed',
  'orders.value',
  'revenue.recurring',
  // The way from the site to a paying store (P7.9.2). The first two are visits of the day; the
  // others say how far the accounts made on the day have come since.
  'funnel.site_visited',
  'funnel.sign_up_opened',
  'funnel.verified',
  'funnel.store_created',
  'funnel.launched',
  'funnel.first_order',
  'funnel.subscribed',
] as const;

export type PlatformMetric = (typeof PLATFORM_METRICS)[number];

export const getPlatformMetrics = defineRoute({
  operationId: 'getPlatformMetrics',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/metrics',
  summary: 'Get the platform’s figures by day',
  description:
    'Days are in UTC; the worker brings today and yesterday up to date every hour. Amounts are in ' +
    'minor units of each currency and are never added across currencies.',
  tags: ['Metrics'],
  staff: EVERYBODY,
  audit: 'metrics.viewed',
  query: z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }),
  responses: {
    200: z
      .object({
        updatedAt: Moment.nullable(),
        series: z.array(
          z.object({
            metric: z.enum(PLATFORM_METRICS),
            currency: currency.nullable(),
            points: z.array(z.object({ day: z.iso.date(), value: z.int() })),
          }),
        ),
      })
      .meta({ id: 'PlatformMetrics' }),
    ...refusals,
    422: Problem,
  },
});

export const CONSOLE_ROUTES = Object.freeze([
  listConsoleOrganizations,
  getConsoleOrganization,
  grantCredit,
  listConsoleStores,
  getConsoleStore,
  suspendConsoleStore,
  reinstateConsoleStore,
  closeConsoleStore,
  extendTrial,
  setEntitlementOverride,
  removeEntitlementOverride,
  listConsoleUsers,
  getConsoleUser,
  resetUserMfa,
  listImpersonations,
  startImpersonation,
  endImpersonation,
  listAbuseReports,
  getAbuseReport,
  fileAbuseReport,
  takeAbuseReport,
  resolveAbuseReport,
  listConsoleThemes,
  setThemeStatus,
  setThemeVersionStatus,
  listConsoleFlags,
  setConsoleFlag,
  removeConsoleFlag,
  listConsolePlans,
  publishConsolePlan,
  setPlanVisibility,
  listPlatformStaff,
  listPlatformAuditLog,
  getPlatformMetrics,
] as const);
