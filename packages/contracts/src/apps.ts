// Apps (API design §4.1; API-006; ADR-027): programs that are made once and installed store by store.
// An organization registers an app; whoever may manage the apps of a store agrees to what it may do
// there; the app then trades a code for tokens at the token endpoint (`oauth.ts`). An app does at
// most what it asked for, what that person may do, and what programs may do at all.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { listOf } from './list.ts';
import { API_TOKEN_PERMISSIONS, type ApiTokenPermission } from './permissions.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { OrganizationId, StoreId } from './tenancy.ts';
import { WEBHOOK_TOPIC_NAMES, WEBHOOK_TOPICS } from './webhooks.ts';

const partnerTags = ['Partners'];
const appTags = ['Apps'];

export const AppId = typeIdSchema('app');
const AppInstallationId = typeIdSchema('appInstallation');

/** `custom`: made for one store, for good. `partner`: for any store, once it is listed. */
export const APP_KINDS = ['custom', 'partner'] as const;

export const APP_NAME_MAX = 60;
/** How many apps an organization may have. */
export const APPS_MAX = 50;
export const APP_REDIRECT_URLS_MAX = 10;
const APP_URL_MAX = 2_000;

/** How long the secret before may go on working after a rotation, in hours. */
export const APP_SECRET_OVERLAP_HOURS_MAX = 168;

/** The last thing an app is told by a store; no subscription asks for it. */
export const APP_UNINSTALLED_TOPIC = 'app.uninstalled';

const Moment = z.iso.datetime({ offset: false, precision: 3 });

export const HttpsUrl = z.url({ protocol: /^https$/, hostname: z.regexes.domain }).max(APP_URL_MAX);

const LOOPBACK = new Set(['localhost', '127.0.0.1']);

/** `https`, or the developer's own machine while the app is being made (RFC 8252 §7.3). */
function isRedirectUrl(value: string): boolean {
  const url = URL.parse(value);
  if (url?.hash !== '' || url.username !== '' || url.password !== '') return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
}

const RedirectUrl = z
  .string()
  .max(APP_URL_MAX)
  .refine(isRedirectUrl, 'Not an https address')
  .meta({
    description: 'An `https` address without a fragment; `http` only for `localhost`.',
    examples: ['https://loyalty.example.com/oauth/callback'],
  });

const Name = z.string().trim().min(1).max(APP_NAME_MAX);

const Permissions = z
  .array(z.enum(API_TOKEN_PERMISSIONS))
  .min(1)
  .max(API_TOKEN_PERMISSIONS.length)
  .meta({ description: 'What the app asks for, and the most it is ever given.' });

/**
 * What an app adds to a store's pages, each a page of the app in a sandboxed frame (ADR-030): a
 * `block` where the merchant places it, an `embed` in a corner of every page, and a `pixel`, which
 * nobody sees and which is told what happens.
 */
export const APP_EXTENSION_KINDS = ['block', 'embed', 'pixel'] as const;
export const APP_EXTENSION_CONSENTS = ['none', 'analytics', 'marketing'] as const;
export const APP_EXTENSIONS_MAX = 10;
export const APP_EXTENSION_HANDLE_MAX = 40;

const extensionFields = {
  kind: z.enum(APP_EXTENSION_KINDS).meta({
    description:
      '`block`: where the merchant places it. `embed`: a window in a corner of every page. ' +
      '`pixel`: unseen, and told of views, carts and purchases.',
  }),
  handle: z
    .string()
    .max(APP_EXTENSION_HANDLE_MAX)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .meta({ description: 'Names it within the app, for good.', examples: ['size-guide'] }),
  name: Name,
  url: HttpsUrl.meta({ description: 'The page shown in the frame.' }),
  consent: z.enum(APP_EXTENSION_CONSENTS).meta({
    description:
      'What a visitor agrees to before anything is asked of the app, where the store asks. A ' +
      'block has `none`; a pixel always needs one.',
  }),
};

