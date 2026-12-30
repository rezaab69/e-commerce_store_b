// Who manages an organization, for the routes of other modules outside every store: its owners and
// admins, signed in as it asks for.
import { Inject, Injectable } from '@nestjs/common';
import {
  type AppError,
  decodeTypeId,
  err,
  ID_PREFIXES,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import { reauthenticationRequired, SessionAuthenticator } from '../../identity/index.ts';
import { canManage, forbidden, ORGANIZATION_NOT_FOUND } from '../application/organizations.ts';
import type { TenancyUseCases } from '../application/use-cases.ts';
import { TENANCY_USE_CASES } from '../tenancy.tokens.ts';

export interface OrganizationManager {
  readonly userId: Uuid;
  readonly organizationId: Uuid;
  readonly emailVerified: boolean;
}

@Injectable()
export class OrganizationAccess {
  readonly #useCases: Pick<TenancyUseCases, 'admitToOrganization' | 'getOrganization'>;
  readonly #sessions: Pick<SessionAuthenticator, 'authenticate'>;

  constructor(
    @Inject(TENANCY_USE_CASES) useCases: TenancyUseCases,
    @Inject(SessionAuthenticator) sessions: Pick<SessionAuthenticator, 'authenticate'>,
  ) {
    this.#useCases = useCases;
    this.#sessions = sessions;
  }

  /**
   * `not_found` for an organization the person is not of, `forbidden` for its members. With
   * `recentProof`, they must have proved who they are in the last minutes.
   */
  async manager(
    cookie: string | undefined,
    orgId: string,
    { recentProof = false }: { readonly recentProof?: boolean } = {},
  ): Promise<Result<OrganizationManager, AppError>> {
    const user = await this.#sessions.authenticate(cookie);
    if (!user.ok) return user;
    const id = decodeTypeId(ID_PREFIXES.organization, orgId);
    if (!id.ok) return err(ORGANIZATION_NOT_FOUND);
    const admitted = await this.#useCases.admitToOrganization.execute(user.value, id.value);
    if (!admitted.ok) return admitted;
    const { userId, emailVerified, recentlyProven } = user.value;
    const organization = await this.#useCases.getOrganization.execute(userId, id.value);
    if (!organization.ok) return organization;
    if (!canManage(organization.value.role)) return err(forbidden('do this'));
    if (recentProof && !recentlyProven) return err(reauthenticationRequired(user.value));
    return ok({ userId, organizationId: id.value, emailVerified });
  }
}
