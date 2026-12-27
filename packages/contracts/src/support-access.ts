// A visit of platform staff to a store's admin (PLT-002; security §13), as the admin and the API
// both read it. It opens one store for at most an hour, to look and not to change unless it was
// asked for so, and it never reaches what is nobody's business but the merchant's.
import type { Permission } from './permissions.ts';

/** The longest visit, in minutes. */
export const SUPPORT_ACCESS_MAX_MINUTES = 60;

/**
 * What no visit reaches, whether it may change things or not: who has access, the plan and how it
 * is paid for, the credentials of payment providers and apps, copies of customer data, and what
 * only the owner decides.
 */
export const SUPPORT_EXCLUDED_PERMISSIONS: ReadonlySet<Permission> = new Set([
  'store:transfer',
  'store:close',
  'staff:manage',
  'billing:manage',
  'payments:manage',
  'apps:manage',
  'orders:export',
  'customers:export',
  'customers:erase',
]);
