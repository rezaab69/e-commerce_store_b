// The tenant of a request or job (system architecture §7.3): the store it acts on and who acts.
// The runtime cannot import modules, so it defines here what it needs from the tenancy module,
// which provides `StoreAccess` under the STORE_ACCESS token.
import type { ORGANIZATION_ROLES, Permission, RouteContract } from '@sb/contracts';
import { type AppError, appError, type Result, type Uuid } from '@sb/core';

type OrganizationRole = (typeof ORGANIZATION_ROLES)[number];

/** Who acts on the store. */
export type StoreActor =
  | {
      readonly kind: 'user';
      readonly userId: Uuid;
      /** The user's role in the store's organization; `null` for a member of the store alone. */
      readonly organizationRole: OrganizationRole | null;
      /** The user's role in the store (`store_members`); `null` when they are not a member. */
      readonly storeRoleId: Uuid | null;
      /** What the user may do in the store: the union of both roles' permissions (P1-WP4). */
      readonly permissions: ReadonlySet<Permission>;
      /**
       * A visit of platform staff (PLT-002): the user is one of the platform's people, and what they
       * do is recorded as the platform's.
       */
      readonly isSupport?: true;
    }
  /**
   * A program of the merchant's, with an API token (P8-WP1; ADR-026). It is nobody: a route about a
   * person refuses it (`acceptsApiToken`).
   */
  | {
      readonly kind: 'app';
      readonly tokenId: Uuid;
      readonly permissions: ReadonlySet<Permission>;
    }
  /** A shopper's request to the Storefront API, through the platform's storefront or another. */
  | { readonly kind: 'storefront'; readonly client: 'first_party' | 'headless' }
  | { readonly kind: 'job'; readonly job: string; readonly jobId: string }
  | { readonly kind: 'system'; readonly task: string };

/**
 * The store a request or job acts on, and its actor with the actor's permissions. Entitlements
 * are not part of it: code reads them where it needs them, through the billing module's
 * `EntitlementsService` (system architecture §7.3).
 */
export interface StoreContext {
  readonly storeId: Uuid;
  readonly actor: StoreActor;
}

/**
 * Whether the context's actor holds `permission` (API design §5). Deny by default: only a user
 * whose role grants the permission passes, and a token that was given it; jobs and system tasks are
 * not authorized this way.
 */
export function permits(context: StoreContext, permission: Permission): boolean {
  const { actor } = context;
  return (actor.kind === 'user' || actor.kind === 'app') && actor.permissions.has(permission);
}

/**
 * Who caused a change, as events and timelines record it: a person, a program with an API token, or
 * the platform itself.
 */
export function recordedActor(
  actor: StoreActor,
):
  | { readonly type: 'user' | 'app'; readonly id: Uuid }
  | { readonly type: 'system'; readonly id: null } {
  if (actor.kind === 'user') return { type: 'user', id: actor.userId };
  if (actor.kind === 'app') return { type: 'app', id: actor.tokenId };
  return { type: 'system', id: null };
}

/** The answer to a member or a token of the store that lacks the permission: 403, never 404. */
export function permissionDenied(
  permission: Permission,
  kind: StoreActor['kind'] = 'user',
): AppError {
  const who = kind === 'app' ? 'This API token' : 'Your role in this store';
  return appError('forbidden', `${who} does not allow this.`, {
    meta: { permission },
  });
}

/** What the tenant interceptor reads of a request. */
export interface StoreRequest {
  readonly headers: {
    readonly cookie?: string | undefined;
    /** An API token (`bearerTokenOf`); with one, the cookie opens nothing. */
    readonly authorization?: string | undefined;
  };
}

/** Decides whether a request may act on a store (isolation layer 1, system architecture §7.4). */
export interface StoreAccess {
  /**
   * The context of the request's API token, or of its signed-in user, in the store. `unauthenticated` without an active
   * session; `not_found` when the store does not exist or the user is not a member, the two
   * indistinguishable (P1.3.6). `store_out_of_service` for a change that a suspended or closed
   * store refuses (TEN-006).
   */
  resolve(
    request: StoreRequest,
    storeId: Uuid,
    route: RouteContract,
  ): Promise<Result<StoreContext, AppError>>;
}
