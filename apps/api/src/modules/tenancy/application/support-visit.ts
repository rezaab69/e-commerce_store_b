// What a visit of platform staff may do in the store it opens (PLT-002; security §13): see what the
// merchant sees, except what is nobody else's business, and change something only when the visit was
// elevated for it. What asks the merchant to prove who they are is never a visitor's.
import {
  changesSomething,
  isPermission,
  type Permission,
  PERMISSIONS,
  type RouteContract,
  SUPPORT_EXCLUDED_PERMISSIONS,
} from '@sb/contracts';
import { type AppError, appError, err, ok, type Result } from '@sb/core';

export const SUPPORT_PERMISSIONS: readonly Permission[] = Object.freeze(
  PERMISSIONS.filter((permission) => !SUPPORT_EXCLUDED_PERMISSIONS.has(permission)),
);

const OUT_OF_REACH = appError('forbidden', 'A support visit does not reach this part of a store.', {
  meta: { reason: 'support_excluded' },
});

const ONLY_LOOKING = appError('forbidden', 'This support visit may look, not change anything.', {
  meta: { reason: 'support_read_only' },
});

export function admitVisit(
  route: RouteContract,
  { elevated }: { readonly elevated: boolean },
): Result<void, AppError> {
  const permission = route.permission ?? '';
  if (!isPermission(permission) || SUPPORT_EXCLUDED_PERMISSIONS.has(permission)) {
    return err(OUT_OF_REACH);
  }
  if (route.stepUp === true) return err(OUT_OF_REACH);
  return elevated || !changesSomething(route) ? ok(undefined) : err(ONLY_LOOKING);
}