export const AppExtension = z.object(extensionFields).meta({ id: 'AppExtension' });
export type AppExtension = z.output<typeof AppExtension>;

const Extensions = z
  .array(
    z
      .strictObject(extensionFields)
      .refine(({ consent, kind }) => kind !== 'pixel' || consent !== 'none', {
        path: ['consent'],
        error: 'A pixel needs consent',
      })
      .refine(({ consent, kind }) => kind !== 'block' || consent === 'none', {
        path: ['consent'],
        error: 'A block asks for no consent',
      }),
  )
  .max(APP_EXTENSIONS_MAX)
  .refine((all) => new Set(all.map(({ handle }) => handle)).size === all.length, {
    error: 'Every handle once',
  });

const TOPIC_NAMES: ReadonlySet<string> = new Set(WEBHOOK_TOPIC_NAMES);

const Events = z
  .strictObject({
    url: HttpsUrl,
    topics: z
      .array(z.string().refine((topic) => TOPIC_NAMES.has(topic), 'No such topic'))
      .max(WEBHOOK_TOPICS.length),
  })
  .meta({
    id: 'AppEvents',
    description:
      'Where the app hears of events of the stores it is installed in, signed with its client ' +
      `secret, and of which. \`${APP_UNINSTALLED_TOPIC}\` always comes, last.`,
  });

/** The topics whose data the permissions cover. */
export function topicsWithin(
  topics: readonly string[],
  permissions: readonly ApiTokenPermission[],
): readonly string[] {
  return WEBHOOK_TOPICS.filter(
    ({ topic, permission }) => topics.includes(topic) && permissions.includes(permission),
  ).map(({ topic }) => topic);
}

const App = z
  .object({
    id: AppId.meta({ description: 'Also its OAuth `client_id`.' }),
    organizationId: OrganizationId,
    kind: z.enum(APP_KINDS),
    storeId: StoreId.nullable().meta({ description: 'The one store of a custom app.' }),
    name: z.string(),
    permissions: z.array(z.string()),
    redirectUrls: z.array(z.string()),
    embedUrl: z.string().nullable().meta({
      description: 'The page the admin shows in a frame; null for an app without one.',
    }),
    events: z.object({ url: z.string(), topics: z.array(z.string()) }).nullable(),
    extensions: z.array(AppExtension).meta({ description: 'What it adds to a store’s pages.' }),
    secretHint: z.string().meta({ description: 'The last four characters of the client secret.' }),
    previousSecretExpiresAt: Moment.nullable(),
    createdAt: Moment,
    updatedAt: Moment,
  })
  .meta({ id: 'App' });

const AppWithSecret = z
  .object({
    app: App,
    clientSecret: z.string().meta({
      description:
        'Proves the app at the token endpoint and signs its events and session tokens. It is ' +
        'answered this once.',
    }),
  })
  .meta({ id: 'AppWithSecret' });

const definition = {
  name: Name,
  permissions: Permissions,
  redirectUrls: z.array(RedirectUrl).min(1).max(APP_REDIRECT_URLS_MAX),
  embedUrl: HttpsUrl.nullable(),
  events: Events.nullable(),
  extensions: Extensions,
};

export const CreateAppRequest = z
  .strictObject({
    ...definition,
    embedUrl: definition.embedUrl.default(null),
    events: definition.events.default(null),
    extensions: definition.extensions.default([]),
    storeId: StoreId.nullable()
      .default(null)
      .meta({
        description:
          'The store a custom app is for, one of the organization’s. Without it the app is a ' +
          'partner’s, which needs a partner profile.',
      }),
  })
  .meta({ id: 'CreateAppRequest' });

