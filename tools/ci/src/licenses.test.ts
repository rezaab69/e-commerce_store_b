import { describe, expect, it } from 'vitest';

import {
  type InstalledPackage,
  type LicensePolicy,
  checkLicenses,
  formatLicenseReport,
  parsePnpmLicenses,
} from './licenses.ts';

const POLICY: LicensePolicy = {
  allowed: ['MIT', 'ISC', 'Apache-2.0'],
  exceptions: [
    {
      package: '@img/sharp-*',
      license: 'Apache-2.0 AND LGPL-3.0-or-later',
      reason: 'libvips, dynamically linked and unmodified',
    },
    { package: 'left-pad', license: 'WTFPL', reason: 'test exception that matches nothing' },
  ],
};

function pkg(
  name: string,
  license: string,
  versions: readonly string[] = ['1.0.0'],
): InstalledPackage {
  return { name, versions, license };
}

describe('parsePnpmLicenses', () => {
  it('flattens the output of pnpm licenses list --json, which groups packages by license', () => {
    const output = {
      MIT: [
        { name: 'a', versions: ['1.0.0', '2.0.0'], license: 'MIT', paths: ['/x'], author: 'A' },
      ],
      '(MIT OR CC0-1.0)': [{ name: 'b', versions: ['3.0.0'], license: '(MIT OR CC0-1.0)' }],
    };
    expect(parsePnpmLicenses(output)).toEqual([
      { name: 'a', versions: ['1.0.0', '2.0.0'], license: 'MIT' },
      { name: 'b', versions: ['3.0.0'], license: '(MIT OR CC0-1.0)' },
    ]);
  });

  it('rejects output of another shape, so that a pnpm change cannot pass the check silently', () => {
    expect(() => parsePnpmLicenses([{ name: 'a' }])).toThrow(/pnpm licenses/);
    expect(() => parsePnpmLicenses({ MIT: [{ name: 'a' }] })).toThrow(/pnpm licenses/);
  });
});

describe('checkLicenses', () => {
  it('passes packages whose license expression the policy permits', () => {
    const report = checkLicenses(
      [pkg('a', 'MIT'), pkg('b', '(MIT OR GPL-3.0-only)'), pkg('c', 'ISC AND Apache-2.0')],
      POLICY,
    );
    expect(report).toMatchObject({ checked: 3, violations: [], excepted: [] });
  });

  it('reports a license outside the policy', () => {
    const report = checkLicenses([pkg('a', 'MIT'), pkg('copyleft', 'AGPL-3.0-only')], POLICY);
    expect(report.violations).toEqual([
      { package: pkg('copyleft', 'AGPL-3.0-only'), problem: 'not-allowed' },
    ]);
  });

  it('reports a license that is not an SPDX expression, such as a missing one', () => {
    const report = checkLicenses(
      [pkg('custom', 'SEE LICENSE IN LICENSE.txt'), pkg('none', 'Unknown')],
      POLICY,
    );
    expect(report.violations).toEqual([
      { package: pkg('custom', 'SEE LICENSE IN LICENSE.txt'), problem: 'unrecognized' },
      { package: pkg('none', 'Unknown'), problem: 'not-allowed' },
    ]);
  });

  it('accepts a package covered by an exception for exactly its license', () => {
    const sharp = pkg('@img/sharp-win32-x64', 'Apache-2.0 AND LGPL-3.0-or-later');
    const report = checkLicenses([sharp], POLICY);
    expect(report.violations).toEqual([]);
    expect(report.excepted).toEqual([{ package: sharp, exception: POLICY.exceptions[0] }]);
  });

  it('does not apply an exception when the package changes its license', () => {
    const relicensed = pkg('@img/sharp-win32-x64', 'GPL-3.0-only');
    expect(checkLicenses([relicensed], POLICY).violations).toEqual([
      { package: relicensed, problem: 'not-allowed' },
    ]);
  });

  it('matches an exact package name, and a prefix only when the pattern ends with *', () => {
    const report = checkLicenses(
      [
        pkg('left-pad', 'WTFPL'),
        pkg('left-pad-extra', 'WTFPL'),
        pkg('@img/sharp', 'Apache-2.0 AND LGPL-3.0-or-later'),
      ],
      POLICY,
    );
    expect(report.excepted.map((entry) => entry.package.name)).toEqual(['left-pad']);
    expect(report.violations.map((entry) => entry.package.name)).toEqual([
      'left-pad-extra',
      '@img/sharp',
    ]);
  });

  it('lists exceptions that no installed package needs, so that they can be removed', () => {
    const report = checkLicenses([pkg('a', 'MIT')], POLICY);
    expect(report.unusedExceptions).toEqual(POLICY.exceptions);
  });
});

describe('formatLicenseReport', () => {
  it('summarizes a passing check and names the exceptions it applied', () => {
    const sharp = pkg('@img/sharp-linux-x64', 'Apache-2.0 AND LGPL-3.0-or-later');
    const text = formatLicenseReport(checkLicenses([pkg('a', 'MIT'), sharp], POLICY));
    expect(text).toContain('2 packages checked: every license is permitted.');
    expect(text).toContain(
      'Exception: @img/sharp-linux-x64 1.0.0 (Apache-2.0 AND LGPL-3.0-or-later): libvips, dynamically linked and unmodified',
    );
    expect(text).toContain('Unused exception: left-pad (WTFPL)');
  });

  it('names every violation with its versions and what is wrong', () => {
    const text = formatLicenseReport(
      checkLicenses(
        [pkg('copyleft', 'AGPL-3.0-only', ['1.0.0', '1.1.0']), pkg('odd', 'SEE LICENSE IN X')],
        { allowed: ['MIT'], exceptions: [] },
      ),
    );
    expect(text).toContain('2 packages checked: 2 violate the license policy.');
    expect(text).toContain('copyleft 1.0.0, 1.1.0: AGPL-3.0-only is not permitted');
    expect(text).toContain('odd 1.0.0: "SEE LICENSE IN X" is not an SPDX license expression');
  });
});
