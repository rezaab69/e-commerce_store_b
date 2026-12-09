// The roles of platform staff (security §13): least privilege by default, one role each.
// `platform.platform_staff` checks the same list; a test keeps the two equal.

export const STAFF_ROLES = ['support', 'finance', 'trust_safety', 'admin'] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

export function isStaffRole(value: string): value is StaffRole {
  return (STAFF_ROLES as readonly string[]).includes(value);
}