export const UpdateAppRequest = z
  .strictObject({
    name: definition.name.optional(),
    permissions: definition.permissions.optional(),
    redirectUrls: definition.redirectUrls.optional(),
    embedUrl: definition.embedUrl.optional(),
    events: definition.events.optional(),
    extensions: definition.extensions.optional(),
  })
  .meta({
    id: 'UpdateAppRequest',
    description:
      'What is left out stays. A store gives nothing more until somebody there agrees again.',
  });

const Partner = z
  .object({
    name: z.string(),
    contactEmail: z.string(),
    websiteUrl: z.string().nullable(),
    createdAt: Moment,
  })
  .meta({
    id: 'Partner',
    description: 'What merchants see of whoever makes an app or a theme.',
  });

const UpdatePartnerRequest = z
  .strictObject({
    name: Name,
    contactEmail: z.email().max(254),
    websiteUrl: HttpsUrl.nullable().default(null),
  })
  .meta({ id: 'UpdatePartnerRequest' });

const AppInstallation = z
  .object({
    id: AppInstallationId,
    appId: AppId,
    kind: z.enum(APP_KINDS),
    name: z.string(),
    developer: z.string().meta({ description: 'The partner, or the organization itself.' }),
    websiteUrl: z.string().nullable(),
    permissions: z.array(z.string()).meta({ description: 'What it may do in this store.' }),
    isEmbedded: z.boolean(),
    canOpen: z.boolean().meta({
      description:
        'Whether the caller may open its page here: only who may do everything the app may.',
    }),
    installedAt: Moment,
    lastUsedAt: Moment.nullable().meta({
      description: 'When it last fetched a token: up to an hour behind.',
    }),
    extensions: z.array(z.object({ ...extensionFields, isActive: z.boolean() })).meta({
      description:
        'What it adds to the store’s pages, as somebody of the store agreed. `isActive`: an ' +
        'embed or a pixel that is switched on; a block appears where it is placed.',
    }),
  })
  .meta({ id: 'AppInstallation' });

/** The parameters of an authorization request (RFC 6749 §4.1.1, RFC 7636 §4.3), as the app sent them. */
export const AuthorizationRequest = z.strictObject({
  clientId: AppId,
  redirectUri: z.string().max(APP_URL_MAX),
  codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  codeChallengeMethod: z.literal('S256'),
  scope: z
    .string()
    .max(2_000)
    .default('')
    .meta({ description: 'Permissions, by spaces; without any, all the app is registered with.' }),
  state: z.string().max(1_000).default(''),
});

const AppConsent = z
  .object({
    app: z.object({
      id: AppId,
      kind: z.enum(APP_KINDS),
      name: z.string(),
      developer: z.string(),
      websiteUrl: z.string().nullable(),
    }),
    permissions: z.array(z.string()).meta({ description: 'What it would be given.' }),
    extensions: z.array(AppExtension).meta({
      description: 'What it would add to the store’s pages.',
    }),
    missing: z.array(z.string()).meta({
      description: 'What it asks for and the caller may not give; with any, they cannot agree.',
    }),
    installed: z
      .object({ permissions: z.array(z.string()) })
      .nullable()
      .meta({ description: 'What it may do already, when it is installed.' }),
    refusalUrl: z.string().meta({ description: 'Where to go when the caller says no.' }),
  })
  .meta({ id: 'AppConsent' });

const organizationParams = z.object({ orgId: OrganizationId });
const appParams = organizationParams.extend({ appId: AppId });
const storeParams = z.object({ storeId: StoreId });
const installationParams = storeParams.extend({ appInstallationId: AppInstallationId });

const PARTNER_PATH = '/admin/v1/organizations/{orgId}/partner';
const APPS_PATH = '/admin/v1/organizations/{orgId}/apps';
const ONE_APP_PATH = `${APPS_PATH}/{appId}` as const;
const INSTALLATIONS_PATH = '/admin/v1/stores/{storeId}/app-installations';
const AUTHORIZATIONS_PATH = '/admin/v1/stores/{storeId}/app-authorizations';
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const getPartner = defineRoute({
  operationId: 'getPartner',
  surface: 'admin',
  method: 'GET',
  path: PARTNER_PATH,
  summary: 'Get the partner profile of an organization',
  description: 'Owners and admins of the organization only. 404 when it is not a partner.',
  tags: partnerTags,
  permission: 'account',
  params: organizationParams,
  responses: { 200: Partner, ...refusals },
});

