import { z } from 'zod';

import { parseLicenseExpression, permits } from './spdx.ts';

/**
 * A package whose license the allow-list does not cover, accepted after review. It applies only
 * while the package keeps exactly this license, so a relicensed package is reviewed again.
 */
interface LicenseException {
  /** A package name, or a prefix followed by `*`, such as `@img/sharp-*`. */
  readonly package: string;
  /** The license expression exactly as the package declares it. */
  readonly license: string;
  readonly reason: string;
}

export interface LicensePolicy {
  /** SPDX identifiers that any dependency may use. */
  readonly allowed: readonly string[];
  readonly exceptions: readonly LicenseException[];
}

export interface InstalledPackage {
  readonly name: string;
  readonly versions: readonly string[];
  readonly license: string;
}

interface LicenseViolation {
  readonly package: InstalledPackage;
  /** `unrecognized`: the license field is not an SPDX expression, so nobody checked it. */
  readonly problem: 'not-allowed' | 'unrecognized';
}

export interface LicenseReport {
  readonly checked: number;
  readonly violations: readonly LicenseViolation[];
  readonly excepted: readonly { package: InstalledPackage; exception: LicenseException }[];
  readonly unusedExceptions: readonly LicenseException[];
}

const pnpmLicensesSchema = z.record(
  z.string(),
  z.array(z.looseObject({ name: z.string(), versions: z.array(z.string()), license: z.string() })),
);

/** Reads the output of `pnpm licenses list --json`, which groups packages by license. */
export function parsePnpmLicenses(output: unknown): InstalledPackage[] {
  const parsed = pnpmLicensesSchema.safeParse(output);
  if (!parsed.success) {
    throw new Error(`Unexpected output from pnpm licenses list --json: ${parsed.error.message}`);
  }
  return Object.values(parsed.data)
    .flat()
    .map(({ name, versions, license }) => ({ name, versions, license }));
}

function matches(pattern: string, name: string): boolean {
  return pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern;
}

/** Checks every installed package against the policy (engineering standards §11.7). */
export function checkLicenses(
  packages: readonly InstalledPackage[],
  policy: LicensePolicy,
): LicenseReport {
  const allowed = new Set(policy.allowed);
  const used = new Set<LicenseException>();
  const violations: LicenseViolation[] = [];
  const excepted: { package: InstalledPackage; exception: LicenseException }[] = [];

  for (const installed of packages) {
    const exception = policy.exceptions.find(
      (candidate) =>
        candidate.license === installed.license && matches(candidate.package, installed.name),
    );
    if (exception !== undefined) {
      used.add(exception);
      excepted.push({ package: installed, exception });
      continue;
    }
    const expression = parseLicenseExpression(installed.license);
    if (expression === undefined) violations.push({ package: installed, problem: 'unrecognized' });
    else if (!permits(expression, allowed)) {
      violations.push({ package: installed, problem: 'not-allowed' });
    }
  }

  return {
    checked: packages.length,
    violations,
    excepted,
    unusedExceptions: policy.exceptions.filter((exception) => !used.has(exception)),
  };
}

function describePackage(installed: InstalledPackage): string {
  return `${installed.name} ${installed.versions.join(', ')}`;
}

export function formatLicenseReport(report: LicenseReport): string {
  const lines =
    report.violations.length === 0
      ? [`${report.checked} packages checked: every license is permitted.`]
      : [
          `${report.checked} packages checked: ${report.violations.length} violate the license policy.`,
          ...report.violations.map(({ package: installed, problem }) =>
            problem === 'unrecognized'
              ? `  ${describePackage(installed)}: "${installed.license}" is not an SPDX license expression`
              : `  ${describePackage(installed)}: ${installed.license} is not permitted`,
          ),
          'Replace the package, or add a reviewed exception to tools/ci/src/policy.ts.',
        ];
  for (const { package: installed, exception } of report.excepted) {
    lines.push(
      `Exception: ${describePackage(installed)} (${installed.license}): ${exception.reason}`,
    );
  }
  for (const exception of report.unusedExceptions) {
    lines.push(`Unused exception: ${exception.package} (${exception.license})`);
  }
  return lines.join('\n');
}
