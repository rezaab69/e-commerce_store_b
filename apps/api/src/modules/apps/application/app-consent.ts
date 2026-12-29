// Letting an app into a store (P8.3.1; ADR-027): what somebody is shown before they agree, and the
// code the app gets when they do. In the open unit of work of the store.
import { APP_CODE_SECONDS, type ApiTokenPermission, isApiTokenPermission } from '@sb/contracts';
import { appError, err, ok, type Uuid, validationError } from '@sb/core';

import type { AppDependencies, AppDeveloper, AppRecord, AppUser } from './app-ports.ts';
import { APP_NOT_FOUND, inCatalogOrder } from './organization-apps.ts';
import type { Outcome } from './ports.ts';
import { storeSecret } from './store-secret.ts';

const DAY_MS = 24 * 60 * 60 * 1_000;

const NOT_AVAILABLE = appError('forbidden', 'This app cannot be installed in this store.', {
  meta: { reason: 'app_not_available' },
});

const WRONG_SCOPE = validationError([
  { path: 'scope', code: 'invalid_scope', message: 'The app is not registered for this.' },
]);

/** An authorization request, as the app sent the browser with it. */
export interface AuthorizationInput {
  readonly appId: Uuid;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly scope: string;
  readonly state: string;
}

export interface Consent {
  readonly app: AppRecord;
  readonly developer: AppDeveloper;
  readonly permissions: readonly ApiTokenPermission[];
  /** What it asks for and this person may not give. */
  readonly missing: readonly ApiTokenPermission[];
  readonly installed: { readonly permissions: readonly ApiTokenPermission[] } | null;
  readonly refusalUrl: string;
}

function answerUrl(redirectUri: string, parameters: Readonly<Record<string, string>>): string {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries(parameters)) {
    if (value !== '') url.searchParams.set(name, value);
  }
  return url.href;
}

export class AppConsents {
  readonly #deps: AppDependencies;

  constructor(deps: AppDependencies) {
    this.#deps = deps;
  }

  async consent(storeId: Uuid, user: AppUser, request: AuthorizationInput): Outcome<Consent> {
    const { developers, installations, registry } = this.#deps;
    const app = await registry.transaction(({ apps }) => apps.find(request.appId));
    // An address that is not the app's gets nobody sent to it, not even with an error.
    if (app?.redirectUrls.includes(request.redirectUri) !== true) return err(APP_NOT_FOUND);
    if (!(await this.#isAvailable(app, storeId))) return err(NOT_AVAILABLE);
    if (app.kind === 'custom') {
      const included = await this.#deps.assertIncluded(storeId);
      if (!included.ok) return included;
    }
    const permissions = requested(app, request.scope);
    if (permissions === null) return err(WRONG_SCOPE);
    const installed = await installations().ofApp(app.id);
    return ok({
      app,
      developer: (await developers([app.organizationId])).get(app.organizationId) ?? {
        name: app.name,
        websiteUrl: null,
      },
      permissions,
      missing: permissions.filter((permission) => !user.permissions.has(permission)),
      installed: installed === null ? null : { permissions: installed.permissions },
      refusalUrl: answerUrl(request.redirectUri, {
        error: 'access_denied',
        state: request.state,
      }),
    });
  }

  /** Where to send the browser, with a code. */
  async authorize(
    storeId: Uuid,
    user: AppUser,
    request: AuthorizationInput,
  ): Outcome<Pick<Consent, 'app' | 'permissions'> & { readonly redirectUrl: string }> {
    const consent = await this.consent(storeId, user, request);
    if (!consent.ok) return consent;
    const { app, missing, permissions } = consent.value;
    const [refused] = missing;
    if (refused !== undefined) {
      return err(
        appError('forbidden', 'You cannot give an app what you may not do yourself.', {
          meta: { permission: refused },
        }),
      );
    }
    const { clock, codes, ids, secrets } = this.#deps;
    const now = clock.now();
    const code = storeSecret(secrets, 'sbc', storeId);
    await codes().forget({ before: new Date(now.getTime() - DAY_MS) });
    await codes().insert({
      id: ids.next(),
      appId: app.id,
      codeHash: code.hash,
      redirectUrl: request.redirectUri,
      codeChallenge: request.codeChallenge,
      permissions,
      grantedBy: user.userId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + APP_CODE_SECONDS * 1_000),
      usedAt: null,
    });
    const redirectUrl = answerUrl(request.redirectUri, { code: code.token, state: request.state });
    return ok({ app, permissions, redirectUrl });
  }

  /** A custom app in its store; one of a partner that is not listed, in the partner's own stores. */
  async #isAvailable(app: AppRecord, storeId: Uuid): Promise<boolean> {
    if (app.kind === 'custom') return app.storeId === storeId;
    return (await this.#deps.organizationOf(storeId)) === app.organizationId;
  }
}

/** The permissions a scope names, all of the app's for an empty one; `null` for any it lacks. */
function requested(app: AppRecord, scope: string): readonly ApiTokenPermission[] | null {
  const names = scope.split(' ').filter((name) => name !== '');
  if (names.length === 0) return app.permissions;
  const known = names.filter(isApiTokenPermission);
  return known.length === names.length && known.every((name) => app.permissions.includes(name))
    ? inCatalogOrder(known)
    : null;
}
