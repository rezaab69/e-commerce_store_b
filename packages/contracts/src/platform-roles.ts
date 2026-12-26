// The roles of platform staff (security §13), one each, with the least each needs. A route of the
// Platform API names the roles that may call it; everybody else is refused.

export const PLATFORM_ROLES = ['support', 'finance', 'trust_safety', 'admin'] as const;

export type PlatformRole = (typeof PLATFORM_ROLES)[number];
