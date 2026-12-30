// The apps in a store (P8.3.2, P8.3.3; ADR-027): what is there, taking one out, and telling the page of
// an embedded one who has it open. In the open unit of work of the store.
import { createHmac } from 'node:crypto';

import { APP_SESSION_TOKEN_SECONDS } from '@sb/contracts';
import { appError, encodeTypeId, err, ID_PREFIXES, notFoundError, ok, type Uuid } from '@sb/core';

import { extensionsOf } from './app-extensions.ts';
import { permissionsOf, secretsOf } from './app-grants.ts';
import type {
  AppDependencies,
  AppDeveloper,
  AppRecord,
  AppUser,
  InstallationRecord,
} from './app-ports.ts';
import type { Outcome } from './ports.ts';

const NOT_FOUND = notFoundError('App');

const NO_PAGE = appError('conflict', 'This app has no page in the admin.');

export interface InstalledApp {
  readonly installation: InstallationRecord;
  readonly app: AppRecord;
  readonly developer: AppDeveloper;
  readonly canOpen: boolean;
}

export interface AppSessionToken {
  readonly token: string;
  readonly expiresAt: Date;
  readonly embedUrl: string;
  readonly name: string;
}

/** Whoever opens an app acts through it, so they need all it may do. */
const mayOpen = (user: AppUser, installation: InstallationRecord, app: AppRecord): boolean =>
  permissionsOf(installation, app).every((permission) => user.permissions.has(permission));

const encoded = (value: object): string =>
  Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

/** A JWT (RFC 7519) with `HS256`, which every library reads. */
function signedJwt(claims: object, secret: string): string {
  const signed = `${encoded({ alg: 'HS256', typ: 'JWT' })}.${encoded(claims)}`;
  return `${signed}.${createHmac('sha256', secret).update(signed).digest('base64url')}`;
}

export class AppInstallations {
  readonly #deps: AppDependencies;
  readonly #issuer: string;

  /** `issuer`: the address of the admin, which signs in people. */
  constructor(deps: AppDependencies, issuer: string) {
    this.#deps = deps;
    this.#issuer = issuer;
  }

  async list(user: AppUser): Promise<readonly InstalledApp[]> {
    const installations = await this.#deps.installations().list();
    const apps = new Map(
      (
        await this.#deps.registry.transaction((records) =>
          records.apps.findMany(installations.map(({ appId }) => appId)),
        )
      ).map((app) => [app.id, app]),
    );
    const developers = await this.#deps.developers(
      [...apps.values()].map(({ organizationId }) => organizationId),
    );
    return installations.flatMap((installation) => {
      // One whose maker deleted it can do nothing any more.
      const app = apps.get(installation.appId);
      if (app === undefined) return [];
      return [
        {
          installation: {
            ...installation,
            permissions: permissionsOf(installation, app),
            extensions: extensionsOf(installation, app),
          },
          app,
          developer: developers.get(app.organizationId) ?? { name: app.name, websiteUrl: null },
          canOpen: app.embedUrl !== null && mayOpen(user, installation, app),
        },
      ];
    });
  }

  /** Answers the app's identifier, for the audit log. */
  async uninstall(id: Uuid): Outcome<{ readonly appId: Uuid }> {
    const { announce, clock, codes, installations, tokens } = this.#deps;
    const installation = await installations().find(id);
    if (installation === null) return err(NOT_FOUND);
    await tokens().end(id);
    await codes().forget({ appId: installation.appId });
    await installations().uninstall(id, clock.now());
    await announce('app.uninstalled', installation);
    return ok({ appId: installation.appId });
  }

  async sessionToken(storeId: Uuid, user: AppUser, id: Uuid): Outcome<AppSessionToken> {
    const { clock, ids, installations, registry } = this.#deps;
    const installation = await installations().find(id);
    const app =
      installation === null
        ? null
        : await registry.transaction(({ apps }) => apps.find(installation.appId));
    if (installation === null || app === null) return err(NOT_FOUND);
    if (app.embedUrl === null) return err(NO_PAGE);
    if (!mayOpen(user, installation, app)) {
      return err(appError('forbidden', 'This app may do more in the store than you may.'));
    }
    const now = Math.floor(clock.now().getTime() / 1_000);
    const [secret = ''] = await secretsOf(this.#deps, app);
    const token = signedJwt(
      {
        iss: this.#issuer,
        aud: encodeTypeId(ID_PREFIXES.app, app.id),
        dest: encodeTypeId(ID_PREFIXES.store, storeId),
        sub: encodeTypeId(ID_PREFIXES.user, user.userId),
        iat: now,
        nbf: now,
        exp: now + APP_SESSION_TOKEN_SECONDS,
        jti: ids.next(),
      },
      secret,
    );
    return ok({
      token,
      expiresAt: new Date((now + APP_SESSION_TOKEN_SECONDS) * 1_000),
      embedUrl: app.embedUrl,
      name: app.name,
    });
  }
}
