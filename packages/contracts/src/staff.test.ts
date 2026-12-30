import { describe, expect, it } from 'vitest';

import { CreateRoleRequest, UpdateRoleRequest } from './staff.ts';

describe('a role of a store’s own (IDN-012)', () => {
  it('cannot hold what makes an owner', () => {
    const accepts = (permissions: readonly string[]) =>
      CreateRoleRequest.safeParse({ name: 'Packer', permissions }).success;
    expect(accepts(['orders:read', 'orders:write'])).toBe(true);
    expect(accepts(['orders:read', 'store:transfer'])).toBe(false);
    expect(accepts(['store:close'])).toBe(false);
    expect(accepts([])).toBe(false);
  });

  it('is changed in at least one thing', () => {
    expect(UpdateRoleRequest.parse({ name: ' Packers ' })).toEqual({ name: 'Packers' });
    expect(UpdateRoleRequest.safeParse({}).success).toBe(false);
  });
});
