// Who may act on a store over HTTP (P1.3.1): the tenancy module's `StoreAccess`, which the tenant
// interceptor asks before any handler of a route under `/admin/v1/stores/{storeId}` runs. The
// signed-in user is admitted through the store's organization or as a member of the store, with
// the permissions of both roles (P1-WP4); a store the user cannot enter answers exactly like one
// that does not exist (P1.3.6).
import { Inject, Injectable } from '@nestjs/common';
import { isPermission, type RouteContract, worksOutOfService } from '@sb/contracts';
import { type AppError, appError, err, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import type {
  StoreAccess,
  StoreContext,
  StoreRequest,
} from '../../../runtime/tenant/store-context.ts';
import { reauthenticationRequired, SessionAuthenticator } from '../../identity/index.ts';
import { MFA_ENROLLMENT_REQUIRED } from '../application/organizations.ts';
import type { TenancyUseCases } from '../application/use-cases.ts';
import { TENANCY_USE_CASES } from '../tenancy.tokens.ts';

const STORE_NOT_FOUND = notFoundError('Store');

const outOfService = (status: 'suspended' | 'closed'): AppError =>
  appError('store_out_of_service', `The store is ${status}: it can be read, not changed.`, {
    meta: { status },
  });

@Injectable()
export class TenancyStoreAccess implements StoreAccess {
  readonly #useCases: TenancyUseCases;
  readonly #sessions: Pick<SessionAuthenticator, 'authenticate'>;

  constructor(
    @Inject(TENANCY_USE_CASES) useCases: TenancyUseCases,
    @Inject(SessionAuthenticator) sessions: Pick<SessionAuthenticator, 'authenticate'>,
  ) {
    this.#useCases = useCases;
    this.#sessions = sessions;
  }

  async resolve(
    request: StoreRequest,
    storeId: Uuid,
    route: RouteContract,
  ): Promise<Result<StoreContext, AppError>> {
    const user = await this.#sessions.authenticate(request.headers.cookie);
    if (!user.ok) return user;
    const { userId } = user.value;
    const access = await this.#useCases.resolveStoreAccess.execute(userId, storeId);
    if (access === null) return err(STORE_NOT_FOUND);
    if (access.mfaRequired && !user.value.hasSecondFactor) return err(MFA_ENROLLMENT_REQUIRED);
    // After the permission, which the interceptor checks: nobody confirms who they are in vain.
    const permission = route.permission ?? '';
    const mayAct = isPermission(permission) && access.permissions.has(permission);
    if (route.stepUp === true && mayAct && !user.value.recentlyProven) {
      return err(reauthenticationRequired(user.value));
    }
    const { status } = access;
    const isStopped = status === 'suspended' || status === 'closed';
    if (isStopped && !worksOutOfService(route, status)) return err(outOfService(status));
    return ok({
      storeId,
      actor: {
        kind: 'user',
        userId,
        organizationRole: access.organizationRole,
        storeRoleId: access.storeRoleId,
        permissions: access.permissions,
      },
    });
  }
}
