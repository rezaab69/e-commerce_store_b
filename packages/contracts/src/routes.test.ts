import { describe, expect, it } from 'vitest';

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

  it('cannot be changed at run time', () => {
    expect(Object.isFrozen(ROUTE_CONTRACTS)).toBe(true);
  });
});
