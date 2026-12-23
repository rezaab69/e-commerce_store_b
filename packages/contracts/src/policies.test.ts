import { describe, expect, it } from 'vitest';

import { EVENT_CATALOG, policyUpdated } from './events/index.ts';
import { getLaunchReadiness, getPaymentMode, LAUNCH_CHECKS } from './launch.ts';
import {
  Policy,
  POLICY_BODY_MAX_LENGTH,
  POLICY_ROUTES,
  POLICY_TYPES,
  ReplacePolicyRequest,
} from './policies.ts';
import { requiresIfMatch } from './route.ts';
import { ROUTE_CONTRACTS } from './routes.ts';
import { getStorefrontPolicy, StorefrontStore } from './storefront.ts';

describe('the policy routes (API design §10.2, §10.3)', () => {
  it('are registered, behind the content permissions, with If-Match on a change', () => {
    const base = '/admin/v1/stores/{storeId}/policies';
    expect(POLICY_ROUTES.map(({ method, path, permission }) => [method, path, permission])).toEqual(
      [
        ['GET', base, 'content:read'],
        ['GET', `${base}/{policyType}`, 'content:read'],
        ['PUT', `${base}/{policyType}`, 'content:write'],
        ['GET', `${base}/{policyType}/template`, 'content:write'],
      ],
    );
    expect(POLICY_ROUTES.map(requiresIfMatch)).toEqual([false, false, true, false]);
    for (const route of [...POLICY_ROUTES, getStorefrontPolicy]) {
      expect(ROUTE_CONTRACTS).toContain(route);
    }
  });

  it('take the four types only', () => {
    expect(POLICY_TYPES).toEqual(['refund', 'privacy', 'terms', 'shipping']);
    expect(getStorefrontPolicy.params.safeParse({ policyType: 'cookies' }).success).toBe(false);
  });

  it('bound the text, and answer a policy nobody has saved', () => {
    const body = (length: number) => ({ bodyHtml: 'x'.repeat(length) });
    expect(ReplacePolicyRequest.safeParse(body(POLICY_BODY_MAX_LENGTH)).success).toBe(true);
    expect(ReplacePolicyRequest.safeParse(body(POLICY_BODY_MAX_LENGTH + 1)).success).toBe(false);
    const empty = { type: 'refund', bodyHtml: '', isWritten: false, version: 1, updatedAt: null };
    expect(Policy.parse(empty)).toEqual(empty);
  });

  it('record policy.updated', () => {
    expect(EVENT_CATALOG).toContain(policyUpdated);
  });

  it('list no policy for a store answered before the field was there', () => {
    expect(StorefrontStore.shape.policies.parse(undefined)).toEqual([]);
  });
});

describe('launch readiness and the payment mode', () => {
  it('are open to everyone in the store', () => {
    expect([getLaunchReadiness.permission, getPaymentMode.permission]).toEqual([
      'store:read',
      'store:read',
    ]);
    for (const route of [getLaunchReadiness, getPaymentMode]) {
      expect(ROUTE_CONTRACTS).toContain(route);
    }
    expect(LAUNCH_CHECKS).toEqual(['products', 'payments', 'shipping', 'policies']);
  });
});
