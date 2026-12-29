// Organizations and stores in the Admin API (API design §10.2). Every route needs a signed-in
// session. The tenant interceptor admits members to the store routes and checks their permission
// (P1.3.1, P1.4.2); the use cases check membership of organizations and the roles there.
import { Controller, Inject, Req } from '@nestjs/common';
import {
  createStore,
  getOrganization,
  getStore,
  listOrganizations,
  listStores,
  type RouteInput,
  type RouteReplyBody,
  updateOrganization,
  updateStore,
} from '@sb/contracts';
import {
  decodeTypeId,
  encodeTypeId,
  ID_PREFIXES,
  type IdPrefix,
  notFoundError,
  type Uuid,
} from '@sb/core';
import type { FastifyRequest } from 'fastify';

import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import {
  reauthenticationRequired,
  SessionAuthenticator,
  type SignedInUser,
} from '../../identity/index.ts';
import {
  MFA_ENROLLMENT_REQUIRED,
  type OrganizationWithRole,
} from '../application/organizations.ts';
import { deletionAt } from '../domain/lifecycle.ts';
import type { StoreView } from '../application/ports.ts';
import type { TenancyUseCases } from '../application/use-cases.ts';
import { TENANCY_USE_CASES } from '../tenancy.tokens.ts';

type OrganizationBody = RouteReplyBody<typeof getOrganization, 200>;
type StoreBody = RouteReplyBody<typeof getStore, 200>;

function organizationBody(organization: OrganizationWithRole): OrganizationBody {
  return {
    id: encodeTypeId(ID_PREFIXES.organization, organization.id),
    name: organization.name,
    billingEmail: organization.billingEmail,
    countryCode: organization.countryCode,
    status: organization.status,
    mfaRequired: organization.mfaRequired,
    role: organization.role,
    createdAt: organization.createdAt.toISOString(),
  };
}

/** When a closed store's data is deleted (security §9). */
export const deletesAt = ({ closedAt }: Pick<StoreView, 'closedAt'>): string | null =>
  closedAt === null ? null : deletionAt(closedAt).toISOString();

export function storeBody(store: StoreView): StoreBody {
  return {
    id: encodeTypeId(ID_PREFIXES.store, store.id),
    organizationId: encodeTypeId(ID_PREFIXES.organization, store.organizationId),
    handle: store.handle,
    name: store.name,
    status: store.status,
    countryCode: store.countryCode,
    currencyCode: store.currencyCode,
    timezone: store.timezone,
    defaultLocale: store.defaultLocale,
    primaryDomain: store.primaryDomain,
    createdAt: store.createdAt.toISOString(),
    launchedAt: store.launchedAt?.toISOString() ?? null,
    isDevelopment: store.isDevelopment,
    suspendedBy: store.suspendedBy,
    deletesAt: deletesAt(store),
  };
}

/** The UUID of a path identifier; the contract has checked its form. */
export function uuidOf(prefix: IdPrefix, id: string, resource: string): Uuid {
  const decoded = decodeTypeId(prefix, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError(resource));
  return decoded.value;
}

export const page = { nextCursor: null, hasMore: false };

@Controller()
export class TenancyController {
  readonly #useCases: TenancyUseCases;
  readonly #sessions: SessionAuthenticator;

  constructor(
    @Inject(TENANCY_USE_CASES) useCases: TenancyUseCases,
    sessions: SessionAuthenticator,
  ) {
    this.#useCases = useCases;
    this.#sessions = sessions;
  }

  @Endpoint(listOrganizations)
  async listOrganizations(
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof listOrganizations, 200>> {
    const userId = await this.#userId(request);
    const organizations = await this.#useCases.listOrganizations.execute(userId);
    return { data: organizations.map(organizationBody), page };
  }

  @Endpoint(getOrganization)
  async getOrganization(
    @ContractInput() { params }: RouteInput<typeof getOrganization>,
    @Req() request: FastifyRequest,
  ): Promise<OrganizationBody> {
    const user = await this.#user(request);
    const organizationId = uuidOf(ID_PREFIXES.organization, params.orgId, 'Organization');
    await this.#admit(user, organizationId);
    const { userId } = user;
    return organizationBody(
      orProblem(await this.#useCases.getOrganization.execute(userId, organizationId)),
    );
  }

  @Endpoint(updateOrganization)
  async updateOrganization(
    @ContractInput() { params, body }: RouteInput<typeof updateOrganization>,
    @Req() request: FastifyRequest,
  ): Promise<OrganizationBody> {
    const user = await this.#user(request);
    const organizationId = uuidOf(ID_PREFIXES.organization, params.orgId, 'Organization');
    await this.#admit(user, organizationId);
    if (body.mfaRequired !== undefined && !user.recentlyProven) {
      throw new AppErrorException(reauthenticationRequired(user));
    }
    // Whoever asks it of others has it: nobody locks themselves out.
    if (body.mfaRequired === true && !user.hasSecondFactor) {
      throw new AppErrorException(MFA_ENROLLMENT_REQUIRED);
    }
    const { userId } = user;
    return organizationBody(
      orProblem(await this.#useCases.updateOrganization.execute(userId, organizationId, body)),
    );
  }

  @Endpoint(listStores)
  async listStores(
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof listStores, 200>> {
    const userId = await this.#userId(request);
    const stores = await this.#useCases.listStores.execute(userId);
    return { data: stores.map(storeBody), page };
  }

  @Endpoint(createStore)
  async createStore(
    @ContractInput() { params, body }: RouteInput<typeof createStore>,
    @Req() request: FastifyRequest,
  ): Promise<StoreBody> {
    const user = await this.#user(request);
    const organizationId = uuidOf(ID_PREFIXES.organization, params.orgId, 'Organization');
    await this.#admit(user, organizationId);
    const { userId } = user;
    return storeBody(
      orProblem(await this.#useCases.createStore.execute(userId, organizationId, body)),
    );
  }

  // The store routes run behind the tenant interceptor, which has admitted the caller (P1.3.1).

  @Endpoint(getStore)
  async getStore(@CurrentStore() store: StoreContext): Promise<StoreBody> {
    return storeBody(orProblem(await this.#useCases.getStore.execute(store.storeId)));
  }

  @Endpoint(updateStore)
  async updateStore(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof updateStore>,
  ): Promise<StoreBody> {
    return storeBody(orProblem(await this.#useCases.updateStore.execute(store.storeId, body)));
  }

  async #user(request: FastifyRequest): Promise<SignedInUser> {
    return orProblem(await this.#sessions.authenticate(request.headers.cookie));
  }

  async #userId(request: FastifyRequest): Promise<Uuid> {
    return (await this.#user(request)).userId;
  }

  async #admit(user: SignedInUser, organizationId: Uuid): Promise<void> {
    orProblem(await this.#useCases.admitToOrganization.execute(user, organizationId));
  }
}
