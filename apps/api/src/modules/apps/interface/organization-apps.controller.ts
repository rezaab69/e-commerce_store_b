// The apps an organization makes, in the Admin API (P8-WP3; ADR-027): its owners and admins, who proved
// who they are for whatever changes an app.
import { Controller, Req } from '@nestjs/common';
import {
  createApp,
  deleteApp,
  listApps,
  rotateAppSecret,
  type RouteInput,
  type RouteReplyBody,
  updateApp,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';
import type { FastifyRequest } from 'fastify';

import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import { OrganizationAccess, type OrganizationManager } from '../../tenancy/index.ts';
import type { AppRecord } from '../application/app-ports.ts';
import {
  APP_NOT_FOUND,
  type AppWithSecret,
  OrganizationApps,
} from '../application/organization-apps.ts';

type AppBody = RouteReplyBody<typeof updateApp, 200>;
type SecretBody = RouteReplyBody<typeof rotateAppSecret, 200>;

export function appUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.app, id);
  if (!decoded.ok) throw new AppErrorException(APP_NOT_FOUND);
  return decoded.value;
}

function storeUuid(id: string | null): Uuid | null {
  if (id === null) return null;
  const decoded = decodeTypeId(ID_PREFIXES.store, id);
  invariant(decoded.ok, 'The contract checks identifiers');
  return decoded.value;
}

const appBody = (app: AppRecord): AppBody => ({
  id: encodeTypeId(ID_PREFIXES.app, app.id),
  organizationId: encodeTypeId(ID_PREFIXES.organization, app.organizationId),
  kind: app.kind,
  storeId: app.storeId === null ? null : encodeTypeId(ID_PREFIXES.store, app.storeId),
  name: app.name,
  permissions: [...app.permissions],
  redirectUrls: [...app.redirectUrls],
  embedUrl: app.embedUrl,
  events: app.events === null ? null : { url: app.events.url, topics: [...app.events.topics] },
  extensions: [...app.extensions],
  secretHint: app.secretHint,
  previousSecretExpiresAt: app.previousSecret?.until.toISOString() ?? null,
  createdAt: app.createdAt.toISOString(),
  updatedAt: app.updatedAt.toISOString(),
});

const secretBody = ({ app, clientSecret }: AppWithSecret): SecretBody => ({
  app: appBody(app),
  clientSecret,
});

@Controller()
export class OrganizationAppsController {
  readonly #apps: OrganizationApps;
  readonly #access: Pick<OrganizationAccess, 'manager'>;

  constructor(apps: OrganizationApps, access: OrganizationAccess) {
    this.#apps = apps;
    this.#access = access;
  }

  @Endpoint(listApps)
  async list(
    @ContractInput() { params }: RouteInput<typeof listApps>,
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof listApps, 200>> {
    const { organizationId } = orProblem(
      await this.#access.manager(request.headers.cookie, params.orgId),
    );
    const apps = await this.#apps.list(organizationId);
    return { data: apps.map(appBody), page: { nextCursor: null, hasMore: false } };
  }

  @Endpoint(createApp)
  async create(
    @ContractInput() { params, body }: RouteInput<typeof createApp>,
    @Req() request: FastifyRequest,
  ): Promise<SecretBody> {
    const manager = await this.#proven(request, params.orgId);
    return secretBody(
      orProblem(await this.#apps.create(manager, { ...body, storeId: storeUuid(body.storeId) })),
    );
  }

  @Endpoint(updateApp)
  async update(
    @ContractInput() { params, body }: RouteInput<typeof updateApp>,
    @Req() request: FastifyRequest,
  ): Promise<AppBody> {
    const manager = await this.#proven(request, params.orgId);
    return appBody(orProblem(await this.#apps.update(manager, appUuid(params.appId), body)));
  }

  @Endpoint(rotateAppSecret)
  async rotate(
    @ContractInput() { params, body }: RouteInput<typeof rotateAppSecret>,
    @Req() request: FastifyRequest,
  ): Promise<SecretBody> {
    const manager = await this.#proven(request, params.orgId);
    return secretBody(
      orProblem(await this.#apps.rotateSecret(manager, appUuid(params.appId), body.overlapHours)),
    );
  }

  @Endpoint(deleteApp)
  async delete(
    @ContractInput() { params }: RouteInput<typeof deleteApp>,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    const manager = await this.#proven(request, params.orgId);
    orProblem(await this.#apps.delete(manager, appUuid(params.appId)));
  }

  async #proven(request: FastifyRequest, orgId: string): Promise<OrganizationManager> {
    return orProblem(
      await this.#access.manager(request.headers.cookie, orgId, { recentProof: true }),
    );
  }
}
