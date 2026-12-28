import { describe, expect, it } from 'vitest';

import { AUDIT_POLICY, BUDGETS, CONTRACT_DIFF_POLICY, LICENSE_POLICY } from './policy.ts';
import { parseLicenseExpression } from './spdx.ts';

describe('LICENSE_POLICY', () => {
  it('allows only valid SPDX identifiers', () => {
    for (const id of LICENSE_POLICY.allowed) {
      expect(parseLicenseExpression(id), id).toEqual({ kind: 'license', id });
    }
  });

  it('allows no strong copyleft, source-available or non-commercial license', () => {
    const forbidden = /GPL|SSPL|BUSL|Elastic|Commons-Clause|NC/;
    expect(LICENSE_POLICY.allowed.filter((id) => forbidden.test(id))).toEqual([]);
  });

  it('gives every exception a valid license expression and a reason', () => {
    for (const exception of LICENSE_POLICY.exceptions) {
      expect(parseLicenseExpression(exception.license), exception.package).toBeDefined();
      expect(exception.reason.length, exception.package).toBeGreaterThan(40);
    }
  });
});

describe('AUDIT_POLICY', () => {
  it('blocks high and critical advisories', () => {
    expect(AUDIT_POLICY.blockingSeverities).toEqual(['high', 'critical']);
  });

  it('gives every exception an advisory identifier, a reason and a review date', () => {
    for (const exception of AUDIT_POLICY.exceptions) {
      expect(exception.advisory).toMatch(/^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/);
      expect(exception.reviewBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(exception.reason.length, exception.advisory).toBeGreaterThan(40);
    }
  });
});

describe('BUDGETS', () => {
  it('enforces the 300 kB initial JavaScript of the admin (NFR-PERF-05)', () => {
    expect(BUDGETS).toContainEqual(
      expect.objectContaining({ requirement: 'NFR-PERF-05', maxGzipBytes: 300_000 }),
    );
  });
});

describe('CONTRACT_DIFF_POLICY', () => {
  it('downgrades only what API design §9 allows, and for P8-WP1 the credentials first told', () => {
    expect(CONTRACT_DIFF_POLICY.warnings.map((warning) => warning.rule)).toEqual([
      'response-property-enum-value-added',
      'response-required-property-added',
      // Remove with its entry once P8-WP1 is on main.
      'api-security-anonymous-access-removed',
    ]);
  });

  it('gives every downgraded check a reason', () => {
    for (const warning of CONTRACT_DIFF_POLICY.warnings) {
      expect(warning.reason.length, warning.rule).toBeGreaterThan(40);
    }
  });
});
