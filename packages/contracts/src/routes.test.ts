import { describe, expect, it } from 'vitest';

import { ACCOUNT_PERMISSION, isPermission } from './permissions.ts';
import { storeScopeOf } from './route.ts';
import { ROUTE_CONTRACTS } from './routes.ts';

describe('ROUTE_CONTRACTS', () => {
  it('includes the liveness, readiness and version routes', () => {
    expect(ROUTE_CONTRACTS.map(({ method, path }) => `${method} ${path}`)).toEqual(
      expect.arrayContaining(['GET /healthz', 'GET /readyz', 'GET /version']),
    );
  });

  it('uses each operation ID once', () => {
    const ids = ROUTE_CONTRACTS.map(({ operationId }) => operationId);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('uses each method and path once, whatever the placeholder names', () => {
    const routes = ROUTE_CONTRACTS.map(
      ({ method, path }) => `${method} ${path.replaceAll(/\{[^}]+\}/g, '{}')}`,
    );

    expect(new Set(routes).size).toBe(routes.length);
  });

  it('declares a permission on every Admin API route, and on no other (P1.4.2)', () => {
    const problems = ROUTE_CONTRACTS.flatMap((route) => {
      const { operationId, surface, permission } = route;
      if (surface !== 'admin') return permission === undefined ? [] : [operationId];
      if (storeScopeOf(route) === 'store-path') {
        return permission !== undefined && isPermission(permission) ? [] : [operationId];
      }
      return permission === ACCOUNT_PERMISSION ? [] : [operationId];
    });

    expect(problems).toEqual([]);
  });

  it('names the audit action of every changing Admin API route, and of no other (P1.5.1)', () => {
    // A POST that changes nothing says so, and is named here. Paying the platform is among them: one
    // route opens the bank's page, the other asks the bank, and the payment itself is audited.
    const calculations = ROUTE_CONTRACTS.filter(({ changesNothing }) => changesNothing);
    expect(calculations.map(({ operationId }) => operationId)).toEqual([
      'createThemePreviewSession',
      'announceThemePresence',
      'previewPlanChange',
      'payBillingInvoice',
      'confirmBillingPayment',
      'calculateOrderRefund',
      'previewEmailTemplate',
    ]);
    const problems = ROUTE_CONTRACTS.filter(({ surface, method, audit, changesNothing }) =>
      surface === 'admin' && method !== 'GET' && changesNothing !== true
        ? audit === undefined
        : audit !== undefined,
    ).map(({ operationId }) => operationId);
    const actions = ROUTE_CONTRACTS.flatMap(({ audit }) => (audit === undefined ? [] : [audit]));

    expect(problems).toEqual([]);
    expect(actions.length).toBeGreaterThan(0);
    expect(new Set(actions).size).toBe(actions.length);
  });

  it('names every change that a store out of service still takes (TEN-006)', () => {
    const working = (state: 'suspended' | 'closed') =>
      ROUTE_CONTRACTS.filter(({ worksWhile }) => worksWhile === state)
        .map(({ operationId }) => operationId)
        .toSorted();

    expect(working('suspended')).toEqual([
      'cancelSubscription',
      'changePlan',
      'closeStore',
      'resumeSubscription',
      'updateBillingDetails',
    ]);
    expect(working('closed')).toEqual(['cancelBulkJob', 'createBulkJob', 'reopenStore']);
  });

  it('cannot be changed at run time', () => {
    expect(Object.isFrozen(ROUTE_CONTRACTS)).toBe(true);
  });
});
