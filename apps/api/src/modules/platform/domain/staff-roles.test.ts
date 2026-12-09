import { PLATFORM_STAFF_ROLES } from '@sb/db';
import { describe, expect, it } from 'vitest';

import { isStaffRole, STAFF_ROLES } from './staff-roles.ts';

describe('staff roles', () => {
  it('are the roles the table accepts', () => {
    expect(STAFF_ROLES).toEqual(PLATFORM_STAFF_ROLES);
  });

  it('recognizes only those roles', () => {
    expect(isStaffRole('trust_safety')).toBe(true);
    expect(isStaffRole('owner')).toBe(false);
  });
});
