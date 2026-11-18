import { z } from 'zod';

const COVERAGE_METRICS = ['lines', 'branches', 'functions', 'statements'] as const;
type CoverageMetric = (typeof COVERAGE_METRICS)[number];

/** Percentages per metric. */
export type CoverageFigures = Readonly<Record<CoverageMetric, number>>;

export interface PackageCoverage {
  readonly name: string;
  /** The floors the package declares in `test.coverage.thresholds`; undefined if none. */
  readonly floors: Partial<CoverageFigures> | undefined;
  /** What its last test run reached; undefined if it wrote no report. */
  readonly actual: CoverageFigures | undefined;
}

export interface CoverageRow extends PackageCoverage {
  readonly problems: readonly string[];
}

// Istanbul writes "Unknown" when a metric has nothing to cover.
const percentage = z.union([z.number(), z.literal('Unknown').transform(() => 100)]);
const metricSchema = z.looseObject({ pct: percentage });
const summarySchema = z.looseObject({
  total: z.looseObject({
    lines: metricSchema,
    branches: metricSchema,
    functions: metricSchema,
    statements: metricSchema,
  }),
});

/** Reads `coverage/coverage-summary.json`, which Vitest's `json-summary` reporter writes. */
export function parseCoverageSummary(json: unknown): CoverageFigures {
  const parsed = summarySchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(`Unexpected coverage summary: ${parsed.error.message}`);
  }
  const { total } = parsed.data;
  return {
    lines: total.lines.pct,
    branches: total.branches.pct,
    functions: total.functions.pct,
    statements: total.statements.pct,
  };
}

const thresholdsSchema = z.object({
  test: z.object({
    coverage: z.object({
      thresholds: z.looseObject({
        lines: z.number().optional(),
        branches: z.number().optional(),
        functions: z.number().optional(),
        statements: z.number().optional(),
      }),
    }),
  }),
});

/** The floors of a Vitest configuration object (`test.coverage.thresholds`). */
export function readCoverageFloors(config: unknown): Partial<CoverageFigures> | undefined {
  const parsed = thresholdsSchema.safeParse(config);
  if (!parsed.success) return undefined;
  const floors: Partial<Record<CoverageMetric, number>> = {};
  for (const metric of COVERAGE_METRICS) {
    const floor = parsed.data.test.coverage.thresholds[metric];
    if (floor !== undefined) floors[metric] = floor;
  }
  return Object.keys(floors).length === 0 ? undefined : floors;
}

function percent(value: number): string {
  return `${Number(value.toFixed(2))}%`;
}

function problemsOf({ floors, actual }: PackageCoverage): string[] {
  const problems: string[] = [];
  if (floors === undefined) {
    problems.push('declares no coverage floors (test.coverage.thresholds in vitest.config.ts)');
  } else {
    for (const metric of COVERAGE_METRICS) {
      if (floors[metric] === undefined) problems.push(`declares no floor for ${metric}`);
    }
  }
  if (actual === undefined) {
    problems.push('has no coverage report: run its tests with --coverage');
    return problems;
  }
  for (const metric of COVERAGE_METRICS) {
    const floor = floors?.[metric];
    if (floor !== undefined && actual[metric] < floor) {
      problems.push(`${metric} ${percent(actual[metric])} is below its floor of ${percent(floor)}`);
    }
  }
  return problems;
}

/**
 * Testing strategy §4: coverage is a floor that CI enforces per package. Every package with tests
 * must declare a floor for each metric, and reach it.
 */
export function evaluateCoverage(packages: readonly PackageCoverage[]): CoverageRow[] {
  return packages.map((entry) => ({ ...entry, problems: problemsOf(entry) }));
}

export function coveragePassed(rows: readonly CoverageRow[]): boolean {
  return rows.every((row) => row.problems.length === 0);
}

const HEADINGS: Readonly<Record<CoverageMetric, string>> = {
  lines: 'Lines',
  branches: 'Branches',
  functions: 'Functions',
  statements: 'Statements',
};

function cell(row: CoverageRow, metric: CoverageMetric): string {
  if (row.actual === undefined) return '—';
  const floor = row.floors?.[metric];
  return `${percent(row.actual[metric])} / ${floor === undefined ? '—' : percent(floor)}`;
}

/** A Markdown table for the job summary of the pipeline. */
export function formatCoverageTable(rows: readonly CoverageRow[]): string {
  const metrics = COVERAGE_METRICS.map((metric) => HEADINGS[metric]);
  return [
    `| Package | ${metrics.join(' | ')} | Result |`,
    `| --- | ${metrics.map(() => '---').join(' | ')} | --- |`,
    ...rows.map((row) => {
      const cells = COVERAGE_METRICS.map((metric) => cell(row, metric));
      const result = row.problems.length === 0 ? 'pass' : row.problems.join('; ');
      return `| \`${row.name}\` | ${cells.join(' | ')} | ${result} |`;
    }),
    '',
    'Each cell is the coverage reached / the floor the package declares (testing strategy §4).',
  ].join('\n');
}
