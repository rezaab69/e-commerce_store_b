import { z } from 'zod';

const SEVERITIES = ['info', 'low', 'moderate', 'high', 'critical'] as const;
type Severity = (typeof SEVERITIES)[number];

/** One advisory affecting the installed dependencies, as the npm registry reports it. */
export interface Advisory {
  /** The GitHub advisory identifier, `GHSA-xxxx-xxxx-xxxx`. */
  readonly id: string;
  readonly title: string;
  readonly packageName: string;
  readonly severity: Severity;
  readonly vulnerableVersions: string;
  /** null when no fixed version has been published. */
  readonly patchedVersions: string | null;
  readonly url: string;
  readonly installedVersions: readonly string[];
  /** Reached only through development dependencies: tooling, tests, builds. */
  readonly developmentOnly: boolean;
}

/**
 * A reviewed decision to accept a blocking advisory for a while, typically because no fix exists
 * and the vulnerable code cannot be reached with untrusted input. It must be reviewed again by
 * `reviewBy`, at most `maxExceptionDays` ahead (non-functional requirements, NFR-SEC-08).
 */
interface AuditException {
  /** The GitHub advisory identifier. */
  readonly advisory: string;
  readonly package: string;
  readonly reason: string;
  /** A calendar date, `YYYY-MM-DD`; the exception lapses after it. */
  readonly reviewBy: string;
}

export interface AuditPolicy {
  readonly blockingSeverities: readonly Severity[];
  readonly maxExceptionDays: number;
  readonly exceptions: readonly AuditException[];
}

interface BlockingAdvisory {
  readonly advisory: Advisory;
  /** Why an exception for this advisory does not count. */
  readonly problem?: string;
}

export interface AuditReport {
  readonly blockingSeverities: readonly Severity[];
  readonly blocking: readonly BlockingAdvisory[];
  readonly accepted: readonly { advisory: Advisory; exception: AuditException }[];
  /** Advisories below the blocking severity: listed, not blocking. */
  readonly reported: readonly Advisory[];
  readonly unusedExceptions: readonly AuditException[];
}

const pnpmAuditSchema = z.looseObject({
  advisories: z.record(
    z.string(),
    z.looseObject({
      title: z.string(),
      module_name: z.string(),
      vulnerable_versions: z.string(),
      patched_versions: z.string().nullable(),
      severity: z.enum(SEVERITIES),
      github_advisory_id: z.string(),
      url: z.string(),
      findings: z.array(z.looseObject({ version: z.string(), dev: z.boolean().optional() })),
    }),
  ),
});

/** Reads the output of `pnpm audit --json`, ordered by advisory identifier. */
export function parsePnpmAudit(output: unknown): Advisory[] {
  const parsed = pnpmAuditSchema.safeParse(output);
  if (!parsed.success) {
    throw new Error(`Unexpected output from pnpm audit --json: ${parsed.error.message}`);
  }
  const advisories = Object.values(parsed.data.advisories).map((entry) => ({
    id: entry.github_advisory_id,
    title: entry.title,
    packageName: entry.module_name,
    severity: entry.severity,
    vulnerableVersions: entry.vulnerable_versions,
    // npm writes "<0.0.0" when no version is fixed.
    patchedVersions:
      entry.patched_versions === null || entry.patched_versions === '<0.0.0'
        ? null
        : entry.patched_versions,
    url: entry.url,
    installedVersions: [...new Set(entry.findings.map((finding) => finding.version))].sort(),
    developmentOnly: entry.findings.every((finding) => finding.dev === true),
  }));
  return advisories.sort((a, b) => a.id.localeCompare(b.id));
}

const DAY_MS = 86_400_000;
const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Midnight UTC of a `YYYY-MM-DD` date, or undefined if it is not a real calendar date. */
function calendarDay(text: string): number | undefined {
  const match = CALENDAR_DATE.exec(text);
  if (match === null) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const instant = Date.UTC(year, month - 1, day);
  const date = new Date(instant);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? instant : undefined;
}

