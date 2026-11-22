// The tenant of a request or job (system architecture §7.3): the store it acts on and who acts.
// The runtime cannot import modules, so it defines here what it needs from the tenancy module,
// which provides `StoreAccess` under the STORE_ACCESS token.
import type { ORGANIZATION_ROLES } from '@sb/contracts';
import type { AppError, Result, Uuid } from '@sb/core';

type OrganizationRole = (typeof ORGANIZATION_ROLES)[number];

/** Who acts on the store. */
type StoreActor =
  | {
      readonly kind: 'user';
      readonly userId: Uuid;
      /** The user's role in the store's organization; `null` for a member of the store alone. */
      readonly organizationRole: OrganizationRole | null;
      /** The user's role in the store (`store_members`); `null` for organization members. */
      readonly storeRoleId: Uuid | null;
    }
  | { readonly kind: 'job'; readonly job: string; readonly jobId: string }
  | { readonly kind: 'system'; readonly task: string };

/**
 * The store a request or job acts on, and its actor. Permissions (P1-WP4) and entitlements
 * (P1-WP7) join it when they exist.
 */
export interface StoreContext {
  readonly storeId: Uuid;
  readonly actor: StoreActor;
}

/** What the tenant interceptor reads of a request. */
export interface StoreRequest {
  readonly headers: { readonly cookie?: string | undefined };
}

/** Decides whether a request may act on a store (isolation layer 1, system architecture §7.4). */
export interface StoreAccess {
  /**
   * The context of the request's signed-in user in the store. `unauthenticated` without an active
   * session; `not_found` when the store does not exist or the user is not a member, the two
   * indistinguishable (P1.3.6).
   */
  resolve(request: StoreRequest, storeId: Uuid): Promise<Result<StoreContext, AppError>>;
}
