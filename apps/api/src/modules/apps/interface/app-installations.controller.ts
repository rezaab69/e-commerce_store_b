// The apps of a store in the Admin API (P8-WP3; ADR-027): letting one in, what is there, taking one
// out, and who has its page open. The tenant interceptor admits the person and opens the unit of work.
import { Controller } from '@nestjs/common';
import {
  authorizeApp,
  createAppSessionToken,
  getAppConsent,
  listAppInstallations,
  type RouteInput,
  type RouteReplyBody,
  uninstallApp,
  updateAppExtensions,
} from '@sb/contracts';
import {
  decodeTypeId,
  encodeTypeId,
  ID_PREFIXES,
  invariant,
  notFoundError,
  type Uuid,
} from '@sb/core';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { AppConsents, type AuthorizationInput } from '../application/app-consent.ts';
import { AppExtensions } from '../application/app-extensions.ts';
import { AppInstallations, type InstalledApp } from '../application/app-installations.ts';
import type { AppUser } from '../application/app-ports.ts';
import { appUuid } from './organization-apps.controller.ts';

type InstallationBody = RouteReplyBody<typeof listAppInstallations, 200>['data'][number];

function installationUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.appInstallation, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('App'));
  return decoded.value;
}

/** Programs do not let others in: `apps:manage` is no permission of one, and the rest is for people. */
function userOf({ actor }: StoreContext): AppUser {
  invariant(actor.kind === 'user', 'Only people have to do with apps');
  return { userId: actor.userId, permissions: actor.permissions };
}

const requestOf = ({
  clientId,
  ...request
}: RouteInput<typeof authorizeApp>['body']): AuthorizationInput => ({
  appId: appUuid(clientId),
  redirectUri: request.redirectUri,
  codeChallenge: request.codeChallenge,
  scope: request.scope,
  state: request.state,
});

const installationBody = ({
  app,
  canOpen,
  developer,
  installation,
}: InstalledApp): InstallationBody => ({
  id: encodeTypeId(ID_PREFIXES.appInstallation, installation.id),
  appId: encodeTypeId(ID_PREFIXES.app, app.id),
  kind: app.kind,
  name: app.name,
  developer: developer.name,
  websiteUrl: developer.websiteUrl,
  permissions: [...installation.permissions],
  isEmbedded: app.embedUrl !== null,
  canOpen,
  installedAt: installation.installedAt.toISOString(),
  lastUsedAt: installation.lastUsedAt?.toISOString() ?? null,
  extensions: installation.extensions.map((extension) => ({
    ...extension,
    isActive: installation.activeExtensions.includes(extension.handle),
  })),
});

@Controller()
export class AppInstallationsController {
  readonly #consents: AppConsents;
  readonly #extensions: AppExtensions;
  readonly #installations: AppInstallations;

  constructor(consents: AppConsents, installations: AppInstallations, extensions: AppExtensions) {
    this.#consents = consents;
    this.#extensions = extensions;
    this.#installations = installations;
  }

  @Endpoint(listAppInstallations)
  async list(
    @CurrentStore() store: StoreContext,
  ): Promise<RouteReplyBody<typeof listAppInstallations, 200>> {
    return { data: (await this.#installations.list(userOf(store))).map(installationBody) };
  }

  @Endpoint(getAppConsent)
  async consent(
    @CurrentStore() store: StoreContext,
    @ContractInput() { query }: RouteInput<typeof getAppConsent>,
  ): Promise<RouteReplyBody<typeof getAppConsent, 200>> {
    const { app, developer, extensions, installed, missing, permissions, refusalUrl } = orProblem(
      await this.#consents.consent(store.storeId, userOf(store), requestOf(query)),
    );
    return {
      app: {
        id: encodeTypeId(ID_PREFIXES.app, app.id),
        kind: app.kind,
        name: app.name,
        developer: developer.name,
        websiteUrl: developer.websiteUrl,
      },
      permissions: [...permissions],
      extensions: [...extensions],
      missing: [...missing],
      installed: installed === null ? null : { permissions: [...installed.permissions] },
      refusalUrl,
    };
  }

  @Endpoint(authorizeApp)
  async authorize(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof authorizeApp>,
  ): Promise<RouteReplyBody<typeof authorizeApp, 201>> {
    const { app, permissions, redirectUrl } = orProblem(
      await this.#consents.authorize(store.storeId, userOf(store), requestOf(body)),
    );
    noteAudit({ resourceId: app.id, name: app.name, permissions });
    return { redirectUrl };
  }

  @Endpoint(uninstallApp)
  async uninstall(@ContractInput() { params }: RouteInput<typeof uninstallApp>): Promise<void> {
    orProblem(await this.#installations.uninstall(installationUuid(params.appInstallationId)));
  }

  @Endpoint(updateAppExtensions)
  async activate(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body, params }: RouteInput<typeof updateAppExtensions>,
  ): Promise<RouteReplyBody<typeof updateAppExtensions, 200>> {
    const id = installationUuid(params.appInstallationId);
    const { active, appId } = orProblem(await this.#extensions.activate(id, body.active));
    noteAudit({ resourceId: appId, active });
    const changed = (await this.#installations.list(userOf(store))).find(
      ({ installation }) => installation.id === id,
    );
    if (changed === undefined) throw new AppErrorException(notFoundError('App'));
    return installationBody(changed);
  }

  @Endpoint(createAppSessionToken)
  async sessionToken(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof createAppSessionToken>,
  ): Promise<RouteReplyBody<typeof createAppSessionToken, 200>> {
    const made = orProblem(
      await this.#installations.sessionToken(
        store.storeId,
        userOf(store),
        installationUuid(params.appInstallationId),
      ),
    );
    return { ...made, expiresAt: made.expiresAt.toISOString() };
  }
}