export const updatePartner = defineRoute({
  operationId: 'updatePartner',
  surface: 'admin',
  method: 'PUT',
  path: PARTNER_PATH,
  summary: 'Become a partner, or change the profile',
  description:
    'Opens apps for many stores and development stores to the organization. Its owners and admins ' +
    'only, with a verified email address.',
  tags: partnerTags,
  permission: 'account',
  audit: 'partner.updated',
  params: organizationParams,
  body: UpdatePartnerRequest,
  responses: { 200: Partner, ...refusals, 422: Problem },
});

export const listApps = defineRoute({
  operationId: 'listApps',
  surface: 'admin',
  method: 'GET',
  path: APPS_PATH,
  summary: 'List the apps an organization makes',
  tags: appTags,
  permission: 'account',
  params: organizationParams,
  responses: { 200: listOf(App).meta({ id: 'AppList' }), ...refusals },
});

export const createApp = defineRoute({
  operationId: 'createApp',
  surface: 'admin',
  method: 'POST',
  path: APPS_PATH,
  summary: 'Register an app',
  description: `Needs a recent sign-in. An organization has at most ${String(APPS_MAX)}.`,
  tags: appTags,
  permission: 'account',
  audit: 'app.created',
  idempotency: 'never',
  params: organizationParams,
  body: CreateAppRequest,
  responses: { 201: AppWithSecret, ...refusals, 409: Problem, 422: Problem },
});

export const updateApp = defineRoute({
  operationId: 'updateApp',
  surface: 'admin',
  method: 'PATCH',
  path: ONE_APP_PATH,
  summary: 'Change an app',
  description: 'Needs a recent sign-in.',
  tags: appTags,
  permission: 'account',
  audit: 'app.updated',
  params: appParams,
  body: UpdateAppRequest,
  responses: { 200: App, ...refusals, 422: Problem },
});

export const rotateAppSecret = defineRoute({
  operationId: 'rotateAppSecret',
  surface: 'admin',
  method: 'POST',
  path: `${ONE_APP_PATH}/rotate-secret`,
  summary: 'Give an app a new client secret',
  description:
    'The one in use still proves the app, and signs its events beside the new one, for ' +
    '`overlapHours`. Needs a recent sign-in.',
  tags: appTags,
  permission: 'account',
  audit: 'app.secret_rotated',
  idempotency: 'never',
  params: appParams,
  body: z
    .strictObject({ overlapHours: z.int().min(0).max(APP_SECRET_OVERLAP_HOURS_MAX).default(24) })
    .meta({ id: 'RotateAppSecretRequest' }),
  responses: { 200: AppWithSecret, ...refusals, 422: Problem },
});

export const deleteApp = defineRoute({
  operationId: 'deleteApp',
  surface: 'admin',
  method: 'DELETE',
  path: ONE_APP_PATH,
  summary: 'Delete an app',
  description: 'Every token of it stops at once, in every store. Needs a recent sign-in.',
  tags: appTags,
  permission: 'account',
  audit: 'app.deleted',
  params: appParams,
  responses: { 204: null, ...refusals },
});

export const listAppInstallations = defineRoute({
  operationId: 'listAppInstallations',
  surface: 'admin',
  method: 'GET',
  path: INSTALLATIONS_PATH,
  summary: 'List the apps of a store',
  tags: appTags,
  permission: 'store:read',
  personOnly: true,
  params: storeParams,
  responses: {
    200: z.object({ data: z.array(AppInstallation) }).meta({ id: 'AppInstallationList' }),
    ...refusals,
  },
});

