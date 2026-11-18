import { describe, expect, it } from 'vitest';

import {
  type CoverageFigures,
  coveragePassed,
  evaluateCoverage,
  formatCoverageTable,
  parseCoverageSummary,
  readCoverageFloors,
} from './coverage.ts';

const FLOORS: CoverageFigures = { lines: 80, branches: 80, functions: 80, statements: 80 };

function figures(value: number): CoverageFigures {
  return { lines: value, branches: value, functions: value, statements: value };
}

describe('parseCoverageSummary', () => {
  it('reads the percentages of the total from a json-summary report', () => {
    const summary = {
      total: {
        lines: { total: 10, covered: 9, skipped: 0, pct: 90 },
        statements: { total: 10, covered: 9, skipped: 0, pct: 90 },
        functions: { total: 4, covered: 4, skipped: 0, pct: 100 },
        branches: { total: 8, covered: 7, skipped: 0, pct: 87.5 },
        branchesTrue: { total: 0, covered: 0, skipped: 0, pct: 100 },
      },
      '/repo/src/a.ts': { lines: { total: 1, covered: 1, skipped: 0, pct: 100 } },
    };
    expect(parseCoverageSummary(summary)).toEqual({
      lines: 90,
      statements: 90,
      functions: 100,
      branches: 87.5,
    });
  });

  it('counts a metric with nothing to cover as fully covered', () => {
    const empty = { total: 0, covered: 0, skipped: 0, pct: 'Unknown' };
    const summary = {
      total: { lines: empty, statements: empty, functions: empty, branches: empty },
    };
    expect(parseCoverageSummary(summary)).toEqual(figures(100));
  });

  it('rejects a file of another shape', () => {
    expect(() => parseCoverageSummary({ lines: 90 })).toThrow(/coverage summary/);
  });
});

describe('readCoverageFloors', () => {
  it('reads test.coverage.thresholds from a Vitest configuration', () => {
    const config = {
      plugins: [],
      test: {
        include: ['src/**/*.test.ts'],
        coverage: {
          provider: 'v8',
          thresholds: { branches: 95, functions: 95, lines: 95, statements: 95, perFile: false },
        },
      },
    };
    expect(readCoverageFloors(config)).toEqual(figures(95));
  });

  it('returns only the metrics that have a floor', () => {
    expect(readCoverageFloors({ test: { coverage: { thresholds: { lines: 70 } } } })).toEqual({
      lines: 70,
    });
  });

  it('returns undefined when the configuration declares no floor', () => {
    expect(readCoverageFloors({ test: { coverage: { provider: 'v8' } } })).toBeUndefined();
    expect(readCoverageFloors({ test: {} })).toBeUndefined();
    expect(readCoverageFloors(undefined)).toBeUndefined();
    expect(readCoverageFloors({ test: { coverage: { thresholds: {} } } })).toBeUndefined();
  });
});

describe('evaluateCoverage', () => {
  it('passes a package at or above every floor', () => {
    const rows = evaluateCoverage([{ name: '@sb/a', floors: FLOORS, actual: figures(80) }]);
    expect(rows).toEqual([{ name: '@sb/a', floors: FLOORS, actual: figures(80), problems: [] }]);
    expect(coveragePassed(rows)).toBe(true);
  });

  it('names each metric below its floor', () => {
    const actual = { lines: 79.5, branches: 81, functions: 60, statements: 80 };
    const [row] = evaluateCoverage([{ name: '@sb/a', floors: FLOORS, actual }]);
    expect(row?.problems).toEqual([
      'lines 79.5% is below its floor of 80%',
      'functions 60% is below its floor of 80%',
    ]);
  });

  it('fails a package that declares no floor, or not one for every metric', () => {
    const rows = evaluateCoverage([
      { name: '@sb/none', floors: undefined, actual: figures(100) },
      { name: '@sb/partial', floors: { lines: 80, branches: 80 }, actual: figures(100) },
    ]);
    expect(rows.map((row) => row.problems)).toEqual([
      ['declares no coverage floors (test.coverage.thresholds in vitest.config.ts)'],
      ['declares no floor for functions', 'declares no floor for statements'],
    ]);
    expect(coveragePassed(rows)).toBe(false);
  });

  it('fails a package whose tests wrote no coverage report', () => {
    const [row] = evaluateCoverage([{ name: '@sb/a', floors: FLOORS, actual: undefined }]);
    expect(row?.problems).toEqual(['has no coverage report: run its tests with --coverage']);
  });
});

describe('formatCoverageTable', () => {
  it('writes a Markdown table of actual and floor per metric, and the result', () => {
    const rows = evaluateCoverage([
      { name: '@sb/a', floors: FLOORS, actual: { ...figures(100), branches: 91.234 } },
      { name: '@sb/b', floors: FLOORS, actual: { ...figures(90), lines: 79 } },
      { name: '@sb/c', floors: undefined, actual: undefined },
    ]);
    expect(formatCoverageTable(rows).split('\n')).toEqual([
      '| Package | Lines | Branches | Functions | Statements | Result |',
      '| --- | --- | --- | --- | --- | --- |',
      '| `@sb/a` | 100% / 80% | 91.23% / 80% | 100% / 80% | 100% / 80% | pass |',
      '| `@sb/b` | 79% / 80% | 90% / 80% | 90% / 80% | 90% / 80% | lines 79% is below its floor of 80% |',
      '| `@sb/c` | — | — | — | — | declares no coverage floors (test.coverage.thresholds in vitest.config.ts); has no coverage report: run its tests with --coverage |',
      '',
      'Each cell is the coverage reached / the floor the package declares (testing strategy §4).',
    ]);
  });
});
