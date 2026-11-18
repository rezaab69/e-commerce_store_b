import { describe, expect, it } from 'vitest';

import {
  type Advisory,
  type AuditPolicy,
  auditPassed,
  evaluateAudit,
  formatAuditReport,
  parsePnpmAudit,
} from './audit.ts';

const TODAY = new Date('2026-11-17T15:30:00Z');

function advisory(overrides: Partial<Advisory> = {}): Advisory {
  return {
    id: 'GHSA-aaaa-bbbb-cccc',
    title: 'Something is vulnerable',
    packageName: 'thing',
    severity: 'high',
    vulnerableVersions: '<2.0.0',
    patchedVersions: '>=2.0.0',
    url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
    installedVersions: ['1.0.0'],
    developmentOnly: true,
    ...overrides,
  };
}

function policy(exceptions: AuditPolicy['exceptions'] = []): AuditPolicy {
  return { blockingSeverities: ['high', 'critical'], maxExceptionDays: 90, exceptions };
}

describe('parsePnpmAudit', () => {
  it('reads the advisories of pnpm audit --json, ordered by advisory identifier', () => {
    const output = {
      advisories: {
        '1247710': {
          id: 1247710,
          title: 'picomatch vulnerable to ReDoS',
          module_name: 'picomatch',
          vulnerable_versions: '<=4.0.7',
          patched_versions: null,
          patched_versions_unpublished: true,
          severity: 'high',
          cwe: 'CWE-1333',
          github_advisory_id: 'GHSA-fc5q-39xc-vjpf',
          url: 'https://github.com/advisories/GHSA-fc5q-39xc-vjpf',
          findings: [
            { version: '4.0.7', paths: ['a>picomatch'], dev: false, optional: false },
            { version: '2.3.2', paths: ['b>picomatch'], dev: true, optional: false },
            { version: '4.0.7', paths: ['c>picomatch'], dev: true, optional: false },
          ],
        },
        '1102341': {
          id: 1102341,
          title: 'esbuild dev server',
          module_name: 'esbuild',
          vulnerable_versions: '<=0.24.2',
          patched_versions: '>=0.25.0',
          severity: 'moderate',
          github_advisory_id: 'GHSA-67mh-4wv8-2f99',
          url: 'https://github.com/advisories/GHSA-67mh-4wv8-2f99',
          findings: [{ version: '0.18.20', paths: ['d>esbuild'], dev: true }],
        },
      },
      metadata: { vulnerabilities: { high: 1, moderate: 1 } },
    };
    expect(parsePnpmAudit(output)).toEqual([
      {
        id: 'GHSA-67mh-4wv8-2f99',
        title: 'esbuild dev server',
        packageName: 'esbuild',
        severity: 'moderate',
        vulnerableVersions: '<=0.24.2',
        patchedVersions: '>=0.25.0',
        url: 'https://github.com/advisories/GHSA-67mh-4wv8-2f99',
        installedVersions: ['0.18.20'],
        developmentOnly: true,
      },
      {
        id: 'GHSA-fc5q-39xc-vjpf',
        title: 'picomatch vulnerable to ReDoS',
        packageName: 'picomatch',
        severity: 'high',
        vulnerableVersions: '<=4.0.7',
        patchedVersions: null,
        url: 'https://github.com/advisories/GHSA-fc5q-39xc-vjpf',
        installedVersions: ['2.3.2', '4.0.7'],
        developmentOnly: false,
      },
    ]);
  });

  it('reads the "<0.0.0" that npm writes when no version is patched as no patch', () => {
    const output = {
      advisories: {
        '1': {
          title: 't',
          module_name: 'm',
          vulnerable_versions: '*',
          patched_versions: '<0.0.0',
          severity: 'low',
          github_advisory_id: 'GHSA-1111-2222-3333',
          url: 'u',
          findings: [],
        },
      },
    };
    expect(parsePnpmAudit(output)[0]?.patchedVersions).toBeNull();
  });

  it('rejects output of another shape, such as a registry error', () => {
    expect(() => parsePnpmAudit({ error: { code: 'ERR_PNPM_AUDIT_BAD_RESPONSE' } })).toThrow(
      /pnpm audit/,
    );
  });
});

