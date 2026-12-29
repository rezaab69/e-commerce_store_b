/** The API surfaces of API design §1. Each has its own base path and its own OpenAPI document. */
export const API_SURFACE_NAMES = [
  'system',
  'auth',
  'admin',
  'storefront',
  'platform',
  'webhooks',
  'oauth',
] as const;

export type ApiSurface = (typeof API_SURFACE_NAMES)[number];

export interface ApiSurfaceInfo {
  readonly title: string;
  readonly description: string;
  /** The path prefix of every route of the surface; `null` for the system routes. */
  readonly basePath: `/${string}` | null;
}

export const API_SURFACES: Readonly<Record<ApiSurface, ApiSurfaceInfo>> = Object.freeze({
  system: {
    title: 'System API',
    description:
      'Liveness, readiness and version of the API process, for load balancers and operators.',
    basePath: null,
  },
  auth: {
    title: 'Auth API',
    description:
      'Sign-up, sign-in and sessions of merchants and their staff. Browsers call it from the ' +
      'admin’s origin only; a request that changes something must also send ' +
      '`X-Requested-With` (any value). Every response carries `RateLimit-Limit`, ' +
      '`RateLimit-Remaining` and `RateLimit-Reset`.',
    basePath: '/auth/v1',
  },
  admin: {
    title: 'Admin API',
    description:
      'Everything the admin does. Store resources are addressed by `{storeId}`. Browsers call it ' +
      'from the admin’s origin only; a request that changes something must also send ' +
      '`X-Requested-With` (any value). Every response carries `RateLimit-Limit`, ' +
      '`RateLimit-Remaining` and `RateLimit-Reset`.',
    basePath: '/admin/v1',
  },
  storefront: {
    title: 'Storefront API',
    description:
      'The catalog and theme of one store, for the platform’s storefront and headless ones. The ' +
      'store is the credential’s: a headless storefront sends its publishable key as ' +
      '`X-Publishable-Key`, from any origin the key allows, without cookies. Responses carry an ' +
      '`ETag`, answer 304 to a matching `If-None-Match`, and list their cache tags in ' +
      '`X-Cache-Tags`.',
    basePath: '/storefront/v1',
  },
  platform: {
    title: 'Platform API',
    description: 'The back end of the internal platform console.',
    basePath: '/platform/v1',
  },
  webhooks: {
    title: 'Inbound webhooks',
    description: 'Notifications from payment, billing, email and domain providers.',
    basePath: '/webhooks',
  },
  oauth: {
    title: 'OAuth token endpoint',
    description:
      'Where an installed app trades its code and its refresh tokens (RFC 6749, RFC 7009). It takes ' +
      'a form or JSON, and answers the errors of the standard.',
    basePath: '/oauth/v1',
  },
});

/** The surface whose base path contains `path`, or `system` when no base path does. */
export function surfaceOfPath(path: string): ApiSurface {
  for (const surface of API_SURFACE_NAMES) {
    const { basePath } = API_SURFACES[surface];
    if (basePath !== null && (path === basePath || path.startsWith(`${basePath}/`))) {
      return surface;
    }
  }
  return 'system';
}
