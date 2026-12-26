// The member of the platform's staff behind a request to the Platform API (P7-WP4; security §13).
// The runtime cannot import modules, so it defines here what it needs of the platform module, which
// provides `StaffAccess` under the STAFF_ACCESS token.
import type { PlatformRole, RouteContract } from '@sb/contracts';
import { type AppError, appError, type Result, type Uuid } from '@sb/core';

import type { AuditActor } from '../audit/audit-log.ts';

export interface StaffContext {
  readonly userId: Uuid;
  readonly email: string;
  readonly role: PlatformRole;
}

/** Decides who a request of the console is from. */
export interface StaffAccess {
  /** `unauthenticated` without a complete session of somebody who is staff now. */
  resolve(request: {
    readonly headers: { readonly cookie?: string | undefined };
  }): Promise<Result<StaffContext, AppError>>;
}

/** Deny by default: a route names the roles that may call it. */
export function mayCall(staff: StaffContext, route: Pick<RouteContract, 'staff'>): boolean {
  return route.staff?.includes(staff.role) === true;
}

export function roleDenied(role: PlatformRole): AppError {
  return appError('forbidden', 'Your role in the platform’s staff does not allow this.', {
    meta: { role },
  });
}

/** How the audit log names them. */
export const staffActor = ({ userId }: Pick<StaffContext, 'userId'>): AuditActor => ({
  type: 'staff',
  id: userId,
});