describe('evaluateAudit', () => {
  it('blocks a high or critical advisory without an exception and reports the others', () => {
    const high = advisory({ id: 'GHSA-high-0000-0000' });
    const critical = advisory({ id: 'GHSA-crit-0000-0000', severity: 'critical' });
    const moderate = advisory({ id: 'GHSA-mod0-0000-0000', severity: 'moderate' });
    const report = evaluateAudit([moderate, high, critical], policy(), TODAY);
    expect(report.blocking).toEqual([{ advisory: critical }, { advisory: high }]);
    expect(report.reported).toEqual([moderate]);
    expect(auditPassed(report)).toBe(false);
  });

  it('accepts a blocking advisory whose exception is still under review', () => {
    const exception = {
      advisory: 'GHSA-aaaa-bbbb-cccc',
      package: 'thing',
      reason: 'Only build tools pass it patterns, and those are ours.',
      reviewBy: '2026-12-17',
    };
    const report = evaluateAudit([advisory()], policy([exception]), TODAY);
    expect(report.blocking).toEqual([]);
    expect(report.accepted).toEqual([{ advisory: advisory(), exception }]);
    expect(auditPassed(report)).toBe(true);
  });

  it('accepts an exception on its review date and up to the longest period allowed', () => {
    for (const reviewBy of ['2026-11-17', '2027-02-15']) {
      const exception = {
        advisory: 'GHSA-aaaa-bbbb-cccc',
        package: 'thing',
        reason: 'r',
        reviewBy,
      };
      expect(evaluateAudit([advisory()], policy([exception]), TODAY).blocking).toEqual([]);
    }
  });

  it('blocks again once the review date has passed', () => {
    const exception = {
      advisory: 'GHSA-aaaa-bbbb-cccc',
      package: 'thing',
      reason: 'r',
      reviewBy: '2026-11-16',
    };
    expect(evaluateAudit([advisory()], policy([exception]), TODAY).blocking).toEqual([
      { advisory: advisory(), problem: 'its exception expired on 2026-11-16' },
    ]);
  });

  it('refuses an exception that reaches further than the longest period allowed', () => {
    const exception = {
      advisory: 'GHSA-aaaa-bbbb-cccc',
      package: 'thing',
      reason: 'r',
      reviewBy: '2027-02-16',
    };
    expect(evaluateAudit([advisory()], policy([exception]), TODAY).blocking).toEqual([
      {
        advisory: advisory(),
        problem: 'its exception runs until 2027-02-16, more than 90 days from today',
      },
    ]);
  });

  it('refuses an exception whose review date is not a calendar date', () => {
    for (const reviewBy of ['next month', '2026-02-30', '2026-12-1']) {
      const exception = {
        advisory: 'GHSA-aaaa-bbbb-cccc',
        package: 'thing',
        reason: 'r',
        reviewBy,
      };
      expect(evaluateAudit([advisory()], policy([exception]), TODAY).blocking).toEqual([
        {
          advisory: advisory(),
          problem: `its exception has a review date that is not a date (YYYY-MM-DD): ${reviewBy}`,
        },
      ]);
    }
  });

  it('matches an exception by advisory and package together', () => {
    const exception = {
      advisory: 'GHSA-aaaa-bbbb-cccc',
      package: 'other-thing',
      reason: 'r',
      reviewBy: '2026-12-01',
    };
    const report = evaluateAudit([advisory()], policy([exception]), TODAY);
    expect(report.blocking).toEqual([{ advisory: advisory() }]);
    expect(report.unusedExceptions).toEqual([exception]);
  });

  it('lists exceptions that match no advisory, so that they can be removed', () => {
    const exception = {
      advisory: 'GHSA-gone-0000-0000',
      package: 'thing',
      reason: 'r',
      reviewBy: '2026-12-01',
    };
    const report = evaluateAudit([], policy([exception]), TODAY);
    expect(report.unusedExceptions).toEqual([exception]);
    expect(auditPassed(report)).toBe(true);
  });
});

describe('formatAuditReport', () => {
  it('says so when no advisory affects the installed dependencies', () => {
    expect(formatAuditReport(evaluateAudit([], policy(), TODAY))).toBe(
      'No known vulnerability affects the installed dependencies.',
    );
  });

  it('lists blocking advisories first, with the reason, the paths and the fix', () => {
    const exception = {
      advisory: 'GHSA-acce-pted-0000',
      package: 'accepted',
      reason: 'Not reachable with untrusted input.',
      reviewBy: '2026-12-17',
    };
    const text = formatAuditReport(
      evaluateAudit(
        [
          advisory({ severity: 'moderate', id: 'GHSA-mode-rate-0000', packageName: 'mild' }),
          advisory({ developmentOnly: false }),
          advisory({ id: 'GHSA-acce-pted-0000', packageName: 'accepted', patchedVersions: null }),
        ],
        policy([exception]),
        TODAY,
      ),
    );
    expect(text.split('\n')).toEqual([
      'Blocking (high and critical, without a valid exception):',
      '  high      thing 1.0.0 (production): Something is vulnerable',
      '            fixed in >=2.0.0 · https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
      'Accepted by an exception:',
      '  high      accepted 1.0.0 (development only): Something is vulnerable',
      '            no fixed version yet · https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
      '            review by 2026-12-17: Not reachable with untrusted input.',
      'Reported (below the blocking severity):',
      '  moderate  mild 1.0.0 (development only): Something is vulnerable',
      '            fixed in >=2.0.0 · https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
    ]);
  });

  it('names the problem of an exception that no longer counts', () => {
    const exception = {
      advisory: 'GHSA-aaaa-bbbb-cccc',
      package: 'thing',
      reason: 'r',
      reviewBy: '2026-11-01',
    };
    const text = formatAuditReport(evaluateAudit([advisory()], policy([exception]), TODAY));
    expect(text).toContain('            its exception expired on 2026-11-01');
  });

  it('names unused exceptions', () => {
    const exception = {
      advisory: 'GHSA-gone-0000-0000',
      package: 'gone',
      reason: 'r',
      reviewBy: '2026-12-01',
    };
    expect(formatAuditReport(evaluateAudit([], policy([exception]), TODAY))).toContain(
      'Unused exception: GHSA-gone-0000-0000 for gone',
    );
  });
});