export const uninstallApp = defineRoute({
  operationId: 'uninstallApp',
  surface: 'admin',
  method: 'DELETE',
  path: `${INSTALLATIONS_PATH}/{appInstallationId}`,
  summary: 'Uninstall an app',
  description:
    'Its tokens stop at once, and it is told. Works without a fresh proof of who is there, and ' +
    'while the store is out of service.',
  tags: appTags,
  permission: 'apps:manage',
  audit: 'app.uninstalled',
  worksWhile: 'closed',
  params: installationParams,
  responses: { 204: null, ...refusals },
});

export const updateAppExtensions = defineRoute({
  operationId: 'updateAppExtensions',
  surface: 'admin',
  method: 'PUT',
  path: `${INSTALLATIONS_PATH}/{appInstallationId}/extensions`,
  summary: 'Switch on what an app adds to every page',
  description:
    'The embeds and pixels that shoppers get from now on; all others of the app are off. A block ' +
    'is no part of it: it appears where a theme’s template has it.',
  tags: appTags,
  permission: 'apps:manage',
  audit: 'app.extensions_updated',
  params: installationParams,
  body: z
    .strictObject({
      active: z.array(extensionFields.handle).max(APP_EXTENSIONS_MAX),
    })
    .meta({ id: 'UpdateAppExtensionsRequest' }),
  responses: { 200: AppInstallation, ...refusals, 422: Problem },
});

export const createAppSessionToken = defineRoute({
  operationId: 'createAppSessionToken',
  surface: 'admin',
  method: 'POST',
  path: `${INSTALLATIONS_PATH}/{appInstallationId}/session-token`,
  summary: 'Tell an app’s page who is there',
  description:
    'A JWT for the app (`HS256` with its client secret, one minute): `aud` the app, `dest` the ' +
    'store, `sub` the person. The admin hands it to the page in its frame.',
  tags: appTags,
  permission: 'store:read',
  personOnly: true,
  changesNothing: true,
  idempotency: 'never',
  params: installationParams,
  responses: {
    200: z
      .object({ token: z.string(), expiresAt: Moment, embedUrl: z.string(), name: z.string() })
      .meta({ id: 'AppSessionToken' }),
    ...refusals,
  },
});

export const getAppConsent = defineRoute({
  operationId: 'getAppConsent',
  surface: 'admin',
  method: 'GET',
  path: AUTHORIZATIONS_PATH,
  summary: 'What an app asks for',
  description:
    'Checks an authorization request before it is shown. One that is not the app’s own (an ' +
    'unknown client or redirect address) answers 404, and nobody is sent anywhere.',
  tags: appTags,
  permission: 'apps:manage',
  params: storeParams,
  query: AuthorizationRequest,
  responses: { 200: AppConsent, ...refusals, 422: Problem },
});

export const authorizeApp = defineRoute({
  operationId: 'authorizeApp',
  surface: 'admin',
  method: 'POST',
  path: AUTHORIZATIONS_PATH,
  summary: 'Let an app into a store',
  description:
    'Answers where to send the browser: the app’s redirect address with a code that works once, ' +
    'within a minute. The app is installed when it trades the code.',
  tags: appTags,
  permission: 'apps:manage',
  audit: 'app.authorized',
  stepUp: true,
  idempotency: 'never',
  params: storeParams,
  body: AuthorizationRequest.meta({ id: 'AuthorizeAppRequest' }),
  responses: {
    201: z.object({ redirectUrl: z.string() }).meta({ id: 'AppAuthorization' }),
    ...refusals,
    422: Problem,
  },
});

export const APP_ROUTES = Object.freeze([
  getPartner,
  updatePartner,
  listApps,
  createApp,
  updateApp,
  rotateAppSecret,
  deleteApp,
  listAppInstallations,
  uninstallApp,
  updateAppExtensions,
  createAppSessionToken,
  getAppConsent,
  authorizeApp,
] as const);
