// Letting an app into a store (P8.3.1; ADR-027): what somebody is shown before they agree, and the
// code the app gets when they do. In the open unit of work of the store.
import {
  APP_CODE_SECONDS,
  type ApiTokenPermission,
  type AppExtension,
  isApiTokenPermission,
} from '@sb/contracts';
import { appError, err, ok, type Uuid, validationError } from '@sb/core';

import { extensionsOf } from './app-extensions.ts';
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
  /** What it would add to the store's pages. */
  readonly extensions: readonly AppExtension[];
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
    const available = await this.#availableTo(app, storeId);
    if (available === null) return err(NOT_AVAILABLE);
    if (app.kind === 'custom') {
      const included = await this.#deps.assertIncluded(storeId);
      if (!included.ok) return included;
    }
    const permissions = requested(available.permissions, request.scope);
    if (permissions === null) return err(WRONG_SCOPE);
    const installed = await installations().ofApp(app.id);
    return ok({
      app,
      developer: (await developers([app.organizationId])).get(app.organizationId) ?? {
        name: app.name,
        websiteUrl: null,
      },
      permissions,
      extensions: available.extensions,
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
    const { app, extensions, missing, permissions } = consent.value;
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
      extensions,
      grantedBy: user.userId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + APP_CODE_SECONDS * 1_000),
      usedAt: null,
    });
    const redirectUrl = answerUrl(request.redirectUri, { code: code.token, state: request.state });
    return ok({ app, permissions, redirectUrl });
  }

  /**
   * What the app may have of this store; `null` when it cannot be installed here. A custom app is
   * for its store. One of a partner is for the partner's own stores with all it asks for, and,
   * while the marketplace has it, for every other with what was reviewed (ADR-029).
   */
  async #availableTo(
    app: AppRecord,
    storeId: Uuid,
  ): Promise<Pick<AppRecord, 'permissions' | 'extensions'> | null> {
    if (app.kind === 'custom') return app.storeId === storeId ? app : null;
    const { organizationOf, registry } = this.#deps;
    if ((await organizationOf(storeId)) === app.organizationId) return app;
    const listing = await registry.transaction(({ listings }) => listings.listed(app.id));
    if (listing === null) return null;
    const permissions = app.permissions.filter((permission) =>
      listing.permissions.includes(permission),
    );
    const extensions = extensionsOf(listing, app);
    return permissions.length === 0 ? null : { permissions, extensions };
  }
}

/** The permissions a scope names, all available for an empty one; `null` for any that is not. */
function requested(
  available: readonly ApiTokenPermission[],
  scope: string,
): readonly ApiTokenPermission[] | null {
  const names = scope.split(' ').filter((name) => name !== '');
  if (names.length === 0) return available;
  const known = names.filter(isApiTokenPermission);
  return known.length === names.length && known.every((name) => available.includes(name))
    ? inCatalogOrder(known)
    : null;
}
