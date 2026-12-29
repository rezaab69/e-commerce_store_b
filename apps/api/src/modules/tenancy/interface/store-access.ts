// Who may act on a store over HTTP (P1.3.1): the tenancy module's `StoreAccess`, which the tenant
// interceptor asks before any handler of a route under `/admin/v1/stores/{storeId}` runs. The
// signed-in user is admitted through the store's organization or as a member of the store, with
// the permissions of both roles (P1-WP4); a store the user cannot enter answers exactly like one
// that does not exist (P1.3.6). A request with an API token (P8-WP1; ADR-026) or an app's (P8-WP3;
// ADR-027) is let in by the token alone, with the permissions it was given.
import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  acceptsApiToken,
  isPermission,
  type RouteContract,
  worksOutOfService,
} from '@sb/contracts';
import {
  type AppError,
  appError,
  err,
  invariant,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import { sessionTokenOf } from '../../../runtime/http/session-token.ts';
import { bearerTokenOf } from '../../../runtime/tenant/api-clients.ts';
import { ProgramAccess } from '../../../runtime/tenant/program-access.ts';
import type {
  StoreAccess,
  StoreContext,
  StoreRequest,
} from '../../../runtime/tenant/store-context.ts';
import {
  reauthenticationRequired,
  SessionAuthenticator,
  type SignedInUser,
} from '../../identity/index.ts';
import { admitVisit, SUPPORT_PERMISSIONS } from '../application/support-visit.ts';
import type { StoreStatus } from '../domain/lifecycle.ts';
import { MFA_ENROLLMENT_REQUIRED } from '../application/organizations.ts';
import type { TenancyUseCases } from '../application/use-cases.ts';
import { TENANCY_USE_CASES } from '../tenancy.tokens.ts';

const STORE_NOT_FOUND = notFoundError('Store');

const outOfService = (status: 'suspended' | 'closed'): AppError =>
  appError('store_out_of_service', `The store is ${status}: it can be read, not changed.`, {
    meta: { status },
  });

const ONE_CREDENTIAL = appError('unauthenticated', 'Send an API token or a session, not both.');

const FOR_PEOPLE = appError('forbidden', 'This is only for people: no API token can do it.');

/** Why a store in `status` refuses the route, or null when it does not (TEN-006). */
function stoppedFor(route: RouteContract, status: StoreStatus): AppError | null {
  const isStopped = status === 'suspended' || status === 'closed';
  return isStopped && !worksOutOfService(route, status) ? outOfService(status) : null;
}

type Sessions = Pick<SessionAuthenticator, 'visitor'>;

@Injectable()
export class TenancyStoreAccess implements StoreAccess {
  readonly #useCases: TenancyUseCases;
  readonly #sessions: Sessions;
  readonly #programs: Pick<ProgramAccess, 'admit'> | undefined;

  constructor(
    @Inject(TENANCY_USE_CASES) useCases: TenancyUseCases,
    @Inject(SessionAuthenticator) sessions: Sessions,
    @Optional() @Inject(ProgramAccess) programs?: Pick<ProgramAccess, 'admit'>,
  ) {
    this.#useCases = useCases;
    this.#sessions = sessions;
    this.#programs = programs;
  }

  async resolve(
    request: StoreRequest,
    storeId: Uuid,
    route: RouteContract,
  ): Promise<Result<StoreContext, AppError>> {
    const token = bearerTokenOf(request.headers.authorization);
    // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- whether a token was sent; it is looked up by its hash
    if (token !== null) return this.#program(token, request, storeId, route);
    const user = await this.#sessions.visitor(request.headers.cookie);
    if (!user.ok) return user;
    if (user.value.support !== null) return this.#visit(user.value, storeId, route);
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
    const stopped = stoppedFor(route, access.status);
    if (stopped !== null) return err(stopped);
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

  /** A program with an API token or an app's, which opens the store it is of and nothing else. */
  async #program(
    token: string,
    request: StoreRequest,
    storeId: Uuid,
    route: RouteContract,
  ): Promise<Result<StoreContext, AppError>> {
    // Which of the two would have been meant? The forgery check let the token's request through.
    if (sessionTokenOf(request.headers.cookie, route.surface) !== undefined) {
      return err(ONE_CREDENTIAL);
    }
    invariant(this.#programs !== undefined, 'A program needs somebody who lets it in');
    const admitted = await this.#programs.admit(storeId, token);
    if (!admitted.ok) return admitted;
    if (!acceptsApiToken(route)) return err(FOR_PEOPLE);
    const store = await this.#useCases.getStore.execute(storeId);
    if (!store.ok) return store;
    const stopped = stoppedFor(route, store.value.status);
    if (stopped !== null) return err(stopped);
    return ok({ storeId, actor: { kind: 'app', ...admitted.value } });
  }

  /** Platform staff on a visit (PLT-002): the one store it is for, and only what a visit may do. */
  async #visit(
    { userId, support }: SignedInUser,
    storeId: Uuid,
    route: RouteContract,
  ): Promise<Result<StoreContext, AppError>> {
    if (support?.storeId !== storeId) return err(STORE_NOT_FOUND);
    const store = await this.#useCases.getStore.execute(storeId);
    if (!store.ok) return store;
    const admitted = admitVisit(route, support);
    if (!admitted.ok) return admitted;
    const stopped = stoppedFor(route, store.value.status);
    if (stopped !== null) return err(stopped);
    return ok({
      storeId,
      actor: {
        kind: 'user',
        userId,
        organizationRole: null,
        storeRoleId: null,
        permissions: new Set(SUPPORT_PERMISSIONS),
        isSupport: true,
      },
    });
  }
}