function exceptionProblem(
  exception: AuditException,
  today: Date,
  maxDays: number,
): string | undefined {
  const reviewBy = calendarDay(exception.reviewBy);
  if (reviewBy === undefined) {
    return `its exception has a review date that is not a date (YYYY-MM-DD): ${exception.reviewBy}`;
  }
  const todayStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  if (reviewBy < todayStart) return `its exception expired on ${exception.reviewBy}`;
  if (reviewBy - todayStart > maxDays * DAY_MS) {
    return `its exception runs until ${exception.reviewBy}, more than ${maxDays} days from today`;
  }
  return undefined;
}

function bySeverity(a: Advisory, b: Advisory): number {
  return (
    SEVERITIES.indexOf(b.severity) - SEVERITIES.indexOf(a.severity) ||
    a.packageName.localeCompare(b.packageName) ||
    a.id.localeCompare(b.id)
  );
}

/** Applies the policy to the advisories found on `today`. */
export function evaluateAudit(
  advisories: readonly Advisory[],
  policy: AuditPolicy,
  today: Date,
): AuditReport {
  const used = new Set<AuditException>();
  const blocking: BlockingAdvisory[] = [];
  const accepted: { advisory: Advisory; exception: AuditException }[] = [];
  const reported: Advisory[] = [];

  for (const advisory of [...advisories].sort(bySeverity)) {
    if (!policy.blockingSeverities.includes(advisory.severity)) {
      reported.push(advisory);
      continue;
    }
    const exception = policy.exceptions.find(
      (candidate) =>
        candidate.advisory === advisory.id && candidate.package === advisory.packageName,
    );
    if (exception === undefined) {
      blocking.push({ advisory });
      continue;
    }
    used.add(exception);
    const problem = exceptionProblem(exception, today, policy.maxExceptionDays);
    if (problem === undefined) accepted.push({ advisory, exception });
    else blocking.push({ advisory, problem });
  }

  return {
    blockingSeverities: policy.blockingSeverities,
    blocking,
    accepted,
    reported,
    unusedExceptions: policy.exceptions.filter((exception) => !used.has(exception)),
  };
}

export function auditPassed(report: AuditReport): boolean {
  return report.blocking.length === 0;
}

const INDENT = ' '.repeat(12);

function describeAdvisory(advisory: Advisory): string[] {
  const reach = advisory.developmentOnly ? 'development only' : 'production';
  const fix =
    advisory.patchedVersions === null
      ? 'no fixed version yet'
      : `fixed in ${advisory.patchedVersions}`;
  const versions = advisory.installedVersions.join(', ');
  return [
    `  ${advisory.severity.padEnd(10)}${advisory.packageName} ${versions} (${reach}): ${advisory.title}`,
    `${INDENT}${fix} · ${advisory.url}`,
  ];
}

export function formatAuditReport(report: AuditReport): string {
  const lines: string[] = [];
  if (report.blocking.length > 0) {
    lines.push(`Blocking (${report.blockingSeverities.join(' and ')}, without a valid exception):`);
    for (const { advisory, problem } of report.blocking) {
      lines.push(...describeAdvisory(advisory));
      if (problem !== undefined) lines.push(`${INDENT}${problem}`);
    }
  }
  if (report.accepted.length > 0) {
    lines.push('Accepted by an exception:');
    for (const { advisory, exception } of report.accepted) {
      lines.push(
        ...describeAdvisory(advisory),
        `${INDENT}review by ${exception.reviewBy}: ${exception.reason}`,
      );
    }
  }
  if (report.reported.length > 0) {
    lines.push('Reported (below the blocking severity):');
    for (const advisory of report.reported) lines.push(...describeAdvisory(advisory));
  }
  if (lines.length === 0) lines.push('No known vulnerability affects the installed dependencies.');
  for (const exception of report.unusedExceptions) {
    lines.push(`Unused exception: ${exception.advisory} for ${exception.package}`);
  }
  return lines.join('\n');
}
