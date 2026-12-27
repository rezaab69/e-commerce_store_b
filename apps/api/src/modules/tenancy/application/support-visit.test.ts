import { type RouteContract, ROUTE_CONTRACTS, SUPPORT_EXCLUDED_PERMISSIONS } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { admitVisit, SUPPORT_PERMISSIONS } from './support-visit.ts';

const route = (operationId: string): RouteContract => {
  const found = ROUTE_CONTRACTS.find((each) => each.operationId === operationId);
  if (found === undefined) throw new Error(`no route ${operationId}`);
  return found;
};
const looking = { elevated: false };
const elevated = { elevated: true };

describe('a support visit (PLT-002)', () => {
  it('shows what the merchant sees, without what is nobody else’s', () => {
    expect(SUPPORT_PERMISSIONS).toContain('orders:read');
    for (const permission of SUPPORT_EXCLUDED_PERMISSIONS) {
      expect(SUPPORT_PERMISSIONS).not.toContain(permission);
    }
  });

  it('looks, and changes something only when elevated', () => {
    expect(admitVisit(route('listProducts'), looking).ok).toBe(true);
    expect(admitVisit(route('createProduct'), looking)).toMatchObject({
      ok: false,
      error: { code: 'forbidden', meta: { reason: 'support_read_only' } },
    });
    expect(admitVisit(route('createProduct'), elevated).ok).toBe(true);
  });

  it('never reaches what is excluded, nor what asks who one is', () => {
    const refused = { ok: false, error: { meta: { reason: 'support_excluded' } } };
    for (const each of ROUTE_CONTRACTS) {
      if (each.surface !== 'admin') continue;
      const excluded = (SUPPORT_EXCLUDED_PERMISSIONS as ReadonlySet<string>).has(
        each.permission ?? '',
      );
      if (excluded || each.stepUp === true) {
        expect(admitVisit(each, elevated), each.operationId).toMatchObject(refused);
      }
    }
    // An account route has no permission of the catalog.
    expect(admitVisit(route('getMe'), elevated)).toMatchObject(refused);
  });
});
